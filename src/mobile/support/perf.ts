// 流畅优先（性能模式）。
//
// 为什么需要这个开关：安卓 WebView（尤其是红米 8A 这类 720p、2GB 内存的老机器）
// 上大面积 backdrop-filter 由 GPU 每帧重新采样背景，滑动与切页时直接掉到 30fps 以下；
// 半透明大面积底色同理（每帧都要合成）。关掉它们改成不透明底色，肉眼几乎看不出差别，
// 但滚动帧率是另一个量级。
//
// 判定分三层，任一层命中即视为「流畅优先」：
//   1. 用户手动设置（localStorage 里的 'smooth' / 'pretty'）——最高优先；
//   2. 系统级偏好：prefers-reduced-motion（部分老人机/省电模式会开）；
//   3. 硬件与实测：设备内存 <= 3GB、CPU 核心 <= 4 个，或启动时 rAF 采样 5 帧平均 > 20ms。
// 判定结果写进 localStorage，第二次打开不用再测；换手动设置也会覆盖它。

export type PerfMode = 'pretty' | 'smooth';

const STORAGE_KEY = 'ps:perf-mode';
const AUTO_KEY = 'ps:perf-auto';
/** 5 帧平均超过这个毫秒数就当作弱机（60fps 一帧 16.7ms，20ms 已经是掉帧） */
const SLOW_FRAME_MS = 20;

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** 读用户手动设置；没设置过返回 null（表示交给自动判定） */
export function readPerfPreference(): PerfMode | null {
  const value = storage()?.getItem(STORAGE_KEY);
  return value === 'smooth' || value === 'pretty' ? value : null;
}

/** 当前生效的模式：手动 > 缓存 > 自动判定 */
export function readPerfMode(): PerfMode {
  const manual = readPerfPreference();
  if (manual) return manual;
  const cached = storage()?.getItem(AUTO_KEY);
  if (cached === 'smooth' || cached === 'pretty') return cached;
  return detectPerfMode();
}

/** 用户手动切换（设置页以后接这个）；'auto' 表示交回自动判定 */
export function setPerfMode(mode: PerfMode | 'auto'): PerfMode {
  const store = storage();
  if (mode === 'auto') {
    store?.removeItem(STORAGE_KEY);
    store?.removeItem(AUTO_KEY);
  } else {
    store?.setItem(STORAGE_KEY, mode);
  }
  const next = readPerfMode();
  applyPerfMode(next);
  return next;
}

/** 把模式写到根元素上，CSS 用 :root[data-perf='smooth'] 分支 */
export function applyPerfMode(mode: PerfMode = readPerfMode()): PerfMode {
  const root = document.documentElement;
  if (root.dataset.perf !== mode) root.dataset.perf = mode;
  return mode;
}

/** 硬件/系统层面的判断（不含手动设置），rAF 采样只在确实拿不准时跑 */
export function detectPerfMode(): PerfMode {
  const store = storage();

  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = nav.hardwareConcurrency ?? 8;
  const memory = nav.deviceMemory ?? 8;
  const prefersCalm = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let mode: PerfMode = 'pretty';
  if (prefersCalm || cores <= 4 || memory <= 3) mode = 'smooth';

  // 硬件看不出来（很多安卓机 hardwareConcurrency 都报 8）才做一次 5 帧采样
  if (mode === 'pretty' && framesAreSlow()) mode = 'smooth';

  store?.setItem(AUTO_KEY, mode);
  return mode;
}

function framesAreSlow(): boolean {
  if (typeof requestAnimationFrame !== 'function') return false;
  const stamps: number[] = [];
  let frame = 0;
  const tick = (time: number): void => {
    stamps.push(time);
    frame += 1;
    if (frame <= 5) {
      requestAnimationFrame(tick);
      return;
    }
    // 6 个时间戳 = 5 个间隔
    const avg = (stamps[stamps.length - 1] - stamps[0]) / (stamps.length - 1);
    const store = storage();
    if (avg > SLOW_FRAME_MS) {
      store?.setItem(AUTO_KEY, 'smooth');
    } else {
      store?.setItem(AUTO_KEY, 'pretty');
    }
    applyPerfMode(avg > SLOW_FRAME_MS ? 'smooth' : 'pretty');
  };
  requestAnimationFrame(tick);
  return false;
}

/** App 启动时调用一次：先挂上 class 再采样修正 */
export function initPerfMode(): void {
  applyPerfMode();
  // 没有缓存过就顺手采一次样，慢的话第一屏之后就切过去
  if (!storage()?.getItem(AUTO_KEY) && !readPerfPreference()) framesAreSlow();
}
