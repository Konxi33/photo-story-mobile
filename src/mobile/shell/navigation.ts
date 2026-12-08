// 返回模型：返回目标由「路由结构」决定，不由浏览器历史栈决定。
//
// 老做法是 navigate(-1)，问题是历史栈记录的是「访问顺序」，不是「层级」：
//   项目 → 工作台 → 评分页 → 返回，历史栈里上一页是工作台，而用户心里的上一层是项目列表；
//   Tab 之间来回点也会堆历史，深链/刷新进来历史只有一条，navigate(-1) 直接把人踢出应用。
//
// 新做法：每个页面都有一个确定的「父级」parentOf()：
//   /score、/book、/review… → /projects      /trash、/changelog → /settings
//   /projects/:id → /projects                 /studio/:id、/flip/:id → /projects/:id
//   四个根 Tab → null（没有上一层）
// 按返回时，只有当「上一次访问的页面正好就是这个父级」时才走 navigate(-1)
// （保留滚动位置与转场），否则 navigate(parent, { replace: true })——
// 这样无论从哪儿进来、历史里有什么，落点都是用户认知里的上一层。
//
// 少数「从项目内部打开」的页面（成书、翻页预览、排版台）还允许从它的入口页直接回退，
// 见 ENTRY_POINTS：从工作台点进成书，返回应该回工作台，而不是跳回项目列表。

import type { NavigateFunction } from 'react-router-dom';

export type BackDecision =
  | { kind: 'exit' }
  | { kind: 'history' }
  | { kind: 'route'; to: string };

const ROOT_TABS = ['/home', '/projects', '/gallery', '/settings'];

/** 固定父级：这些页面都是某个根 Tab 下的工具页 */
const STATIC_PARENTS: Record<string, string> = {
  // 带参数的页面在「没带参数」时（深链只有 /studio）不该落 404，
  // 它的上一层级就是项目列表；/flip 没参数时会被重定向到成书页。
  '/studio': '/projects',
  '/flip': '/projects',
  '/score': '/projects',
  '/review': '/projects',
  '/compare': '/projects',
  '/lab': '/projects',
  '/growth': '/projects',
  '/themes': '/projects',
  '/book': '/projects',
  '/trash': '/settings',
  '/changelog': '/settings',
  '/compat': '/settings',
  '/storage': '/settings',
};

/**
 * 「从哪儿点进来的」例外表：命中时允许用历史回退到入口页。
 * 这几页都是从项目内部打开的，回工作台比回项目列表更符合直觉；
 * 评分/评审/擂台/实验室/档案/主题馆故意不放进来——它们是项目之外的阶段工具，
 * 返回就该回项目列表（用户反馈的正是这一点）。
 */
const ENTRY_POINTS: Array<{ pattern: RegExp; entries: Array<string | RegExp> }> = [
  { pattern: /^\/studio\/[^/]+$/, entries: [/^\/projects\/[^/]+$/, '/home'] },
  { pattern: /^\/flip\/[^/]+$/, entries: ['/book', /^\/projects\/[^/]+$/] },
  { pattern: /^\/book$/, entries: [/^\/projects\/[^/]+$/, /^\/studio\/[^/]+$/] },
];

/** 去掉末尾斜杠，'/' 保留 */
export function normalizePath(pathname: string): string {
  if (!pathname) return '/';
  const trimmed = pathname.length > 1 && pathname.endsWith('/') ? pathname.replace(/\/+$/, '') : pathname;
  return trimmed || '/';
}

export function isRootTab(pathname: string): boolean {
  return ROOT_TABS.includes(normalizePath(pathname));
}

/** 页面的上一层；根 Tab 返回 null */
export function parentOf(pathname: string): string | null {
  const path = normalizePath(pathname);
  if (path === '/' || isRootTab(path)) return null;

  const projectChild = /^\/(studio|flip)\/([^/]+)$/.exec(path);
  if (projectChild) return `/projects/${projectChild[2]}`;

  const project = /^\/projects\/([^/]+)$/.exec(path);
  if (project) return '/projects';

  const fixed = STATIC_PARENTS[path];
  if (fixed) return fixed;

  // 未知路由（404）：回主页，而不是退出应用
  return '/home';
}

function matchesEntry(entry: string | RegExp, previous: string): boolean {
  return typeof entry === 'string' ? normalizePath(entry) === previous : entry.test(previous);
}

