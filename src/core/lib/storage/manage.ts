// src/core/lib/storage/manage.ts
//
// 存储管理：这台手机到底被什么占满了，以及哪些能安全清掉。
//
// 手机上「空间不够」是非常具体的一件事——不是配额百分比，而是
// 「我要再拍 50 张照片，得先腾出多少」。所以这里按「删除后能腾出多少」来算，
// 而不是按数据库里存了什么。
//
// 三个可清项，安全性从高到低：
//   1. 回收站          → 用户自己删过的，清掉就是「不再后悔」
//   2. 孤儿素材        → 照片记录已经没了，但图片还在库里（历史 bug 或导入中断的残留）
//   3. 可丢弃衍生图    → ai / doc 档位能按需重新生成，但重新生成要再走一遍 AI，
//                        所以**默认不清**，只报告占用，让用户自己决定。

import { DB_STORES } from '@/core/config/app';
import { getDB } from '@/core/lib/db/client';
import { AssetRepository, PhotoRepository, ProjectRepository } from '@/core/lib/db';
import { getStorageUsage, type StorageUsageInfo } from '@/core/lib/storage/usage';
import type { AssetVariant, Photo } from '@/core/types/domain';

const STORES = DB_STORES;

export interface VariantUsage {
  variant: AssetVariant;
  count: number;
  bytes: number;
}

export interface StorageBreakdown {
  usage: StorageUsageInfo;
  projectCount: number;
  photoCount: number;
  /** 回收站里的照片数 */
  trashedCount: number;
  /** 回收站照片占用的图片体积（含全部档位） */
  trashedBytes: number;
  /** 正常照片占用的图片体积 */
  liveBytes: number;
  byVariant: VariantUsage[];
  /** 照片记录已不存在、但图片还在的条目 */
  orphanCount: number;
  orphanBytes: number;
}

const EMPTY_VARIANT: Record<AssetVariant, { count: number; bytes: number }> = {
  original: { count: 0, bytes: 0 },
  preview: { count: 0, bytes: 0 },
  ai: { count: 0, bytes: 0 },
  doc: { count: 0, bytes: 0 },
};

/**
 * 一次扫全库算出占用分布。
 *
 * 用游标逐条读而不是 getAll()：有一台存了 3000 张照片的手机上，
 * getAll 会把几百 MB 的 Blob 一次性搬进内存，低端机直接 OOM。
 */
export async function readStorageBreakdown(): Promise<StorageBreakdown> {
  const db = await getDB();

  const [projects, photos, usage] = await Promise.all([
    ProjectRepository.list(),
    PhotoRepository.listAll({ includeDeleted: true }),
    getStorageUsage(),
  ]);

  const photoIds = new Set(photos.map((photo) => photo.id));
  const trashed = new Set(photos.filter((photo) => Boolean(photo.deletedAt)).map((photo) => photo.id));

  const byVariant: Record<AssetVariant, { count: number; bytes: number }> = {
    original: { ...EMPTY_VARIANT.original },
    preview: { ...EMPTY_VARIANT.preview },
    ai: { ...EMPTY_VARIANT.ai },
    doc: { ...EMPTY_VARIANT.doc },
  };

  let liveBytes = 0;
  let trashedBytes = 0;
  let orphanCount = 0;
  let orphanBytes = 0;

  let cursor = await db.transaction(STORES.assets).store.openCursor();
  while (cursor) {
    const record = cursor.value;
    const bucket = byVariant[record.variant];
    const size = record.bytes || record.blob?.size || 0;

    if (photoIds.has(record.photoId)) {
      bucket.count += 1;
      bucket.bytes += size;
      if (trashed.has(record.photoId)) trashedBytes += size;
      else liveBytes += size;
    } else {
      orphanCount += 1;
      orphanBytes += size;
    }

    cursor = await cursor.continue();
  }

  return {
    usage,
    projectCount: projects.length,
    photoCount: photos.filter((photo) => !photo.deletedAt).length,
    trashedCount: trashed.size,
    trashedBytes,
    liveBytes,
    byVariant: (['original', 'preview', 'ai', 'doc'] as AssetVariant[]).map((variant) => ({
      variant,
      ...byVariant[variant],
    })),
    orphanCount,
    orphanBytes,
  };
}

/** 清空回收站：照片记录与图片一起抹掉。返回真正删掉的照片数。 */
export async function purgeTrash(): Promise<number> {
  const rows = await PhotoRepository.listDeleted();
  if (rows.length === 0) return 0;
  await PhotoRepository.purge(rows.map((photo) => photo.id));
  return rows.length;
}

/**
 * 清理孤儿素材：图片还在、照片记录已不存在。
 *
 * 只在用户明确点「清理」时调用——正常流程下不该有孤儿，
 * 出现的通常是历史 bug 或导入中断的残留。
 */
export async function purgeOrphanAssets(): Promise<{ count: number; bytes: number }> {
  const db = await getDB();
  const photoKeys = new Set(await db.getAllKeys(STORES.photos));

  const keys: string[] = [];
  let bytes = 0;
  let cursor = await db.transaction(STORES.assets).store.openCursor();
  while (cursor) {
    const record = cursor.value;
    if (!photoKeys.has(record.photoId)) {
      keys.push(record.key);
      bytes += record.bytes || record.blob?.size || 0;
    }
    cursor = await cursor.continue();
  }

  if (keys.length === 0) return { count: 0, bytes: 0 };

  const tx = db.transaction(STORES.assets, 'readwrite');
  for (const key of keys) await tx.store.delete(key);
  await tx.done;

  return { count: keys.length, bytes };
}

/**
 * 报告「哪些照片缺档位」，用于提醒用户某些照片在低端机上会显示偏慢。
 * 不参与清理，只是给存储页一个诚实的诊断行。
 */
export async function findPhotosMissingVariant(variant: AssetVariant): Promise<Photo[]> {
  const photos = await PhotoRepository.listAll();
  const missing: Photo[] = [];
  for (const photo of photos) {
    const record = await AssetRepository.get(photo.id, variant).catch(() => undefined);
    if (!record) missing.push(photo);
  }
  return missing;
}
