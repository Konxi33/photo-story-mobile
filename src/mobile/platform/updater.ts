// 手机端的「检查更新 / 下载安装包 / 拉起系统安装器」。
//
// 为什么不复用 src/core/lib/updater.ts：
//   那份是电脑版写的，依赖 Electron 预加载脚本暴露的 window.photoStory 桥
//   （要它能下载 exe、校验签名、静默安装）。手机上那个桥永远不存在，
//   调用只会得到一句「浏览器里不支持自动更新」——所以这里另起一份手机实现。
//
// 三条硬规则，改代码时不要破：
//   1. 绝不把异常抛到界面。所有导出函数都返回结构化结果，UI 只负责显示。
//   2. 手机上必须走原生 HTTP（capacitor.config.ts 里 CapacitorHttp.enabled = true，
//      全局 fetch/XHR 已经被替换成 OkHttp）。Gitee 的 releases 接口不发 CORS 头的话，
//      WebView 里直连会被拦；走原生就没有同源策略这回事。
//   3. 浏览器里（npm run dev 调试）每个原生调用都要能降级，不能白屏。
//
// ── 安装包的命名规则（发布脚本必须照做）───────────────────────────────
//   Gitee Release 的资产名必须形如：  照片故事-<四段版本号>.m.apk
//   例：                              照片故事-0.1.2.0.m.apk
//   · 结尾 `.m.apk` 里的 m = mobile，是手机版的唯一标记；
//     电脑版是 `照片故事-x.y.z-安装版.exe` / `-setup.exe`，两者不会混淆。
//   · 版本号必须是四段，和 src/core/config/app.ts 的 APP_VERSION 完全一致。
//   · Release 正文第一行必须是构建标记：<!-- build:20261207a -->
//     同一版本号重打包时只改这个标记（字母递增），手机上就能认出「同版本新包」。
//   · 资产里不要出现 uninstall 字样（会被当成卸载器跳过）。
// ─────────────────────────────────────────────────────────────────────

import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';

import { APP_VERSION, APP_VERSION_LABEL } from '@/core/config/app';
import { formatBytes } from '@/core/lib/utils';
import { updateApi, updateRepo } from '../../../capacitor.config';

import { isNative } from '@/mobile/platform/native';

/** 网络超时：手机上网络切换很频繁，15 秒还没头就当作失败，让用户重试 */
export const CHECK_TIMEOUT_MS = 15_000;
/** 启动自动检查的节流：24 小时内查过就不再打扰 */
export const AUTO_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** 启动时自动检查的开关（localStorage，默认开） */
export const AUTO_CHECK_KEY = 'ps:mobile-update-auto';
/** 最近一次检查结果（localStorage，供设置页显示徽标） */
export const LAST_CHECK_KEY = 'ps:mobile-update-last';
/** 更新状态变化的广播事件（同一页面内同步徽标） */
export const UPDATE_EVENT = 'ps:mobile-update-changed';

/** 手机版安装包：名字以 .m.apk 结尾（m = mobile） */
const APK_ASSET_PATTERN = /\.m\.apk$/i;

/**
 * 本机这个包自己的构建标记。
 *
 * 打包脚本可以在 `vite build` 时用 `VITE_BUILD_STAMP=20261207a` 注入；
 * 没注入就是 null —— 此时「同版本重打包」无法判定，只能按版本号走（宁可漏报）。
 * 之所以不从 Release 正文里推：那是「远端」的标记，拿它和它自己比永远相等。
 */
const LOCAL_BUILD: string | null = (() => {
  const raw = import.meta.env.VITE_BUILD_STAMP;
  return typeof raw === 'string' && raw.trim() ? raw.trim().toLowerCase() : null;
})();

export { updateRepo, updateApi };

export type MobileUpdateErrorKind = 'offline' | 'timeout' | 'blocked' | 'server' | 'request' | 'parse' | 'unknown';

export interface MobileUpdateError {
  kind: MobileUpdateErrorKind;
  title: string;
  description: string;
}

export interface MobileReleaseAsset {
  name: string;
  url: string;
  /** Gitee 的 assets 里常常没有大小字段，拿不到就是 undefined */
  size?: number;
}

