// 手机端的文件落地：导出 Word / PPT / PDF 之后，文件去哪儿？
//
// 电脑版：设置里能选一个固定导出目录，文件直接写进去并「在资源管理器里选中」。
// 手机上没有这个概念，正确的做法是：
//   1. 先把文件写进应用自己的 Documents 目录（用户能在系统「文件」里看到，
//      卸载应用不会立刻丢，也不会污染相册）；
//   2. 立刻拉起系统分享面板 —— 手机用户拿到文件的下一步几乎总是「发到微信 / 存到网盘」，
//      多一步「去哪里找文件」就是多一次放弃。
//
// 注意 Capacitor Filesystem 的 writeFile 在 Android 上写 Documents 需要用户授权，
// 权限被拒时退回 Directory.Cache 并提示用户用分享面板发出去，
// 绝不静默失败（用户会以为导出成功了）。

import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

export type SaveTarget = 'documents' | 'cache';

export interface MobileSaveResult {
  fileName: string;
  /** 写成功时的可读路径（给 UI 显示） */
  uri?: string;
  target: SaveTarget;
  shared: boolean;
  error?: string;
}

const MIME_BY_EXT: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  pdf: 'application/pdf',
  json: 'application/json',
  zpgs: 'application/zip',
  zip: 'application/zip',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
};

export function mimeOf(fileName: string): string {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

function isNative(): boolean {
  return Capacitor.isNativePlatform();
}

/** Blob → base64（Capacitor Filesystem 的 writeFile 在原生端要 base64） */
async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  // 分块拼接：一次 apply 大数组会爆栈（一份 PDF 常有几 MB）
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * 保存导出结果。返回的结果会决定 UI 提示什么。
 *
 * 在浏览器里跑（npm run dev 调试）时退回 <a download>，方便在桌面上验证导出内容。
 */
export async function saveExportFile(blob: Blob, fileName: string): Promise<MobileSaveResult> {
  if (!isNative()) {
    downloadInBrowser(blob, fileName);
    return { fileName, target: 'cache', shared: false };
  }

  let target: SaveTarget = 'documents';
  try {
    const base64 = await blobToBase64(blob);
    try {
      const written = await Filesystem.writeFile({
        path: fileName,
        data: base64,
        directory: Directory.Documents,
        recursive: true,
      });
      const shared = await tryShare(written.uri, fileName);
      return { fileName, uri: written.uri, target, shared };
    } catch {
      // Documents 被系统拒绝：写缓存，然后只能靠分享面板交出去
      target = 'cache';
      const written = await Filesystem.writeFile({
        path: fileName,
        data: base64,
        directory: Directory.Cache,
        recursive: true,
      });
      const shared = await tryShare(written.uri, fileName);
      return { fileName, uri: written.uri, target, shared };
    }
  } catch (error) {
    return {
      fileName,
      target,
      shared: false,
      error: error instanceof Error ? error.message : '写入文件失败',
    };
  }
}

async function tryShare(uri: string | undefined, fileName: string): Promise<boolean> {
  if (!uri) return false;
  try {
    const can = await Share.canShare();
    if (!can.value) return false;
    await Share.share({ title: fileName, url: uri, dialogTitle: '保存或发送「' + fileName + '」' });
    return true;
  } catch {
    // 用户取消分享也算「已经交到系统手里」，不当错误
    return false;
  }
}

/** 主动再分享一次已经导出的文件（导出记录列表里用） */
export async function shareFile(uri: string, fileName: string): Promise<boolean> {
  if (!isNative()) return false;
  return tryShare(uri, fileName);
}

export function downloadInBrowser(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}
