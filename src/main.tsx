import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';

// 必须第一个 import：老 WebView（安卓 9 的 Chrome 6x）缺 matchAll/flatMap 等，
// 核心代码一进来就会用到，晚一步就是白屏。
import { installPolyfills } from '@/mobile/support/polyfills';

import '@/mobile/styles/tokens.css';
import { App } from '@/mobile/App';
import { ToastProvider } from '@/mobile/ui';

installPolyfills();

function boot(): void {
  const container = document.getElementById('root');
  if (!container) return;
  // 告诉 index.html 里的兜底脚本「主程序已经跑起来了」，8 秒后就不用再喊 WebView 太旧。
  (window as unknown as { __PS_BOOT_DONE?: () => void }).__PS_BOOT_DONE?.();
  const bootMask = document.getElementById('ps-boot');
  bootMask?.remove();

  try {
    createRoot(container).render(
      <StrictMode>
        <HashRouter>
          <ToastProvider>
            <App />
          </ToastProvider>
        </HashRouter>
      </StrictMode>,
    );
  } catch (error) {
    // 真机上白屏时至少让用户看到原因，而不是一片空白
    container.innerHTML =
      '<div style="padding:24px;font:14px/1.6 sans-serif;color:#b25c34">' +
      '照片故事启动失败：' +
      String(error) +
      '</div>';
  }
}

boot();