export interface MobileUpdateInfo {
  /** 本机版本（四段，不带后缀），例如 0.1.1.0 */
  current: string;
  /** 本机显示版本，例如 0.1.1.0.m */
  currentLabel: string;
  /** 远端版本（四段，不带后缀） */
  latest: string;
  /** 远端显示版本，例如 0.1.2.0.m */
  latestLabel: string;
  tagName: string;
  /** 远端版本比本机新 */
  versionNewer: boolean;
  /** 版本号相同但构建标记更新（同版本重打包） */
  repack: boolean;
  /** versionNewer || repack */
  hasUpdate: boolean;
  /** Release 正文（已去掉 build 标记与首尾空白） */
  notes: string;
  /** 构建标记，例如 20261207a */
  build: string | null;
  publishedAt: string | null;
  source: 'gitee';
  /** 手机版安装包；发布里没有 .m.apk 时为 null（不给用户下错东西） */
  asset: MobileReleaseAsset | null;
}

export interface MobileUpdateOutcome {
  ok: boolean;
  hasUpdate: boolean;
  info?: MobileUpdateInfo;
  error?: MobileUpdateError;
  /** 是否真的发起了网络请求（节流命中时为 false） */
  fetched: boolean;
  /** 给静默检查用：不写 UI 状态 */
  silent?: boolean;
  /**
   * Gitee 上一条手机版发布都没有（还没开始发安卓包）。
   * 这时不能对用户说「已是最新」——那是误导，应该说「还没发布过手机版」。
   */
  noMobileRelease?: boolean;
}

/* ------------------------------------------------------------------ 版本比较 */

/**
 * 归一成四段版本号。与电脑版 update-core.cjs 的 parseVersionParts 完全一致：
 * 去掉开头的 v，取前三段数字 + 可选的第四段（`-` 或 `.` 分隔），缺省补 0。
 * 解析不出来返回 null（调用方按「不可比」处理，绝不因此报有新版本）。
 */
export function parseVersionParts(input: string | null | undefined): [number, number, number, number] | null {
  const text = String(input ?? '').trim().replace(/^v/i, '');
  const matched = text.match(/^(\d+)\.(\d+)\.(\d+)(?:[.-](\d+))?/);
  if (!matched) return null;
  return [Number(matched[1]), Number(matched[2]), Number(matched[3]), Number(matched[4] || 0)];
}

/** 四段逐位比较；任一侧解析失败返回 0（宁可漏报，不可误报） */
export function compareVersion(a: string, b: string): number {
  const left = parseVersionParts(a);
  const right = parseVersionParts(b);
  if (!left || !right) return 0;
  for (let i = 0; i < 4; i += 1) {
    if (left[i] > right[i]) return 1;
    if (left[i] < right[i]) return -1;
  }
  return 0;
}

/** 从 Release 正文里读构建标记 `<!-- build:20261207a -->` */
export function readBuildStamp(body: string | null | undefined): string | null {
  const matched = String(body ?? '').match(/<!--\s*build:([0-9a-z.-]+)\s*-->/i);
  return matched ? matched[1].toLowerCase() : null;
}

/** 构建标记比较；任一侧缺失返回 0 */
export function compareBuild(a: string | null, b: string | null): number {
  if (!a || !b) return 0;
  const left = a.toLowerCase();
  const right = b.toLowerCase();
  if (left === right) return 0;
  return left > right ? 1 : -1;
}

/** 把 0.1.2.0 显示成 0.1.2.0.m，已经是 .m 结尾就不重复加 */
export function toMobileLabel(version: string): string {
  const base = String(version).replace(/^v/i, '').trim();
  return /\.m$/i.test(base) ? base : base + '.m';
}

/** Release 正文去掉构建标记后当更新说明用 */
export function cleanNotes(body: string | null | undefined): string {
  return String(body ?? '')
    .replace(/<!--\s*build:[^>]*-->/gi, '')
    .replace(/\r\n/g, '\n')
    .trim();
}

/* ------------------------------------------------------------------ 响应归一 */

interface GiteeAsset {
  name?: string;
  browser_download_url?: string;
  size?: number;
}

interface GiteeRelease {
  tag_name?: string;
  name?: string;
  body?: string;
  draft?: boolean;
  prerelease?: boolean;
  created_at?: string;
  published_at?: string;
  assets?: GiteeAsset[];
}

