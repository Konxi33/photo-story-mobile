import fs from 'node:fs';
import path from 'node:path';

import tailwindcss from '@tailwindcss/vite';
import legacy from '@vitejs/plugin-legacy';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

/**
 * 构建标记：同版本号重打包时用来区分先后（如 20261207a → 20261207b）。
 *
 * 优先取环境变量 VITE_BUILD_STAMP（发布脚本可以临时指定），
 * 否则读仓库根的 build-stamp.json。
 * 这里手写 define 而不是依赖 .env 文件，是因为要让 `npm run build`
 * 在任何工作目录下都能拿到同一个值，不依赖 dotenv 的加载顺序。
 */
function readBuildStamp(): string {
  const fromEnv = process.env.VITE_BUILD_STAMP;
  if (fromEnv && /^[0-9a-z.-]+$/i.test(fromEnv)) return fromEnv;
  try {
    const raw = fs.readFileSync(path.resolve(__dirname, 'build-stamp.json'), 'utf8');
    const parsed = JSON.parse(raw) as { stamp?: unknown };
    if (typeof parsed.stamp === 'string' && /^[0-9a-z.-]+$/i.test(parsed.stamp)) return parsed.stamp;
  } catch {
    // 没有这个文件也不该让构建失败：手机端更新检查会退化成「不看 build」
  }
  return '';
}

const BUILD_STAMP = readBuildStamp();

export default defineConfig({
  define: {
    'import.meta.env.VITE_BUILD_STAMP': JSON.stringify(BUILD_STAMP),
  },
  plugins: [
    react(),
    tailwindcss(),
    // 0.1.1.0.m：红米 8A（安卓 8）这类机器的系统 WebView 停在 Chrome 5x，
    // **完全不认 `<script type="module">`** —— 浏览器会直接忽略这个脚本，
    // 页面就永远停在启动遮罩上，用户看到的就是「打不开」。
    // 这里额外产出 SystemJS 版的 legacy bundle，用 nomodule 挂上去：
    // 认 ES module 的浏览器跑现代包，不认的自动回落到 legacy 包。
    // 同时按目标浏览器补齐 core-js polyfill（matchAll / flatMap / at 等）。
    legacy({
      targets: ['chrome >= 49', 'android >= 5', 'safari >= 10', 'ios >= 10'],
      modernPolyfills: true,
      renderLegacyChunks: true,
      // 现代包也要补：Chrome 61–79 支持 module 但缺 matchAll/flatMap/at
      additionalLegacyPolyfills: [],
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  // 打包进 APK 后 WebView 从 file:// 或 capacitor:// 起，资源必须用相对路径。
  base: './',
  build: {
    // 老内核底线：es2015 是 legacy 包的语法上限（由 plugin-legacy 负责）；
    // 现代包降到 es2017，?? 与 ?. 会被转译，class 字段交给 esbuild 展开。
    target: 'es2017',
    cssTarget: 'chrome49',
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
