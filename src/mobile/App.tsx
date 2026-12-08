import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';

import { applyAppearance, readAppearance, systemPrefersDark } from '@/mobile/support/appearance';
import { initPerfMode } from '@/mobile/support/perf';
import { initNativeShell, isNative } from '@/mobile/platform/native';
import { setRouteHandler, setSharedOrphanHandler, startShareInWatcher } from '@/mobile/platform/share-in';
import { applyTextZoom } from '@/mobile/platform/screen';
import { loadSettings } from '@/mobile/support/app-settings';
import { UpdateWatcher } from '@/mobile/components/update-sheet';
import { JobPill } from '@/mobile/components/job-pill';
import { AppFrame } from '@/mobile/shell/app-frame';
import { useAppBackBridge } from '@/mobile/shell/use-mobile-back';
import { consumePopNavigation } from '@/mobile/shell/navigation';
import { ErrorBoundary, installGlobalErrorTrap } from '@/mobile/shell/error-boundary';

import { HomePage } from '@/mobile/pages/home';
import { ProjectsPage } from '@/mobile/pages/projects';
import { WorkbenchPage } from '@/mobile/pages/workbench';
import { GalleryPage } from '@/mobile/pages/gallery';
import { SettingsPage } from '@/mobile/pages/settings';
import { ScorePage } from '@/mobile/pages/score';
import { ReviewPage } from '@/mobile/pages/review';
import { BookPage } from '@/mobile/pages/book';
import { StudioPage } from '@/mobile/pages/studio';
import { FlipPage } from '@/mobile/pages/flip';
import { ComparePage } from '@/mobile/pages/compare';
import { GrowthPage } from '@/mobile/pages/growth';
import { LabPage } from '@/mobile/pages/lab';
import { ThemesPage } from '@/mobile/pages/themes';
import { TrashPage } from '@/mobile/pages/trash';
import { ChangelogPage } from '@/mobile/pages/changelog';
import { CompatPage } from '@/mobile/pages/compat';
import { StoragePage } from '@/mobile/pages/storage';
import { NotFoundPage } from '@/mobile/pages/not-found';

/**
 * 每次路由变化滚动回顶部——但浏览器前进/后退（popstate）除外：
 * 从详情返回列表时强行回顶，用户会找不到刚才看的那一项，这也是「乱」的来源。
 * 用 useLayoutEffect 在绘制前回顶，避免第一帧是新页面、第二帧才跳上去的闪动。
 */
const scrollMemory = new Map<string, number>();

function ScrollToTop() {
  const { pathname } = useLocation();
  const previous = useRef<string | null>(null);
  useLayoutEffect(() => {
    const fromHistory = consumePopNavigation();
    if (previous.current && previous.current !== pathname) {
      scrollMemory.set(previous.current, window.scrollY);
      // 只留最近 8 页，别无限增长
      if (scrollMemory.size > 8) {
        const oldest = scrollMemory.keys().next().value;
        if (typeof oldest === 'string') scrollMemory.delete(oldest);
      }
    }
    previous.current = pathname;
    const target = fromHistory ? (scrollMemory.get(pathname) ?? 0) : 0;
    window.scrollTo({ top: target, behavior: 'auto' });
  }, [pathname]);
  return null;
}

/**
 * 给每一页套一层错误边界：某页里的组件抛错时只有那一页显示错误卡，
 * 底栏、返回、以及正在后台跑的批量任务都不受影响。
 * 用 pathname 作 resetKey —— 用户返回或换个页面，上一页的错误自动清掉。
 */
function Guarded({ label, children }: { label: string; children: React.ReactNode }) {
  const { pathname } = useLocation();
  return (
    <ErrorBoundary label={label} resetKey={pathname}>
      {children}
    </ErrorBoundary>
  );
}

