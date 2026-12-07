import type { CapacitorConfig } from '@capacitor/cli';

// 照片故事 手机版 0.1.0
// 说明：
// · webDir 指向 Vite 的 dist，`npm run android:sync` 会先 build 再 cap sync。
// · 不开 server.url：正式包里必须从本地资源加载，不连开发机。
// · androidScheme 用 https：IndexedDB / localStorage / WebCrypto 在 https 源下行为最接近桌面版，
//   用 http 会被当成不安全上下文（crypto.subtle 直接不可用）。
const config: CapacitorConfig = {
  appId: 'com.konxi.photostory',
  appName: '照片故事',
  webDir: 'dist',
  android: {
    // 图片要即时显示，WebView 用硬件加速层；深色底避免启动瞬间白闪
    backgroundColor: '#fbf9f5',
    allowMixedContent: false,
    webContentsDebuggingEnabled: false,
  },
  server: {
    androidScheme: 'https',
  },
  plugins: {
    // 模型服务商大多不发 Access-Control-Allow-Origin，WebView 里直连 fetch 会被 CORS 拦。
    // 打开 CapacitorHttp 后，全局 fetch/XHR 会转给原生 OkHttp 发（不带 Origin，不受同源策略约束），
    // 这是手机端能直连 DeepSeek / 智谱的前提。浏览器里开发时它是空操作。
    CapacitorHttp: {
      enabled: true,
    },
    StatusBar: {
      overlaysWebView: false,
      style: 'LIGHT',
    },
    // 键盘模式在运行时由 src/mobile/platform/native.ts 用 Keyboard.setResizeMode 设置，
    // 这里不写死：Web 端启动时也要能跑（plugins 段里的类型只有原生构建才认）。

  },
};

export default config;
