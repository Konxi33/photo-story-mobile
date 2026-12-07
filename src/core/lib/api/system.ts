// src/core/lib/api/system.ts（手机端实现）
// 只读系统信息：数据位置、平台、版本，供设置页展示。
//
// 桌面版读 process.env / process.platform（Electron 主进程里跑）；
// 手机上这些值来自 Capacitor，而且「数据目录」这个概念不存在
// —— 照片与项目在 WebView 的 IndexedDB 里，导出文件在 Documents 里。

import { Capacitor } from '@capacitor/core';

import { APP_VERSION } from '@/core/config/app';

import { json, type ApiResult } from './http';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

export async function handleSystemInfo(): Promise<ApiResult> {
  return json(
    {
      /* 手机上数据不落在用户可见的目录：显示成一句人话，别把实现细节抛给用户 */
      dataDir: '应用内部存储（照片与项目保存在本机，卸载应用才会清除）',
      platform: Capacitor.getPlatform(),
      node: APP_VERSION,
    },
    { headers: NO_STORE },
  );
}
