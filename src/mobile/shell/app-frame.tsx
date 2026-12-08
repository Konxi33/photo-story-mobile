// 应用外壳：底部标签栏 + 顶部标题栏 + 页面容器 + 原生返回键。
//
// 为什么底部标签栏只放 4 个：
//   手机上底部导航超过 5 个就点不准，而这个应用真正的日常是「打开项目 → 生成 → 导出」，
//   评分/评审/擂台/排版台这些是阶段性工具，放在「更多」与工作台内部入口里更合适。
//   标签：主页 / 项目 / 照片 / 我的。
//
// 顶栏是「页面自己的」：每个页面决定标题、返回键、右侧动作，壳只负责留出安全区。
// 这样工作台、成书、排版台这类需要全屏的页面可以完全不要顶栏。

import { useMemo, type MouseEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';

import { ROUTES } from '@/core/config/app';
import { goBack, goTab } from '@/mobile/shell/navigation';

/* --------------------------------------------------------------- 顶部标题栏 */

export function MobileHeader({
  title,
  subtitle,
  back,
  actions,
  transparent,
  large,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  /** 有值就显示返回键；true 表示默认退一页 */
  back?: boolean | (() => void);
  actions?: ReactNode;
  /** 透明顶栏：图片画廊、翻页预览这类要内容顶到状态栏下面 */
  transparent?: boolean;
  large?: boolean;
}) {
  const navigate = useNavigate();
  const { pathname } = useLocation();

  return (
    <header
      className={`sticky top-0 z-30 ${transparent ? '' : 'm-glass'} m-header`}
      style={{
        paddingTop: 'var(--m-safe-top)',
        background: transparent ? 'transparent' : 'var(--m-bg-a88)',
        borderBottom: transparent ? 'none' : '1px solid var(--m-line)',
      }}
    >
      <div
        className="flex items-center gap-1 px-2"
        style={{ minHeight: 'var(--m-header-h)' }}
      >
        {back !== undefined && back !== false && (
          <button
            type="button"
            aria-label="返回"
            onClick={() => (typeof back === 'function' ? back() : goBack(navigate, pathname))}
            className="m-press -ml-1 flex h-11 w-11 items-center justify-center rounded-full"
            style={{ color: 'var(--m-ink)' }}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
              <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        )}
        <div className="min-w-0 flex-1 px-1">
          {title && (
            <div
              className={large ? 'm-title text-[21px]' : 'truncate text-[16px] font-semibold'}
              style={{ color: 'var(--m-ink)' }}
            >
              {title}
            </div>
          )}
          {subtitle && (
            <div className="mt-0.5 truncate text-[12px]" style={{ color: 'var(--m-ink-3)' }}>
              {subtitle}
            </div>
          )}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-0.5">{actions}</div>}
      </div>
    </header>
  );
}

/* --------------------------------------------------------------- 底部标签栏 */

const TABS = [
  { to: ROUTES.home, label: '主页', icon: 'home' },
  { to: ROUTES.projects, label: '项目', icon: 'projects' },
  { to: ROUTES.gallery, label: '照片', icon: 'photo' },
  { to: ROUTES.settings, label: '我的', icon: 'me' },
] as const;

const TAB_PATHS: Record<string, string[]> = {
  // 注意：这里不能放 '/'。HashRouter 在「空 hash」（刚打开、深链没带 #/xxx）时
  // pathname 就是 '/'，若把 '/' 算进主页，任何页面切回来都会被判成主页高亮 ——
  // 这正是「底部 4 个 Tab 永远停在主页」的原因。空 hash 由 AppRoutes 统一重定向到 /home。
  home: [ROUTES.home],
  projects: [ROUTES.projects, '/projects/', ROUTES.score, ROUTES.review, ROUTES.compare, ROUTES.lab, ROUTES.growth, ROUTES.themes, ROUTES.book],
  photo: [ROUTES.gallery],
  me: [ROUTES.settings, ROUTES.trash, ROUTES.changelog, ROUTES.compat, ROUTES.storage],
};

function tabActive(icon: string, pathname: string): boolean {
  const paths = TAB_PATHS[icon] ?? [];
  const normalized = pathname.length > 1 && pathname.endsWith('/') ? pathname.replace(/\/+$/, '') : pathname;
  return paths.some((path) =>
    path.endsWith('/') ? normalized.startsWith(path) : normalized === path,
  );
}

function TabIcon({ name, active }: { name: string; active: boolean }) {
  const color = active ? 'var(--m-copper)' : 'var(--m-ink-3)';
  const stroke = 2;
  if (name === 'home') {
    return (
      <svg width="23" height="23" viewBox="0 0 24 24" fill="none" aria-hidden style={{ color }}>
        <path d="M4 10.5L12 4l8 6.5V19a1.5 1.5 0 01-1.5 1.5h-13A1.5 1.5 0 014 19v-8.5z" stroke="currentColor" strokeWidth={stroke} strokeLinejoin="round" />
        <path d="M9.5 20.5v-6h5v6" stroke="currentColor" strokeWidth={stroke} strokeLinejoin="round" />
      </svg>
    );
  }
  if (name === 'projects') {
    return (
      <svg width="23" height="23" viewBox="0 0 24 24" fill="none" aria-hidden style={{ color }}>
        <rect x="3.5" y="6" width="17" height="14" rx="2.5" stroke="currentColor" strokeWidth={stroke} />
        <path d="M3.5 10.5h17M8 6V4.5h8V6" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" />
      </svg>
    );
  }
  if (name === 'photo') {
    return (
      <svg width="23" height="23" viewBox="0 0 24 24" fill="none" aria-hidden style={{ color }}>
        <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" stroke="currentColor" strokeWidth={stroke} />
        <circle cx="9" cy="9.5" r="1.6" stroke="currentColor" strokeWidth={stroke} />
        <path d="M4.5 17l4.2-4.2a1.6 1.6 0 012.3 0L15 17" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" />
        <path d="M13.5 14.5l2-2a1.6 1.6 0 012.3 0l2.7 2.7" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg width="23" height="23" viewBox="0 0 24 24" fill="none" aria-hidden style={{ color }}>
      <circle cx="12" cy="8.5" r="3.6" stroke="currentColor" strokeWidth={stroke} />
      <path d="M4.8 20c.7-3.4 3.6-5.4 7.2-5.4s6.5 2 7.2 5.4" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" />
    </svg>
  );
}

function BottomTabs() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 m-glass"
      style={{
        background: 'var(--m-bg-a92)',
        borderTop: '1px solid var(--m-line)',
        paddingBottom: 'var(--m-safe-bottom)',
      }}
      aria-label="主导航"
    >
      <div className="flex">
        {TABS.map((tab) => {
          const active = tabActive(tab.icon, pathname);
          // 用 Link 而不是 NavLink：当前项由上面的 tabActive 统一判定。
          // NavLink 的 isActive 只认「to 精确匹配或它的子路径」，跟 TAB_PATHS
          // 里「评分/评审落在项目、回收站/更新日志落在我的」这套归组不一致 ——
          // 视觉上高亮了、读屏器却读不到 aria-current。
          return (
            <Link
              key={tab.to}
              to={tab.to}
              replace
              onClick={(event) => handleTabClick(event, tab.to, pathname, navigate)}
              className="m-press relative flex flex-1 flex-col items-center justify-center gap-0.5"
              style={{ height: 'var(--m-tabbar-h)', textDecoration: 'none' }}
              aria-current={active ? 'page' : undefined}
            >
              <TabIcon name={tab.icon} active={active} />
              <span
                className="text-[10.5px] leading-none"
                style={{ color: active ? 'var(--m-copper)' : 'var(--m-ink-3)', fontWeight: active ? 600 : 400 }}
              >
                {tab.label}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

/**
 * 点标签栏绝不堆历史：已经是当前标签（或它的子页）就什么都不做，
 * 换标签用 replace —— 否则「主页→项目→照片→我的」之后按返回会退回到照片，用户不理解。
 */
function handleTabClick(
  event: MouseEvent<HTMLAnchorElement>,
  to: string,
  pathname: string,
  navigate: NavigateFunction,
) {
  if (pathname === to) {
    event.preventDefault();
    return;
  }
  // 修饰键/新窗口交给浏览器
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  goTab(navigate, to, pathname);
}

/* --------------------------------------------------------------- 壳 */

export function AppFrame({
  children,
  tabs = true,
}: {
  children: ReactNode;
  /** 全屏页面（工作台、翻页预览、排版台里的大图编辑）不要底栏 */
  tabs?: boolean;
}) {
  // 安卓返回键统一在 App 层（useAppBackBridge）挂一次：
  // 这里曾经每条路由变化都 addListener/remove，嵌套 Routes 下反复重挂，
  // 而且三个全屏路由根本不经过这里 —— 那是「返回键没反应/直接退出」的主因。
  return (
    <div
      className="m-app-frame"
      style={{
        paddingBottom: tabs ? 'calc(var(--m-tabbar-h) + var(--m-safe-bottom))' : 0,
      }}
    >
      {children}
      {tabs && <BottomTabs />}
    </div>
  );
}

/** 页面底部留白：让最后一项不被底栏/手势条压住 */
export function PageBottom({ extra = 0 }: { extra?: number }) {
  return <div style={{ height: `calc(16px + ${extra}px)` }} aria-hidden />;
}

/** 内容最大宽度：平板/大屏上不会把一行文字拉得太长 */
export function PageBody({
  children,
  maxWidth = 560,
  className = '',
}: {
  children: ReactNode;
  maxWidth?: number;
  className?: string;
}) {
  const style = useMemo(() => ({ maxWidth, marginLeft: 'auto', marginRight: 'auto' }), [maxWidth]);
  return (
    <div className={className} style={style}>
      {children}
    </div>
  );
}
