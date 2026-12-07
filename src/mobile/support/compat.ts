// src/mobile/support/compat.ts
//
// 机型与内核自检。
//
// 为什么要做这一页：这个应用要能装在安卓 6 到安卓 17、小米/OPPO/vivo/荣耀/华为
// 各家 ROM 上。同一份 APK 到了不同手机上，真正决定「能不能正常用」的不是安卓版本，
// 而是这台机器的系统 WebView 有多新、以及 ROM 有没有动一些统一行为
// （字体缩放、深色强制、虚拟导航栏遮挡、限制后台）。
//
// 这里不猜，全部实测：一项一项跑，跑不过就把「怎么补救」直说给用户。
// 因为这个页面要能在最老的机器上打开，探针本身只用 ES5 能跑的写法。

export type CheckLevel = 'ok' | 'warn' | 'bad';

export interface CheckItem {
  id: string;
  label: string;
  level: CheckLevel;
  /** 实际测到的东西，比如「Chromium 78」 */
  detail: string;
  /** 不过关时怎么补救；过关时为 undefined */
  fix?: string;
}

export interface DeviceFacts {
  /** 从 UA 解析出来的安卓版本，解析不出是 0 */
  androidVersion: number;
  /** 从 UA 解析出来的 Chromium 主版本，解析不出是 0 */
  chromeVersion: number;
  /** 从 UA 认出来的厂商 */
  vendor: string;
  /** 从 UA 认出来的机型 */
  model: string;
  /** devicePixelRatio */
  dpr: number;
  /** 屏幕宽高（CSS 像素） */
  width: number;
  height: number;
  /** 是否跑在 Capacitor 原生壳里 */
  native: boolean;
  /** 内核自报的完整 UA */
  ua: string;
}

const VENDOR_RULES: Array<{ vendor: string; test: RegExp }> = [
  { vendor: '小米 / 红米', test: /\b(MI|Redmi|POCO|Xiaomi)\b/i },
  { vendor: '华为 / 荣耀', test: /\b(HUAWEI|HONOR|Huawei|Honor)\b/i },
  { vendor: 'OPPO / 一加 / realme', test: /\b(OPPO|OnePlus|realme|RMX|PFTM|PGT)\b/i },
  { vendor: 'vivo / iQOO', test: /\b(vivo|Vivo|iQOO|V21|V22|V23)\b/i },
  { vendor: '三星', test: /\b(SM-|Samsung|samsung)\b/ },
  { vendor: '魅族', test: /\b(MEIZU|Meizu|m[0-9]{3,4})\b/i },
  { vendor: '联想 / 摩托罗拉', test: /\b(Lenovo|motorola|moto)\b/i },
  { vendor: '中兴 / 努比亚', test: /\b(ZTE|nubia|NX[0-9])\b/i },
  { vendor: '谷歌', test: /\b(Pixel|Google)\b/i },
  { vendor: '华硕', test: /\b(ASUS|Zenfone|ROG_Phone)\b/i },
  { vendor: '索尼', test: /\b(Sony|Xperia)\b/i },
];

function pickNumber(text: string, pattern: RegExp): number {
  const match = pattern.exec(text);
  if (!match) return 0;
  const value = parseInt(match[1], 10);
  return isNaN(value) ? 0 : value;
}

export function readDeviceFacts(): DeviceFacts {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent || '';
  let vendor = '未识别';
  for (let i = 0; i < VENDOR_RULES.length; i += 1) {
    if (VENDOR_RULES[i].test.test(ua)) {
      vendor = VENDOR_RULES[i].vendor;
      break;
    }
  }

  // 机型：安卓 UA 里是「Android 13; 2201123C Build/...」或「Android 13; SM-G991B」
  let model = '';
  const modelMatch = /Android\s+[\d.]+(?:;\s*([^;)]+?))?(?:\s+Build\/|\))/.exec(ua);
  if (modelMatch && modelMatch[1]) model = modelMatch[1].trim();

  return {
    androidVersion: pickNumber(ua, /Android\s+([\d.]+)/),
    chromeVersion: pickNumber(ua, /Chrome\/(\d+)/),
    vendor,
    model: model || '未识别',
    dpr: typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1,
    width: typeof window === 'undefined' ? 0 : window.innerWidth,
    height: typeof window === 'undefined' ? 0 : window.innerHeight,
    native: typeof window !== 'undefined' && Boolean((window as { Capacitor?: unknown }).Capacitor),
    ua,
  };
}

