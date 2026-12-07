// 屏幕与文字：只有原生壳里才有真实效果，浏览器里是空操作。
//
// 两件事：
//   · 应用内字号 —— 走 WebView 的 textZoom，只放大文字、不动盒子。
//     系统「字体大小」会把整页放大，卡片撑破、按钮截断，所以安卓侧已经
//     把 textZoom 钉在应用自己的值上，用户想大字就从这里调。
//   · 批量生成时别让屏幕熄灭 —— 熄屏后系统会掐网络，长任务直接断。

import { registerPlugin } from '@capacitor/core';

interface ScreenTuningPlugin {
  getState(): Promise<{ textZoom: number; keepAwake: boolean }>;
  setTextZoom(options: { zoom: number }): Promise<{ textZoom: number }>;
  setKeepAwake(options: { on: boolean }): Promise<{ keepAwake: boolean }>;
}

const ScreenTuning = registerPlugin<ScreenTuningPlugin>('ScreenTuning');

function native(): boolean {
  try {
    return Boolean((window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.());
  } catch {
    return false;
  }
}

/** 应用内字号档位：100 = 标准，其余是放大。上限 135，再大卡片就挤了。 */
export const FONT_SCALES = [100, 110, 120, 135] as const;

export function clampFontZoom(value: number): number {
  if (!Number.isFinite(value)) return 100;
  const allowed = FONT_SCALES.filter((size) => size <= value);
  return allowed.length > 0 ? allowed[allowed.length - 1] : 100;
}

export async function applyTextZoom(zoom: number): Promise<void> {
  const value = clampFontZoom(zoom);
  // 浏览器里没有 textZoom：用 html 的 font-size 兜一下，rem 单位的地方会跟着变
  try {
    document.documentElement.style.fontSize = value === 100 ? '' : `${(16 * value) / 100}px`;
  } catch {
    /* 忽略 */
  }
  if (!native()) return;
  try {
    await ScreenTuning.setTextZoom({ zoom: value });
  } catch {
    /* 老系统没有这个插件也不影响主流程 */
  }
}

let awake = false;

export async function setKeepAwake(on: boolean): Promise<void> {
  if (awake === on) return;
  awake = on;
  if (!native()) return;
  try {
    await ScreenTuning.setKeepAwake({ on });
  } catch {
    /* 忽略 */
  }
}