function pickApkAsset(assets: GiteeAsset[] | undefined): MobileReleaseAsset | null {
  if (!Array.isArray(assets)) return null;
  for (const asset of assets) {
    const name = String(asset?.name ?? '');
    const url = String(asset?.browser_download_url ?? '');
    if (!name || !url) continue;
    if (!APK_ASSET_PATTERN.test(name)) continue;
    if (/uninstall|卸载/i.test(name)) continue;
    return {
      name,
      url,
      size: typeof asset.size === 'number' && asset.size > 0 ? asset.size : undefined,
    };
  }
  return null;
}

/**
 * 这条 Release 是不是「手机版」的。
 *
 * 光看版本号不行：Gitee 上电脑版已经发到 1.0.x，手机版才 0.1.x，两套号码会互相冒充，
 * 仅按「版本更高」判断会把电脑版的 1.0.0.1 当成手机的新版本，用户点了只会下到一个 exe。
 * 所以只认三种标记，任一命中才算手机版：
 *   1. 有 `.m.apk` 资产（最硬的证据）；
 *   2. tag 带手机标记（0.1.2.0.m / 0.1.2.0-m / 含 android、mobile）；
 *   3. 发布标题里写明「手机版 / 安卓」。
 *
 * 故意**不看正文**：电脑版的更新日志里也会提到手机版（同一份东西两边都在写），
 * 正文里出现「安卓」不代表这一条发布是手机版 —— 实测 v1.0.0.1 的正文就提到了安卓。
 */
function isMobileRelease(release: GiteeRelease, asset: MobileReleaseAsset | null): boolean {
  if (asset) return true;
  const tag = String(release.tag_name ?? '');
  if (/\.m$|\.m[-.]|android|mobile|手机/i.test(tag)) return true;
  return /手机版|安卓版|安卓安装包/i.test(String(release.name ?? ''));
}

/**
 * 数一数 Gitee 上到底有几条「手机版」发布。
 * 用来区分「查过了，已经是最新」和「手机版还从来没发过包」—— 后者不能对用户说「已是最新」。
 */
function countMobileReleases(releases: GiteeRelease[]): number {
  let count = 0;
  for (const raw of releases) {
    if (!raw) continue;
    if (!parseVersionParts(String(raw.tag_name ?? ''))) continue;
    if (isMobileRelease(raw, pickApkAsset(raw.assets))) count += 1;
  }
  return count;
}

/** 找出「比本机新」的最高版本；同版本时构建标记更大的也算（重打包） */
function pickNewest(releases: GiteeRelease[]): MobileUpdateInfo | null {
  let best: MobileUpdateInfo | null = null;
  for (const raw of releases) {
    if (!raw || raw.draft === true || raw.prerelease === true) continue;
    const tagName = String(raw.tag_name ?? '');
    const parts = parseVersionParts(tagName);
    if (!parts) continue;

    const asset = pickApkAsset(raw.assets);
    // 不是手机版的发布直接跳过：宁可「没查到新版本」，也不能让用户下到电脑版安装包
    if (!isMobileRelease(raw, asset)) continue;

    const latest = parts.join('.');
    const build = readBuildStamp(raw.body);
    const order = compareVersion(latest, APP_VERSION);
    const versionNewer = order > 0;
    // 同版本：只有本机也带构建标记时才能判定「重打包」，否则宁可不报
    const repack = order === 0 && LOCAL_BUILD !== null && compareBuild(build, LOCAL_BUILD) > 0;

    const info: MobileUpdateInfo = {
      current: APP_VERSION,
      currentLabel: APP_VERSION_LABEL,
      latest,
      latestLabel: toMobileLabel(latest),
      tagName,
      versionNewer,
      repack,
      hasUpdate: versionNewer || repack,
      notes: cleanNotes(raw.body),
      build,
      publishedAt: raw.created_at ?? raw.published_at ?? null,
      source: 'gitee',
      asset,
    };

    if (!info.hasUpdate) continue;
    if (!best) {
      best = info;
      continue;
    }
    const vsBest = compareVersion(info.latest, best.latest);
    if (vsBest > 0) {
      best = info;
    } else if (vsBest === 0) {
      // 同版本两个包：先看构建标记，再看谁有手机安装包
      const buildOrder = compareBuild(info.build, best.build);
      if (buildOrder > 0 || (buildOrder === 0 && info.asset !== null && best.asset === null)) {
        best = info;
      }
    }
  }
  return best;
}

/* ------------------------------------------------------------------ 网络 */

function errorOf(kind: MobileUpdateErrorKind, title: string, description: string): MobileUpdateError {
  return { kind, title, description };
}

