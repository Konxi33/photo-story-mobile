// src/core/lib/export/output.ts（手机版）
// 电脑版这里把文件写进用户指定的导出目录，或者交给浏览器下载。
// 手机上既没有「导出目录」也没有下载栏，落点是：应用文档目录 + 系统分享面板。
// 所以 saveDocument 的行为改成「先写进 App 的 Documents，再拉起分享」，返回值语义保持
// 不变（fileName/mode/filePath/failedReason），调用方（导出对话框、导出历史）不用改。
'use client';

import { KvRepository } from '@/core/lib/db';
import { DEFAULT_APP_SETTINGS, STORAGE_KEY_APP_SETTINGS } from '@/core/config/app';
import type { AppSettings } from '@/core/types/domain';
import { saveExportFile, shareFile } from '@/mobile/platform/files';

export type SaveMode = 'fixed-dir' | 'download';

export interface SaveOutcome {
  fileName: string;
  mode: SaveMode;
  /** 写入成功时的可读位置（手机上展示给用户看的说明，不是系统路径） */
  filePath?: string;
  /** 写入失败时的原因 */
  failedReason?: string;
}

/**
 * 手机端固定用「应用文档目录」，所以 mode 只用来告诉界面「要不要提示去分享」：
 * 写成功就是 fixed-dir，退回浏览器下载才是 download。
 */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function saveDocument(
  blob: Blob,
  fileName: string,
  _outputDir?: string,
): Promise<SaveOutcome> {
  try {
    const result = await saveExportFile(blob, fileName);
    if (result.uri) {
      return {
        fileName: result.fileName,
        mode: 'fixed-dir',
        filePath: result.target === 'documents' ? '本机 App 文档目录' : '临时目录',
        failedReason: result.error,
      };
    }
    return { fileName: result.fileName, mode: 'download', failedReason: result.error };
  } catch (error) {
    downloadBlob(blob, fileName);
    return {
      fileName,
      mode: 'download',
      failedReason: error instanceof Error ? error.message : '保存文件失败',
    };
  }
}

/** 手机上「定位文件」= 再拉起一次分享面板 */
export async function revealFile(filePath?: string): Promise<void> {
  if (!filePath) return;
  await shareFile(filePath, filePath.split(/[/\\]/).pop() ?? '文件');
}

/**
 * 手机端没有「导出目录」的概念，读出来永远是空串。
 * 保留这两个函数是因为导出对话框与设置页都调它们，删掉会连带一堆改动。
 */
export async function readExportDir(): Promise<string> {
  return '';
}

export async function readRevealAfterExport(): Promise<boolean> {
  try {
    const saved = await KvRepository.get<AppSettings>(STORAGE_KEY_APP_SETTINGS);
    return saved?.revealAfterExport !== false;
  } catch {
    return true;
  }
}

export async function writeExportDir(_dir: string): Promise<void> {
  // 手机端不存导出目录：写空值即可，避免旧备份带来的脏数据
  const saved = await KvRepository.get<AppSettings>(STORAGE_KEY_APP_SETTINGS);
  const next: AppSettings = { ...DEFAULT_APP_SETTINGS, ...(saved ?? {}), exportDir: '' };
  await KvRepository.set(STORAGE_KEY_APP_SETTINGS, next);
}
