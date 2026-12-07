import { useEffect, useState } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';

import { applyAppearance, readAppearance, systemPrefersDark } from '@/mobile/support/appearance';
import { initNativeShell, isNative } from '@/mobile/platform/native';
import { AppFrame } from '@/mobile/shell/app-frame';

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

/** 每次路由变化滚动回顶部：手机上没有「保留滚动位置」的预期 */
function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [pathname]);
  return null;
}

export function App() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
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
      <ScrollToTop />
      <Routes>
        {/* 全屏页：不要底部标签栏 */}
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
    </>
  );
}