/** 路由都在这里挂；返回桥必须在 Router 内、只挂一次 */
function AppRoutes() {
  useAppBackBridge();
  const navigate = useNavigate();

  // 从相册「分享到照片故事」进来的图，但用户当时没停在工作台：
  // 工作台接不住，就带他到项目页，让他挑一个项目（图会先存在缓冲里）。
  useEffect(() => {
    setSharedOrphanHandler(() => {
      navigate('/projects', { replace: true });
    });
    // 桌面快捷方式 / photostory:// 深链带来的目标页
    setRouteHandler((route) => navigate(route, { replace: true }));
    return () => {
      setSharedOrphanHandler(null);
      setRouteHandler(null);
    };
  }, [navigate]);

  return (
    <Routes>
      {/* 全屏页：不要底部标签栏（返回键由 App 层统一管，不在这里挂监听） */}
      <Route path="/projects/:projectId" element={<Guarded label="workbench"><WorkbenchPage /></Guarded>} />
      <Route path="/studio/:projectId" element={<Guarded label="studio"><StudioPage /></Guarded>} />
      <Route path="/flip/:projectId" element={<Guarded label="flip"><FlipPage /></Guarded>} />

      <Route
        path="*"
        element={
          <AppFrame>
            <Routes>
              {/* 空 hash（刚打开、或深链没带 #/xxx）统一落到主页，这样底部标签的
                  「当前页」判断有确定答案，不会出现四个标签全不亮的空档。 */}
              <Route path="/" element={<Navigate to="/home" replace />} />
              <Route path="/home" element={<Guarded label="home"><HomePage /></Guarded>} />
              <Route path="/projects" element={<Guarded label="projects"><ProjectsPage /></Guarded>} />
              <Route path="/gallery" element={<Guarded label="gallery"><GalleryPage /></Guarded>} />
              <Route path="/score" element={<Guarded label="score"><ScorePage /></Guarded>} />
              <Route path="/review" element={<Guarded label="review"><ReviewPage /></Guarded>} />
              <Route path="/book" element={<Guarded label="book"><BookPage /></Guarded>} />
              <Route path="/compare" element={<Guarded label="compare"><ComparePage /></Guarded>} />
              <Route path="/growth" element={<Guarded label="growth"><GrowthPage /></Guarded>} />
              <Route path="/lab" element={<Guarded label="lab"><LabPage /></Guarded>} />
              <Route path="/themes" element={<Guarded label="themes"><ThemesPage /></Guarded>} />
              <Route path="/trash" element={<Guarded label="trash"><TrashPage /></Guarded>} />
              <Route path="/changelog" element={<Guarded label="changelog"><ChangelogPage /></Guarded>} />
              <Route path="/compat" element={<Guarded label="compat"><CompatPage /></Guarded>} />
              <Route path="/storage" element={<Guarded label="storage"><StoragePage /></Guarded>} />
              <Route path="/settings" element={<Guarded label="settings"><SettingsPage /></Guarded>} />
              {/* 带参数的页面在没有参数时（深链只带了 /studio、/flip，或用户手输）
                  不能落进 404 —— 那不是「页面不存在」，是「还没选项目」。
                  统一送去项目列表，让用户先挑一个。 */}
              <Route path="/studio" element={<Navigate to="/projects" replace />} />
              <Route path="/flip" element={<Navigate to="/book" replace />} />
              <Route path="/book/:projectId" element={<Navigate to="/book" replace />} />
              <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </AppFrame>
        }
      />
    </Routes>
  );
}

export function App() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    // 先定流畅/精致档再画第一屏：低端机上关闭毛玻璃在启动时就要生效
    initPerfMode();
    applyAppearance(readAppearance());
    void initNativeShell().finally(() => setReady(true));
    // 接收「分享到照片故事」送进来的图（安卓 SEND intent）
    startShareInWatcher();
    // 异步里抛出的错 React 边界接不住，统一记一笔，供「兼容性自检」页查看
    const stopTrap = installGlobalErrorTrap();

    // 跟随系统明暗：只有 themeMode==='system' 时才响应
    // （老内核没有 matchMedia.addEventListener，退回 addListener）
    const media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    const listener = (): void => {
      const appearance = readAppearance();
      if (appearance.themeMode === 'system') applyAppearance(appearance);
    };
    if (!media) {
      return () => stopTrap();
    }
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', listener);
      return () => {
        media.removeEventListener('change', listener);
        stopTrap();
      };
    }
    media.addListener(listener);
    return () => {
      media.removeListener(listener);
      stopTrap();
    };
  }, []);

  // 浏览器里调试时也应用一次，避免深色系统的手机打开是浅色
  useEffect(() => {
    if (isNative()) return;
    if (readAppearance().themeMode === 'system' && systemPrefersDark()) {
      applyAppearance(readAppearance());
    }
  }, []);

  // 应用内字号：启动时按存的值设一次（安卓侧走 WebView textZoom，只放大文字）
  useEffect(() => {
    let alive = true;
    void loadSettings()
      .then((stored) => {
        if (!alive) return;
        void applyTextZoom(stored.textZoom ?? 100);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  if (!ready) {
    return (
      <div className="flex min-h-dvh items-center justify-center" style={{ background: 'var(--m-bg)' }}>
        <div className="m-title text-[20px]" style={{ color: 'var(--m-ink-3)' }}>
          照片故事
        </div>
      </div>
    );
  }

  return (
    <>
      {/* 开机静默查一次 Gitee 上的手机版更新（24 小时节流，失败不打扰用户） */}
      <UpdateWatcher />
      <ScrollToTop />
      <AppRoutes />
      <JobPill />
    </>
  );
}
