// 手机端的系统集成：状态栏、键盘、返回键、触感。
//
// 这几件事在桌面端根本不存在，但它们决定「像不像一个手机应用」：
//   · 状态栏文字要与页面明暗一致，否则深色模式下白底白字直接看不见；
//   · 软键盘弹出要把页面顶上去，不能盖住输入框；
//   · 安卓物理返回键必须按页面层级退（先关抽屉 → 再退一页 → 再退出应用），
//     系统默认行为是直接关掉整个应用，用户会以为闪退；
//   · 轻触反馈（Haptics）是手机上「点到了」的主要确认方式。

import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { Keyboard, KeyboardResize } from '@capacitor/keyboard';
import { StatusBar, Style } from '@capacitor/status-bar';

import { readAppearance, applyAppearance } from '@/mobile/support/appearance';

export function isNative(): boolean {
  return Capacitor.isNativePlatform();
}

/** 启动时把状态栏、键盘、返回键按应用的需要设定好 */
export async function initNativeShell(): Promise<void> {
  if (!isNative()) return;

  try {
    await StatusBar.setOverlaysWebView({ overlay: false });
  } catch {
    /* 某些机型不支持，忽略 */
  }

  try {
    // Android 上 body 默认会被键盘顶起，这里让 WebView 自己处理滚动区域
    await Keyboard.setResizeMode({ mode: KeyboardResize.Native });
  } catch {
    /* 旧版本插件没有这个方法 */
  }

  await syncStatusBar();
  applyAppearance(readAppearance());
}

/** 明暗切换后同步状态栏图标颜色 */
export async function syncStatusBar(): Promise<void> {
  if (!isNative()) return;
  const dark = document.documentElement.dataset.theme === 'dark';
  try {
    await StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light });
    await StatusBar.setBackgroundColor({ color: dark ? '#121114' : '#fbf9f5' });
  } catch {
    /* 忽略 */
  }
}

export async function tapFeedback(): Promise<void> {
  if (!isNative()) return;
  try {
    await Haptics.impact({ style: ImpactStyle.Light });
  } catch {
    /* 没装振动权限 */
  }
}

export async function successFeedback(): Promise<void> {
  if (!isNative()) return;
  try {
    await Haptics.notification({ type: 'SUCCESS' as never });
  } catch {
    /* 忽略 */
  }
}

/**
 * 安卓物理返回键：页面自己注册「先关什么」。
 *
 * 用法：页面里 packHandleBack(() => closeSheet())，返回 true 表示「这次返回我消费了」。
 * 没有页面消费时才真的退到上一页 / 退出应用。
 */
const backHandlers: Array<() => boolean> = [];

export function registerBackHandler(handler: () => boolean): () => void {
  backHandlers.push(handler);
  return () => {
    const index = backHandlers.indexOf(handler);
    if (index >= 0) backHandlers.splice(index, 1);
  };
}

/** 由路由壳在收到原生返回事件时调用；返回 true 表示已有处理器消费 */
export function runBackHandlers(): boolean {
  for (let i = backHandlers.length - 1; i >= 0; i -= 1) {
    if (backHandlers[i]()) return true;
  }
  return false;
}

export async function exitApp(): Promise<void> {
  if (!isNative()) return;
  const { App } = await import('@capacitor/app');
  await App.exitApp();
}