/** 上一次访问的页面是不是当前页面的「入口页」（见 ENTRY_POINTS） */
export function isEntryInto(pathname: string, previous: string | null): boolean {
  if (!previous) return false;
  const path = normalizePath(pathname);
  const prev = normalizePath(previous);
  const rule = ENTRY_POINTS.find((item) => item.pattern.test(path));
  if (!rule) return false;
  return rule.entries.some((entry) => matchesEntry(entry, prev));
}

/* ------------------------------------------------- 记住上一次访问的页面 */

let currentPathname: string | null = null;
let previousPathname: string | null = null;
let internalDepth = 0;

/**
 * 路由变化时调用（由返回桥接组件统一调用）。
 * 记住的是「这一次之前停在哪」，所以要把旧的当前页存成上一页，
 * 而不是把新页当成上一页——否则每次按返回拿到的「上一页」都是自己。
 */
export function notePathname(pathname: string): void {
  const next = normalizePath(pathname);
  if (next !== currentPathname) {
    if (currentPathname !== null) {
      previousPathname = currentPathname;
      internalDepth += 1;
    }
    currentPathname = next;
  }
}

export function getPreviousPathname(): string | null {
  return previousPathname;
}

/** 测试用：清空记忆 */
export function resetNavigationMemory(): void {
  currentPathname = null;
  previousPathname = null;
  internalDepth = 0;
}

/** react-router 会在 history.state 里放 idx；拿不到时退回自己数的层数 */
export function hasBrowserHistory(): boolean {
  const state = (window.history.state ?? null) as { idx?: unknown } | null;
  if (state && typeof state.idx === 'number') return state.idx > 0;
  return internalDepth > 0;
}

/* ------------------------------------------------- 浏览器前进/后退标记 */

// 浏览器自己发起的 popstate 说明用户是在翻历史，此时不该强制滚回顶部
// （从详情返回列表却丢掉位置，也是用户说「乱」的来源之一）。
let popStateAt = 0;

export function notePopState(): void {
  popStateAt = Date.now();
}

/** 最近这次路由变化是否由 popstate 引起；读一次就清掉 */
export function consumePopNavigation(): boolean {
  const recent = popStateAt !== 0 && Date.now() - popStateAt < 500;
  popStateAt = 0;
  return recent;
}

/* --------------------------------------------------------------- 决策 */

export interface BackOptions {
  /** 上一次访问的页面；默认用模块级记忆 */
  previous?: string | null;
  /** 是否还有可回退的浏览器历史；默认探测 history.state.idx */
  hasHistory?: boolean;
}

/**
 * 返回决策：
 *   exit    —— 在根 Tab 上且没有更深的历史，交给调用方退出应用（双击确认）
 *   history —— 上一层就是上一页，直接回退（保留滚动/转场）
 *   route   —— 落到父级，replace（不堆历史）
 */
export function decideBack(pathname: string, options: BackOptions = {}): BackDecision {
  const path = normalizePath(pathname);
  const previous = options.previous === undefined ? previousPathname : options.previous;
  const hasHistory = options.hasHistory ?? hasBrowserHistory();
  const parent = parentOf(path);
  const canGoBack = hasHistory && previous !== null && normalizePath(previous) !== path;

  if (parent === null) {
    // 根 Tab：没有上一层，交给调用方退出应用（由 App 层做「再按一次退出」确认）。
    // 这里刻意不回退历史：上一页是子页时再回退会让「设置 → 回收站 → 返回 → 返回」
    // 在设置与回收站之间来回打转，用户永远退不出去。
    return { kind: 'exit' };
  }

  if (canGoBack && normalizePath(previous as string) === parent) return { kind: 'history' };
  if (canGoBack && isEntryInto(path, previous)) return { kind: 'history' };
  return { kind: 'route', to: parent };
}

/**
 * 执行返回。返回决策本身，方便调用方处理 exit。
 * MobileHeader 的返回键与安卓物理返回键都走这里，行为完全一致。
 */
export function goBack(navigate: NavigateFunction, pathname: string, hasHistory?: boolean): BackDecision {
  const decision = decideBack(pathname, hasHistory === undefined ? {} : { hasHistory });
  if (decision.kind === 'history') {
    navigate(-1);
  } else if (decision.kind === 'route') {
    navigate(decision.to, { replace: true });
  }
  return decision;
}

/** Tab 切换：根 Tab 之间横跳不堆历史，用 replace */
export function goTab(navigate: NavigateFunction, to: string, pathname: string): void {
  const target = normalizePath(to);
  if (target === normalizePath(pathname)) return;
  navigate(target, { replace: isRootTab(target) });
}