const NETWORK_COPY: Record<MobileUpdateErrorKind, MobileUpdateError> = {
  offline: errorOf('offline', '手机没有联网', '检查一下 Wi-Fi 或移动数据，连上再试。'),
  timeout: errorOf('timeout', '等了 15 秒没有回应', 'Gitee 这会儿可能有点慢，稍等片刻再点一次。'),
  blocked: errorOf('blocked', '连不上 Gitee', '网络被限制或域名被拦了。换个网络（比如从 Wi-Fi 切到流量）再试。'),
  server: errorOf('server', 'Gitee 服务端出错了', '不是你手机的问题，过几分钟再试一次。'),
  request: errorOf('request', 'Gitee 拒绝了这次请求', '仓库地址或权限可能有变化，请把这一条反馈给开发者。'),
  parse: errorOf('parse', '没能读懂 Gitee 的返回', '返回内容格式不对，可能是网络中途被改写，重试一次。'),
  unknown: errorOf('unknown', '检查更新失败', '原因不明，重试一次；还不行就重启应用再试。'),
};

function timeoutSignal(ms: number): { signal: AbortSignal; cancel: () => void } | null {
  if (typeof AbortController === 'undefined') return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return {
    signal: controller.signal,
    cancel: () => clearTimeout(timer),
  };
}

interface JsonResponse {
  status: number;
  data: unknown;
}

/**
 * 拉 JSON。原生走 CapacitorHttp（OkHttp，无 CORS），浏览器走 fetch。
 * 不抛异常：失败时抛出带 kind 的内部错误，由 checkForMobileUpdate 统一收口。
 */
async function fetchJson(url: string): Promise<JsonResponse> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    // Gitee 的 WAF 对没有 UA 的请求偶尔直接 403，稳妥起见带上
    'User-Agent': `PhotoStoryMobile/${APP_VERSION} (Android)`,
  };

  if (isNative()) {
    const response = await CapacitorHttp.get({
      url,
      headers,
      connectTimeout: CHECK_TIMEOUT_MS,
      readTimeout: CHECK_TIMEOUT_MS,
      responseType: 'json',
    });
    return { status: response.status, data: response.data };
  }

  const guard = timeoutSignal(CHECK_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers,
      signal: guard?.signal,
      cache: 'no-store',
    });
    if (!response.ok) return { status: response.status, data: null };
    const text = await response.text();
    if (!text) return { status: response.status, data: null };
    return { status: response.status, data: JSON.parse(text) as unknown };
  } finally {
    guard?.cancel();
  }
}

function classifyError(raw: unknown): MobileUpdateError {
  const name = raw instanceof Error ? raw.name : '';
  const message = raw instanceof Error ? raw.message : String(raw ?? '');
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return NETWORK_COPY.offline;
  if (name === 'AbortError' || /abort|timeout|超时/i.test(message)) return NETWORK_COPY.timeout;
  if (/Failed to fetch|NetworkError|ERR_|ENOTFOUND|ECONN|net::/i.test(message)) {
    return navigator !== undefined && navigator.onLine === false ? NETWORK_COPY.offline : NETWORK_COPY.blocked;
  }
  if (/JSON/i.test(message)) return NETWORK_COPY.parse;
  return NETWORK_COPY.unknown;
}

/* ------------------------------------------------------------------ 状态存储 */

export interface MobileUpdateState {
  /** 最近一次检查的时间戳（毫秒），没查过是 null */
  checkedAt: number | null;
  /** 启动时自动检查是否开着 */
  auto: boolean;
  /** 最近一次检查是否发现新版本 */
  hasUpdate: boolean;
  /** 新版本显示号，例如 0.1.2.0.m */
  latestLabel: string | null;
}

function readBoolean(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    return raw === '1' || raw === 'true';
  } catch {
    return fallback;
  }
}

function writeRaw(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* 隐私模式写不进，忽略 */
  }
}

export function readAutoCheck(): boolean {
  return readBoolean(AUTO_CHECK_KEY, true);
}

export function writeAutoCheck(next: boolean): void {
  writeRaw(AUTO_CHECK_KEY, next ? '1' : '0');
  notifyUpdateState();
}