/* ------------------------------------------------------------------ 单项探针 */

function probeCanvas(): CheckItem {
  const base: Omit<CheckItem, 'level' | 'detail'> = {
    id: 'canvas',
    label: '绘图（Canvas 2D）',
    fix: '这台机器的 WebView 不支持绘图，缩略图和导出都用不了。请到应用商店更新「Android System WebView」后重启应用。',
  };
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 4;
    canvas.height = 4;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { ...base, level: 'bad', detail: '拿不到 2D 画布' };
    ctx.fillStyle = '#123456';
    ctx.fillRect(0, 0, 4, 4);
    const data = ctx.getImageData(0, 0, 1, 1).data;
    if (data[3] === 0) return { ...base, level: 'bad', detail: '画布能建但画不上东西' };
    return { ...base, level: 'ok', detail: '正常' };
  } catch (error) {
    return { ...base, level: 'bad', detail: (error as Error).message };
  }
}

function probeImageDecode(): CheckItem {
  const base: Omit<CheckItem, 'level' | 'detail'> = {
    id: 'image-decode',
    label: '图片解码',
    fix: '不影响使用：应用会自动改走兼容路径（用 <img> 解码再转画布），只是会慢一点。',
  };
  const hasBitmap = typeof window !== 'undefined' && 'createImageBitmap' in window;
  const hasBlob = typeof Blob !== 'undefined' && 'size' in Blob.prototype;
  if (hasBitmap) return { ...base, level: 'ok', detail: 'createImageBitmap 可用（快速路径）' };
  if (hasBlob) return { ...base, level: 'warn', detail: '没有 createImageBitmap，走 <img> 兼容路径' };
  return { ...base, level: 'bad', detail: '缺少 Blob 支持', fix: '这台机器的内核太旧，请更新「Android System WebView」后重启应用。' };
}

function probeStorage(): CheckItem {
  const base: Omit<CheckItem, 'level' | 'detail'> = {
    id: 'storage',
    label: '本地数据库',
    fix: '数据存不下来，应用没法用。请更新「Android System WebView」后重启；如果还不行，多半是系统关闭了应用存储权限。',
  };
  try {
    if (typeof indexedDB === 'undefined') return { ...base, level: 'bad', detail: '没有 IndexedDB' };
    if (typeof localStorage === 'undefined') return { ...base, level: 'bad', detail: '没有 localStorage' };
    localStorage.setItem('ps:compat-probe', '1');
    const read = localStorage.getItem('ps:compat-probe');
    localStorage.removeItem('ps:compat-probe');
    if (read !== '1') return { ...base, level: 'bad', detail: '写入后读不回来' };
    return { ...base, level: 'ok', detail: 'IndexedDB 与 localStorage 都正常' };
  } catch (error) {
    return { ...base, level: 'bad', detail: (error as Error).message };
  }
}

function probeLayout(): CheckItem {
  const base: Omit<CheckItem, 'level' | 'detail'> = {
    id: 'layout',
    label: '排版特性',
    fix: '不影响使用：应用已内置降级（间距与固定比例盒子都换成了老写法）',
  };
  const supportsAspect = typeof CSS !== 'undefined' && typeof CSS.supports === 'function'
    ? CSS.supports('aspect-ratio', '1 / 1')
    : false;
  const supportsGap = typeof CSS !== 'undefined' && typeof CSS.supports === 'function'
    ? CSS.supports('gap', '4px')
    : false;
  const supportsWhere = typeof CSS !== 'undefined' && typeof CSS.supports === 'function'
    ? CSS.supports('selector(:where(*))')
    : false;
  const missing: string[] = [];
  if (!supportsAspect) missing.push('aspect-ratio');
  if (!supportsGap) missing.push('flex gap');
  if (!supportsWhere) missing.push(':where()');
  if (missing.length === 0) return { ...base, level: 'ok', detail: '新版特性全部支持' };
  if (missing.length > 0 && supportsAspect) {
    return { ...base, level: 'warn', detail: `缺 ${missing.join('、')}，已自动降级` };
  }
  return { ...base, level: 'warn', detail: `缺 ${missing.join('、')}，已自动降级` };
}

