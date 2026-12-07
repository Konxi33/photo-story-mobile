// src/core/lib/backup-all.ts
//
// 全量备份：把「这台手机上所有项目」打成一个文件，换机时一次搬完。
//
// 与 backup.ts 的区别很关键：
//   backup.ts      → 一个项目一份 JSON（base64 内嵌图片，文件膨胀 33%）
//   backup-all.ts  → 全部项目一个 zip（图片原样存，不膨胀）
//
// 手机上「换手机」是真实高频场景（以旧换新、摔了换机），
// 而用户手里没有电脑中转，所以必须能一键导出、一键导回。
//
// 容器结构：
//   manifest.json                     { kind, formatVersion, schemaVersion, appVersion, exportedAt, projects[], photos[], books, settings }
//   assets/<photoId>/<variant>.<ext>  original / preview / ai / doc
//
// 注意：**不包含 API Key**。Key 存在原生 Preferences（ps:ai-config），
// 刻意不进备份文件——备份常被发到微信/网盘，把 Key 一起带出去等于泄密。

import { strToU8, unzipSync, zipSync } from 'fflate';

import { APP_VERSION, STORAGE_KEY_APP_SETTINGS } from '@/core/config/app';
import { readAllBooks, writeBook } from '@/core/lib/book/store';
import type { BookChapter } from '@/core/lib/book/store';
import { AssetRepository, KvRepository, PhotoRepository, ProjectRepository } from '@/core/lib/db';
import { formatDateTime, randomId } from '@/core/lib/utils';
import { DOMAIN_SCHEMA_VERSION } from '@/core/types/domain';
import type { AssetVariant, Photo, Project } from '@/core/types/domain';

export const FULL_BACKUP_KIND = 'photo-story-full-backup' as const;
export const FULL_BACKUP_FORMAT_VERSION = 1 as const;
export const FULL_BACKUP_EXTENSION = '.psbk' as const;

const VARIANTS: AssetVariant[] = ['original', 'preview', 'ai', 'doc'];

interface VariantEntry {
  mime: string;
  path: string;
}

interface FullManifest {
  kind: typeof FULL_BACKUP_KIND;
  formatVersion: number;
  schemaVersion: number;
  appVersion: string;
  exportedAt: number;
  projects: Project[];
  photos: Photo[];
  /** projectId → 章节列表 */
  books: Record<string, BookChapter[]>;
  settings: unknown;
  assets: Record<string, Partial<Record<AssetVariant, VariantEntry>>>;
}

export interface FullBackupProgress {
  stage: 'collect' | 'zip' | 'write' | 'read' | 'restore';
  done: number;
  total: number;
}

export interface FullBackupResult {
  blob: Blob;
  fileName: string;
  projectCount: number;
  photoCount: number;
}

const safeName = (name: string): string =>
  name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 40) || '照片故事';

