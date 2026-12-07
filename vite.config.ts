import path from 'node:path';

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  // 打包进 APK 后 WebView 从 file:// 或 capacitor:// 起，资源必须用相对路径。
  base: './',
  build: {
    // 安卓 9（红米 8A 那批）出厂 WebView 可能是 Chrome 6x：
    //   · es2022 里的 ?? / ?. / class 私有字段它认不全，整包语法错误 → 白屏；
    //   · CSS 层同理，dvh / color-mix / :where 都要降到 chrome61 能过的写法。
    // 降到 es2017 后 ?? 与 ?. 会被转译，class 字段交给 esbuild 展开。
    target: 'es2017',
    cssTarget: 'chrome61',
    outDir: 'dist',
    chunkSizeWarningLimit: 3000,
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom'],
          docs: ['docx'],
          slides: ['pptxgenjs'],
          pdf: ['jspdf', 'html2canvas'],
        },
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5183,
    // .devtools 里放着 Edge 调试用的浏览器配置目录，里面的 Cookies 会被浏览器锁住；
    // 让 vite 不要监听它，否则文件监听会 EBUSY 直接把 dev server 打挂。
    // 后两条同理：编辑器的「原子保存」会先写一个 .xxx.tmpdir/ 再改名，
    // 那个临时目录在 Windows 上也可能被占用。
    watch: {
      ignored: ['**/.devtools/**', '**/android/**', '**/dist/**', '**/*.tmpdir/**', '**/.*.tmp*'],
    },
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    globals: true,
  },
});
