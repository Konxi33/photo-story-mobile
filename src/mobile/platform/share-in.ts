// src/mobile/platform/share-in.ts
//
// 接收「分享到照片故事」送进来的图片。
//
// 安卓侧的 Manifest 早就声明了 SEND / SEND_MULTIPLE，但 JS 完全没接 ——
// 用户在相册里点「分享 → 照片故事」，应用被拉起来了，屏幕上却什么都没有，
// 这是最典型的一类「半成品」。
//
// 链路：
//   1. 原生 ShareReceiver 把 content:// 拷进 cacheDir/shared-incoming/（见 ShareReceiver.java）；
//   2. 这里在启动时、以及每次回到前台时问一次有没有待处理的图；
//   3. 拿到路径读成 File，交给「当前正在看的工作台」；
//      如果没有工作台在看着（用户当时停在外面），就先缓冲，并让 App 层跳到项目页。
//
// 为什么要在「回到前台」时也问：安卓在应用已启动时再次分享进来走 onNewIntent，
// 不会重建进程，只有 active 事件才能接到。

import { Capacitor, registerPlugin } from '@capacitor/core';

export interface IncomingFile {
  /** 原生缓存目录里的绝对路径 */
  path: string;
  /** 原始文件名，用作 photo.fileName */
  name: string;
  mime: string;
  size: number;
}

interface ShareReceiverPlugin {
  getPending(): Promise<{ files: IncomingFile[] }>;
  takePendingRoute(): Promise<{ route: string }>;
}

const ShareReceiver = registerPlugin<ShareReceiverPlugin>('ShareReceiver');

function isAndroidNative(): boolean {
  if (!Capacitor.isNativePlatform()) return false;
  return Capacitor.getPlatform() === 'android';
}

/** 把原生路径读成 File，好让它和 <input type="file"> 选出来的对象长得一样 */
export async function readIncomingFile(file: IncomingFile): Promise<File> {
  const url = Capacitor.convertFileSrc(file.path);
  const response = await fetch(url);
  if (!response.ok) throw new Error('读不到分享进来的图片');
  const blob = await response.blob();
  return new File([blob], file.name, {
    type: file.mime && file.mime !== 'image/*' ? file.mime : blob.type || 'image/jpeg',
  });
}

/** 取走原生的待处理列表；浏览器调试时返回空数组，不抛错 */
export async function takePendingSharedFiles(): Promise<IncomingFile[]> {
  if (!isAndroidNative()) return [];
  try {
    const result = await ShareReceiver.getPending();
    return Array.isArray(result?.files) ? result.files : [];
  } catch {
    return [];
  }
}

/**
 * 取走桌面快捷方式 / 深链带来的目标路由。
 * 返回形如 '/score'；没有就返回 null。浏览器里永远是 null。
 */
export async function takePendingRoute(): Promise<string | null> {
  if (!isAndroidNative()) return null;
  try {
    const result = await ShareReceiver.takePendingRoute();
    const route = typeof result?.route === 'string' ? result.route : '';
    if (!route) return null;
    // 只接站内相对路径，防止奇怪的东西被塞进来当路由
    if (route.charAt(0) !== '/') return null;
    if (route.length > 200) return null;
    return route;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------- 交付机制 */

// 只有一个消费者：当前挂着的工作台。它没挂时先存着。
let sink: ((files: File[]) => void) | null = null;
let orphanHandler: ((files: File[]) => void) | null = null;
const buffer: File[] = [];

/**
 * 工作台挂载时登记接收函数；返回注销。
 * 登记时如果缓冲里已经有图（用户在别的页面分享进来），立刻补交。
 */
export function setSharedIncomingSink(next: ((files: File[]) => void) | null): () => void {
  sink = next;
  if (next && buffer.length > 0) {
    const files = buffer.splice(0, buffer.length);
    next(files);
  }
  return () => {
    if (sink === next) sink = null;
  };
}

/** App 层登记：有图进来但没有工作台在看着时怎么办（通常是跳到项目页） */
export function setSharedOrphanHandler(next: ((files: File[]) => void) | null): void {
  orphanHandler = next;
}

function deliver(files: File[]): void {
  if (files.length === 0) return;
  if (sink) {
    sink(files);
    return;
  }
  for (const file of files) buffer.push(file);
  if (orphanHandler) orphanHandler(files);
}

async function pullOnce(): Promise<void> {
  const pending = await takePendingSharedFiles();
  if (pending.length === 0) return;
  const files: File[] = [];
  for (const item of pending) {
    try {
      files.push(await readIncomingFile(item));
    } catch {
      /* 单个文件读不出来就跳过，别让整批失败 */
    }
  }
  deliver(files);
}

let started = false;
let routeHandler: ((route: string) => void) | null = null;

/** App 层登记：拿到深链路由后交给它去 navigate */
export function setRouteHandler(next: ((route: string) => void) | null): void {
  routeHandler = next;
}

async function pullRouteOnce(): Promise<void> {
  const route = await takePendingRoute();
  if (!route) return;
  if (routeHandler) routeHandler(route);
}

/**
 * 启动监听：进程刚起来时查一次，之后每次回到前台再查一次。
 * 重复调用无副作用；非安卓原生环境直接返回。
 */
export function startShareInWatcher(): void {
  if (started || !isAndroidNative()) return;
  started = true;

  void pullOnce();
  void pullRouteOnce();

  void import('@capacitor/app').then(({ App }) => {
    void App.addListener('appStateChange', ({ isActive }) => {
      if (!isActive) return;
      void pullOnce();
      void pullRouteOnce();
    });
  });
}