function probeFontScale(): CheckItem {
  const base: Omit<CheckItem, 'level' | 'detail'> = {
    id: 'font-scale',
    label: '系统字体大小',
    fix: '系统字号调得比默认大，界面会被撑开一点。应用已按比例留白，但如果某处挤在一起，可以到「设置 → 显示 → 字体大小」调回默认。',
  };
  if (typeof window === 'undefined') return { ...base, level: 'ok', detail: '未知' };
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;left:-9999px;top:0;font-size:16px;line-height:1';
  probe.textContent = '字';
  document.body.appendChild(probe);
  const size = probe.getBoundingClientRect().height;
  document.body.removeChild(probe);
  // 16px 字号在正常系统下量出来就是 16 左右（line-height:1 时高度≈字号）
  if (size >= 14.5 && size < 18) return { ...base, level: 'ok', detail: `正常（1rem ≈ ${size.toFixed(0)}px）` };
  if (size >= 18) return { ...base, level: 'warn', detail: `偏大（1rem ≈ ${size.toFixed(0)}px）` };
  return { ...base, level: 'warn', detail: `偏小（1rem ≈ ${size.toFixed(0)}px）` };
}

function probeMotion(): CheckItem {
  const base: Omit<CheckItem, 'level' | 'detail'> = {
    id: 'motion',
    label: '动画性能档位',
  };
  let mode = '精致';
  try {
    const saved = localStorage.getItem('ps:perf-mode');
    if (saved === 'smooth' || saved === 'rich') mode = saved === 'smooth' ? '流畅' : '精致';
    else {
      const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 0 : 0;
      const mem = (navigator as { deviceMemory?: number }).deviceMemory || 0;
      if ((cores > 0 && cores <= 4) || (mem > 0 && mem <= 3)) mode = '流畅';
    }
  } catch {
    /* 读不到就用默认 */
  }
  return { ...base, level: 'ok', detail: `当前按「${mode}」渲染` };
}

function probeSafeArea(): CheckItem {
  const base: Omit<CheckItem, 'level' | 'detail'> = {
    id: 'safe-area',
    label: '刘海与底部手势条',
  };
  if (typeof window === 'undefined') return { ...base, level: 'ok', detail: '未知' };
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;left:-9999px;top:0;height:env(safe-area-inset-bottom, 0px)';
  document.body.appendChild(probe);
  const bottom = probe.getBoundingClientRect().height;
  document.body.removeChild(probe);
  if (bottom > 0) return { ...base, level: 'ok', detail: `已避开底部手势条（${bottom.toFixed(0)}px）` };
  return { ...base, level: 'ok', detail: '没有检测到安全区，按常规留白处理' };
}

function probeSpeechlessKernel(chrome: number): CheckItem {
  const base: Omit<CheckItem, 'level' | 'detail'> = { id: 'kernel', label: '内核版本' };
  if (chrome <= 0) return { ...base, level: 'warn', detail: '解析不出内核版本，按较旧处理' };
  if (chrome >= 100) return { ...base, level: 'ok', detail: `Chromium ${chrome}` };
  if (chrome >= 80) return { ...base, level: 'ok', detail: `Chromium ${chrome}（较旧，已自动降级部分效果）` };
  return {
    ...base,
    level: 'warn',
    detail: `Chromium ${chrome}（老内核，已走兼容构建）`,
    fix: '老内核能正常用，但滚动与导出会慢一些。想让界面更顺，到应用商店更新「Android System WebView」再重启应用。',
  };
}

/** 跑一遍全部探针 */
export function runCompatChecks(): { facts: DeviceFacts; items: CheckItem[] } {
  const facts = readDeviceFacts();
  const raw: CheckItem[] = [
    probeSpeechlessKernel(facts.chromeVersion),
    probeCanvas(),
    probeImageDecode(),
    probeStorage(),
    probeLayout(),
    probeFontScale(),
    probeSafeArea(),
    probeMotion(),
  ];
  // 过关的项不该再挂「怎么补救」的话，否则用户会以为出问题了
  const items = raw.map((item) => (item.level === 'ok' ? { ...item, fix: undefined } : item));
  return { facts, items };
}

/** 一句话总评，给设置页那一行用 */
export function summarizeChecks(items: CheckItem[]): { level: CheckLevel; text: string } {
  let bad = 0;
  let warn = 0;
  for (let i = 0; i < items.length; i += 1) {
    if (items[i].level === 'bad') bad += 1;
    else if (items[i].level === 'warn') warn += 1;
  }
  if (bad > 0) return { level: 'bad', text: `${bad} 项不通过，点开看怎么修` };
  if (warn > 0) return { level: 'warn', text: `${warn} 项走了兼容模式，能正常用` };
  return { level: 'ok', text: '这台机器全部正常' };
}