/** 把全部项目、照片、图片与设置打成一个 zip */
export async function exportFullBackup(
  onProgress?: (progress: FullBackupProgress) => void,
): Promise<FullBackupResult | null> {
  const summaries = await ProjectRepository.list();
  const projects: Project[] = [];
  const photos: Photo[] = [];

  for (const summary of summaries) {
    const project = await ProjectRepository.get(summary.id);
    if (!project) continue;
    projects.push(project);
    // 含回收站里的照片：备份的意义是「搬走我在这台手机上的全部东西」，
    // 用户在旧机上误删、到新机上才发现，这种时候没备份进回收站就是彻底丢了。
    photos.push(...(await PhotoRepository.listByProject(project.id, { includeDeleted: true })));
  }

  const files: Record<string, Uint8Array> = {};
  const assets: FullManifest['assets'] = {};
  let done = 0;

  for (const photo of photos) {
    for (const variant of VARIANTS) {
      const record = await AssetRepository.get(photo.id, variant);
      if (!record) continue;
      const ext = record.mime === 'image/png' ? 'png' : 'jpg';
      const assetPath = `assets/${photo.id}/${variant}.${ext}`;
      files[assetPath] = new Uint8Array(await record.blob.arrayBuffer());
      assets[photo.id] = {
        ...(assets[photo.id] ?? {}),
        [variant]: { mime: record.mime, path: assetPath },
      };
    }
    done += 1;
    onProgress?.({ stage: 'collect', done, total: photos.length });
  }

  const bookMap = await readAllBooks();
  const books: Record<string, BookChapter[]> = {};
  for (const project of projects) {
    const book = bookMap[project.id];
    if (book?.chapters?.length) books[project.id] = book.chapters;
  }

  let settings: unknown = null;
  try {
    settings = (await KvRepository.get<unknown>(STORAGE_KEY_APP_SETTINGS)) ?? null;
  } catch {
    settings = null;
  }

  const manifest: FullManifest = {
    kind: FULL_BACKUP_KIND,
    formatVersion: FULL_BACKUP_FORMAT_VERSION,
    schemaVersion: DOMAIN_SCHEMA_VERSION,
    appVersion: APP_VERSION,
    exportedAt: Date.now(),
    projects,
    photos,
    books,
    settings,
    assets,
  };

  files['manifest.json'] = strToU8(JSON.stringify(manifest));
  onProgress?.({ stage: 'zip', done: 0, total: 1 });

  // level 0：图片本身已是 JPEG，压不出多少，反而拖慢低端机
  const zipped = zipSync(files, { level: 0 });
  onProgress?.({ stage: 'zip', done: 1, total: 1 });

  const blob = new Blob([zipped], { type: 'application/zip' });
  const stamp = formatDateTime(Date.now()).replace(/[: ]/g, '-');
  const fileName = `照片故事_全量备份_${stamp}${FULL_BACKUP_EXTENSION}`;

  return { blob, fileName, projectCount: projects.length, photoCount: photos.length };
}

async function readManifest(file: File): Promise<{ manifest: FullManifest; entries: Record<string, Uint8Array> }> {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(new Uint8Array(await file.arrayBuffer()));
  } catch {
    throw new Error('不是有效的备份文件（解压失败）');
  }

  const raw = entries['manifest.json'];
  if (!raw) throw new Error('备份文件里缺少 manifest.json');

  let manifest: FullManifest;
  try {
    manifest = JSON.parse(new TextDecoder().decode(raw)) as FullManifest;
  } catch {
    throw new Error('manifest.json 解析失败');
  }

  if (manifest.kind !== FULL_BACKUP_KIND) throw new Error('这不是照片故事的全量备份');
  if (manifest.formatVersion > FULL_BACKUP_FORMAT_VERSION) {
    throw new Error(`备份版本较新（v${manifest.formatVersion}），请先升级软件`);
  }
  if (!Array.isArray(manifest.projects) || !Array.isArray(manifest.photos)) {
    throw new Error('备份结构不完整');
  }

  return { manifest, entries };
}

/** 先读一遍，让 UI 能显示「这份备份里有 X 个项目、Y 张照片」再让用户确认 */
export async function peekFullBackup(
  file: File,
): Promise<{ projectCount: number; photoCount: number; exportedAt: number; appVersion: string }> {
  const { manifest } = await readManifest(file);
  return {
    projectCount: manifest.projects.length,
    photoCount: manifest.photos.length,
    exportedAt: manifest.exportedAt,
    appVersion: manifest.appVersion,
  };
}

export interface RestoreResult {
  projectCount: number;
  photoCount: number;
  skippedPhotos: number;
}

/**
 * 从全量备份恢复。
 *
 * 一律**新建项目**（不覆盖现有的）：备份文件的 id 与当前库里可能撞车，
 * 覆盖等于无声地删掉用户现在的数据，这个风险不值得省那点空间。
 * 照片与资源也全部重新分配 id。
 */