/** 读最近一次检查留下的结果（设置页徽标用它） */
export function readLastCheck(): { checkedAt: number; info: MobileUpdateInfo | null } | null {
  try {
    const raw = window.localStorage.getItem(LAST_CHECK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { checkedAt?: number; info?: MobileUpdateInfo | null };
    if (typeof parsed?.checkedAt !== 'number') return null;
    return { checkedAt: parsed.checkedAt, info: parsed.info ?? null };
  } catch {
    return null;
  }
}

function writeLastCheck(info: MobileUpdateInfo | null): void {
  const payload = JSON.stringify({ checkedAt: Date.now(), info });
  writeRaw(LAST_CHECK_KEY, payload);
  refreshSnapshot();
  notifyUpdateState();
}

/* ---- 给 useSyncExternalStore 用的稳定快照 ---- */

let snapshot: MobileUpdateState = { checkedAt: null, auto: true, hasUpdate: false, latestLabel: null };

function computeSnapshot(): MobileUpdateState {
  const last = readLastCheck();
  return {
    checkedAt: last?.checkedAt ?? null,
    auto: readAutoCheck(),
    hasUpdate: last?.info?.hasUpdate === true && last.info.asset !== null,
    latestLabel: last?.info?.latestLabel ?? null,
  };
}

function refreshSnapshot(): void {
  const next = computeSnapshot();
  snapshot = next;
}

snapshot = computeSnapshot();

export function getUpdateSnapshot(): MobileUpdateState {
  return snapshot;
}

export function subscribeUpdateState(listener: () => void): () => void {
  const handler = (): void => {
    refreshSnapshot();
    listener();
  };
  window.addEventListener(UPDATE_EVENT, handler);
  return () => window.removeEventListener(UPDATE_EVENT, handler);
}

function notifyUpdateState(): void {
  refreshSnapshot();
  try {
    window.dispatchEvent(new Event(UPDATE_EVENT));
  } catch {
    /* 忽略 */
  }
}

/* ------------------------------------------------------------------ 检查更新 */

export interface CheckOptions {
  /** 静默检查：不写「有新版本」以外的 UI 状态，失败也不提示 */
  silent?: boolean;
  /** 忽略 24 小时节流，强制真的去问一次 */
  force?: boolean;
}

/**
 * 检查手机版有没有新版本。**永远 resolve**，不会 reject。
 *
 * 判定顺序：
 *   1. 过滤 draft / prerelease；
 *   2. 只用 `.m.apk` 资产的那条 Release（没有就报告「发现了新版本但没有手机安装包」）；
 *   3. 四段版本号比大小；同版本再看 <!-- build:xxx --> 标记。
 */
export async function checkForMobileUpdate(options: CheckOptions = {}): Promise<MobileUpdateOutcome> {
  const { silent = false, force = true } = options;

  if (!force) {
    const last = readLastCheck();
    if (last && Date.now() - last.checkedAt < AUTO_CHECK_INTERVAL_MS) {
      const info = last.info;
      return { ok: true, hasUpdate: info?.hasUpdate === true, info: info ?? undefined, fetched: false, silent };
    }
  }

  try {
    const response = await fetchJson(updateApi);

    if (response.status >= 500) {
      const outcome: MobileUpdateOutcome = { ok: false, hasUpdate: false, error: NETWORK_COPY.server, fetched: true, silent };
      if (!silent) writeLastCheck(null);
      return outcome;
    }
    if (response.status >= 400) {
      const outcome: MobileUpdateOutcome = { ok: false, hasUpdate: false, error: NETWORK_COPY.request, fetched: true, silent };
      if (!silent) writeLastCheck(null);
      return outcome;
    }

    const list = response.data;
    if (!Array.isArray(list)) {
      const outcome: MobileUpdateOutcome = { ok: false, hasUpdate: false, error: NETWORK_COPY.parse, fetched: true, silent };
      if (!silent) writeLastCheck(null);
      return outcome;
    }

    const mobile = list as GiteeRelease[];
    const info = pickNewest(mobile);
    if (!info) {
      // 一条手机版发布都没有：不是「已是最新」，是「还没发过安卓包」
      const noMobileRelease = countMobileReleases(mobile) === 0;
      const outcome: MobileUpdateOutcome = {
        ok: true,
        hasUpdate: false,
        fetched: true,
        silent,
        noMobileRelease,
        info: {
          current: APP_VERSION,
          currentLabel: APP_VERSION_LABEL,
          latest: APP_VERSION,
          latestLabel: APP_VERSION_LABEL,
          tagName: '',
          versionNewer: false,
          repack: false,
          hasUpdate: false,
          notes: '',
          build: null,
          publishedAt: null,
          source: 'gitee',
          asset: null,
        },
      };
      if (!silent) writeLastCheck(outcome.info ?? null);
      return outcome;
    }

    if (!silent) writeLastCheck(info);
    return { ok: true, hasUpdate: info.hasUpdate, info, fetched: true, silent };
  } catch (error) {
    const outcome: MobileUpdateOutcome = {
      ok: false,
      hasUpdate: false,
      error: classifyError(error),
      fetched: true,
      silent,
    };
    return outcome;
  }
}

/** 启动时的静默检查：只写 localStorage，失败了什么都不弹 */
let autoCheckStarted = false;

export async function maybeAutoCheck(): Promise<void> {
  if (autoCheckStarted) return; // StrictMode 会跑两遍 effect，别重复请求
  autoCheckStarted = true;
  try {
    if (!readAutoCheck()) return;
    const last = readLastCheck();
    if (last && Date.now() - last.checkedAt < AUTO_CHECK_INTERVAL_MS) return;
    await checkForMobileUpdate({ silent: true, force: false });
  } catch {
    /* 静默检查绝不影响启动 */
  }
}

/* ------------------------------------------------------------------ 下载安装包 */

export interface ApkProgress {
  bytes: number;
  /** 0 表示服务器没给 Content-Length */
  total: number;
}

export interface ApkDownloadResult {
  ok: boolean;
  /** 原生端是本机绝对路径，浏览器里是 Filesystem 的 uri */
  filePath?: string;
  /** 实际拿到的字节数 */
  size?: number;
  /** 用户取消 */
  cancelled?: boolean;
  error?: string;
}

export interface ApkDownloadHandle {
  promise: Promise<ApkDownloadResult>;
  cancel: () => void;
}

function cacheFileName(asset: MobileReleaseAsset): string {
  const safe = asset.name.replace(/[\\/:*?"<>|]/g, '_');
  return safe || 'photo-story.m.apk';
}

/**
 * 下载 APK 到应用缓存目录（Directory.Cache → context.getCacheDir()）。
 *
 * 之所以用 Filesystem.downloadFile 而不是 fetch + writeFile：
 * 原生端它是流式写盘（边下边写），几十 MB 的包不会一次性进内存，
 * 而且会通过 'progress' 事件把已下载字节数报上来。
 *
 * 取消：插件没有中止接口，cancel() 只是「不再理会 + 下完立刻删掉文件」，
 * 网络传输会自己走完（APK 通常几十 MB，代价可以接受）。
 */
export function startApkDownload(
  asset: MobileReleaseAsset,
  handlers: { onProgress?: (progress: ApkProgress) => void } = {},
): ApkDownloadHandle {
  let cancelled = false;
  let listener: { remove: () => Promise<void> } | null = null;

  const promise = (async (): Promise<ApkDownloadResult> => {
    const fileName = cacheFileName(asset);
    try {
      listener = await Filesystem.addListener('progress', (status) => {
        if (cancelled) return;
        if (status.url && status.url !== asset.url) return;
        handlers.onProgress?.({ bytes: status.bytes, total: status.contentLength });
      });
    } catch {
      /* 没有进度事件也能下载，只是看不到百分比 */
    }

    try {
      const result = await Filesystem.downloadFile({
        url: asset.url,
        path: fileName,
        directory: Directory.Cache,
        progress: true,
        recursive: true,
        connectTimeout: CHECK_TIMEOUT_MS * 2,
        readTimeout: CHECK_TIMEOUT_MS * 4,
      });

      if (cancelled) {
        await removeQuietly(result.path ?? fileName);
        return { ok: false, cancelled: true };
      }

      return { ok: true, filePath: result.path ?? fileName };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error ?? '下载失败');
      // Filesystem 的错误信息是英文的，翻成人话
      if (/network|connect|unreachable|Failed/i.test(message)) {
        return { ok: false, error: '网络中断，安装包没下完。连上网络后重试。' };
      }
      if (/space|ENOSPC|storage/i.test(message)) {
        return { ok: false, error: '手机存储空间不够，清出一点空间再试。' };
      }
      return { ok: false, error: '下载失败：' + message };
    } finally {
      if (listener) {
        try {
          await listener.remove();
        } catch {
          /* 忽略 */
        }
        listener = null;
      }
    }
  })();

  return {
    promise,
    cancel: () => {
      cancelled = true;
    },
  };
}

async function removeQuietly(path: string): Promise<void> {
  try {
    await Filesystem.deleteFile({ path, directory: Directory.Cache });
  } catch {
    /* 删不掉就算了，缓存目录会被系统清理 */
  }
}

/** 删掉下载好的安装包（装完或用户放弃时清理缓存） */
export async function discardApk(filePath: string | undefined): Promise<void> {
  if (!filePath) return;
  if (filePath.startsWith('file://')) {
    await removeQuietly(filePath.replace(/^file:\/\//, ''));
    return;
  }
  await removeQuietly(filePath);
}

/* ------------------------------------------------------------------ 原生安装插件 */

interface UpdateInstallerPlugin {
  canInstall(): Promise<{ granted: boolean; legacy?: boolean; sdk?: number }>;
  openSettings(): Promise<void>;
  install(options: { filePath: string }): Promise<{ launched?: boolean }>;
}

let installer: UpdateInstallerPlugin | null = null;

function getInstaller(): UpdateInstallerPlugin | null {
  if (!isNative()) return null;
  if (installer) return installer;
  try {
    installer = registerPlugin<UpdateInstallerPlugin>('UpdateInstaller');
  } catch {
    installer = null;
  }
  return installer;
}

export interface InstallPermission {
  /** 是否需要用户先去系统里勾「允许安装未知应用」 */
  needsPermission: boolean;
  /** Android 7 及以下没有单独开关，只能靠系统弹窗 */
  legacy: boolean;
  sdk: number;
}

/** 查询「安装未知应用」权限。浏览器里永远返回 needsPermission=false（装不了，UI 会另说） */
export async function checkInstallPermission(): Promise<InstallPermission> {
  const plugin = getInstaller();
  if (!plugin) return { needsPermission: false, legacy: false, sdk: 0 };
  try {
    const result = await plugin.canInstall();
    return {
      needsPermission: result.granted !== true,
      legacy: result.legacy === true,
      sdk: typeof result.sdk === 'number' ? result.sdk : 0,
    };
  } catch {
    // 插件没注册（老安装包 / 没同步）时不要吓用户，直接让它尝试拉起安装器
    return { needsPermission: false, legacy: false, sdk: 0 };
  }
}

/** 跳到系统的「安装未知应用」授权页 */
export async function openInstallPermissionSettings(): Promise<boolean> {
  const plugin = getInstaller();
  if (!plugin) return false;
  try {
    await plugin.openSettings();
    return true;
  } catch {
    return false;
  }
}

export interface InstallOutcome {
  ok: boolean;
  /** 浏览器里没有安装器 */
  unsupported?: boolean;
  error?: string;
}

/** 调起系统安装器（ACTION_VIEW + FileProvider） */
export async function installApk(filePath: string): Promise<InstallOutcome> {
  const plugin = getInstaller();
  if (!plugin) return { ok: false, unsupported: true, error: '浏览器里不能安装应用，请用手机上的照片故事打开。' };
  try {
    await plugin.install({ filePath });
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error ?? '');
    if (/no activity|ActivityNotFound/i.test(message)) {
      return { ok: false, error: '手机上找不到安装器，可能是系统限制了应用安装。' };
    }
    return { ok: false, error: '没能拉起安装器：' + (message || '未知原因') };
  }
}

/* ------------------------------------------------------------------ 展示辅助 */

/** 安装包大小；Gitee 常不给 size，给不出就返回 null 由 UI 换句话 */
export function describeApkSize(asset: MobileReleaseAsset | null): string | null {
  if (!asset || typeof asset.size !== 'number' || asset.size <= 0) return null;
  return formatBytes(asset.size);
}

/** 发布时间：Gitee 用 created_at，格式化成 2026年12月7日 */
export function describePublishedAt(iso: string | null): string | null {
  if (!iso) return null;
  try {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return null;
    return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
  } catch {
    return null;
  }
}

/** 把平台信息拼成一句给用户兜底的话（浏览器里显示在提示里） */
export function describePlatform(): string {
  return isNative() ? `Android ${Capacitor.getPlatform()}` : '浏览器预览';
}

/** 是不是原生包（浏览器预览里下载/安装都做不了，UI 要提前说清楚） */
export function isNativePlatform(): boolean {
  return isNative();
}
