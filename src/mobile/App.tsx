import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';

import { applyAppearance, readAppearance, systemPrefersDark } from '@/mobile/support/appearance';
import { initPerfMode } from '@/mobile/support/perf';
import { initNativeShell, isNative } from '@/mobile/platform/native';
import { UpdateWatcher } from '@/mobile/components/update-sheet';
import { AppFrame } from '@/mobile/shell/app-frame';
import { useAppBackBridge } from '@/mobile/shell/use-mobile-back';
import { consumePopNavigation } from '@/mobile/shell/navigation';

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

/** 路由都在这里挂；返回桥必须在 Router 内、只挂一次 */
function AppRoutes() {
  useAppBackBridge();
  return (
    <Routes>
      {/* 全屏页：不要底部标签栏（返回键由 App 层统一管，不在这里挂监听） */}
      <Route path="/projects/:projectId" element={<WorkbenchPage />} />
      <Route path="/studio/:projectId" element={<StudioPage />} />
      <Route path="/flip/:projectId" element={<FlipPage />} />

      <Route
        path="*"
        element={
          <AppFrame>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/home" element={<HomePage />} />
              <Route path="/projects" element={<ProjectsPage />} />
              <Route path="/gallery" element={<GalleryPage />} />
              <Route path="/score" element={<ScorePage />} />
              <Route path="/review" element={<ReviewPage />} />
              <Route path="/book" element={<BookPage />} />
              <Route path="/compare" element={<ComparePage />} />
              <Route path="/growth" element={<GrowthPage />} />
              <Route path="/lab" element={<LabPage />} />
              <Route path="/themes" element={<ThemesPage />} />
              <Route path="/trash" element={<TrashPage />} />
              <Route path="/changelog" element={<ChangelogPage />} />
              <Route path="/settings" element={<SettingsPage />} />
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

    // 跟随系统明暗：只有 themeMode==='system' 时才响应
    if (!window.matchMedia) return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const listener = (): void => {
      const appearance = readAppearance();
      if (appearance.themeMode === 'system') applyAppearance(appearance);
    };
    media.addEventListener('change', listener);
    return () => media.removeEventListener('change', listener);
  }, []);

  // 浏览器里调试时也应用一次，避免深色系统的手机打开是浅色
  useEffect(() => {
    if (isNative()) return;
    if (readAppearance().themeMode === 'system' && systemPrefersDark()) {
      applyAppearance(readAppearance());
    }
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
    </>
  );
}