export async function importFullBackup(
  file: File,
  onProgress?: (progress: FullBackupProgress) => void,
): Promise<RestoreResult> {
  const { manifest, entries } = await readManifest(file);
  const now = Date.now();

  // 旧 projectId → 新 projectId，章节要跟着改
  const projectMap = new Map<string, string>();

  for (const source of manifest.projects) {
    const projectId = randomId();
    projectMap.set(source.id, projectId);
    const project: Project = {
      ...source,
      id: projectId,
      name: source.name.trim() || '未命名项目',
      createdAt: now,
      updatedAt: now,
      coverPhotoId: undefined,
      schemaVersion: DOMAIN_SCHEMA_VERSION,
    };
    await ProjectRepository.create(project);
  }

  let photoCount = 0;
  let skippedPhotos = 0;
  let done = 0;
  /** 旧 photoId → 新 photoId（封面、章节归属都靠它接回来） */
  const photoMap = new Map<string, string>();

  for (const source of manifest.photos) {
    const projectId = projectMap.get(source.projectId);
    if (!projectId) {
      skippedPhotos += 1;
      continue;
    }

    const photoId = randomId();
    const assetMap = manifest.assets?.[source.id] ?? {};
    let wroteAny = false;

    for (const variant of VARIANTS) {
      const entry = assetMap[variant];
      if (!entry) continue;
      const bytes = entries[entry.path];
      if (!bytes) continue;
      // 复制成独立的 ArrayBuffer：Blob 构造不接受 SharedArrayBuffer 视图
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

      await AssetRepository.put(photoId, variant, new Blob([buffer], { type: entry.mime || 'image/jpeg' }), {
        mime: entry.mime || 'image/jpeg',
        width: source.width,
        height: source.height,
      });
      wroteAny = true;
    }

    const photo: Photo = {
      ...source,
      id: photoId,
      projectId,
      // 一张图都没有的照片（旧数据/坏包）留在库里只会是个红叉，直接跳过
    };

    if (!wroteAny) {
      skippedPhotos += 1;
    } else {
      await PhotoRepository.create(photo);
      photoMap.set(source.id, photoId);
      photoCount += 1;
    }

    done += 1;
    onProgress?.({ stage: 'restore', done, total: manifest.photos.length });
  }

  // 封面：旧 coverPhotoId 能映射到新照片的就接回去，接不上就留空
  // （列表会退回纸色封面，比指错一张照片好）
  for (const source of manifest.projects) {
    const projectId = projectMap.get(source.id);
    if (!projectId) continue;
    const cover = source.coverPhotoId ? photoMap.get(source.coverPhotoId) : undefined;
    if (cover) await ProjectRepository.update(projectId, { coverPhotoId: cover }).catch(() => undefined);
  }

  for (const [oldProjectId, chapters] of Object.entries(manifest.books ?? {})) {
    const projectId = projectMap.get(oldProjectId);
    if (!projectId || !Array.isArray(chapters) || chapters.length === 0) continue;
    // 章节里的旧照片 id 换成新 id；映射不到的照片（备份里就没有图）只剔掉该 id，
    // 章名、题记、章节顺序原样保留——用户重新把照片拖进章节即可。
    const remapped = chapters.map((chapter) => ({
      id: randomId(),
      title: typeof chapter.title === 'string' ? chapter.title : '',
      note: typeof chapter.note === 'string' ? chapter.note : '',
      photoIds: Array.isArray(chapter.photoIds)
        ? chapter.photoIds.map((id) => photoMap.get(id)).filter((id): id is string => Boolean(id))
        : [],
    }));
    await writeBook({ projectId, chapters: remapped, updatedAt: now });
  }

  if (manifest.settings && typeof manifest.settings === 'object') {
    // 只补「没设过」的设置：新机上用户已经调过的，不该被旧备份覆盖
    const existing = await KvRepository.get<unknown>(STORAGE_KEY_APP_SETTINGS).catch(() => undefined);
    if (!existing) await KvRepository.set(STORAGE_KEY_APP_SETTINGS, manifest.settings).catch(() => undefined);
  }

  return { projectCount: projectMap.size, photoCount, skippedPhotos };
}

/** 备份文件的建议文件名（浏览器里下载用） */
export function backupFileName(prefix = '照片故事_全量备份'): string {
  return `${prefix}_${safeName(formatDateTime(Date.now()).replace(/[: ]/g, '-'))}${FULL_BACKUP_EXTENSION}`;
}
