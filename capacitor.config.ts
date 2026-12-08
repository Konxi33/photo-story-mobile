import type { CapacitorConfig } from '@capacitor/cli';

// 照片故事 手机版 0.1.0
// 说明：
// · webDir 指向 Vite 的 dist，`npm run android:sync` 会先 build 再 cap sync。
// · 不开 server.url：正式包里必须从本地资源加载，不连开发机。
// · androidScheme 用 https：IndexedDB / localStorage / WebCrypto 在 https 源下行为最接近桌面版，
//   用 http 会被当成不安全上下文（crypto.subtle 直接不可用）。

// ---------------------------------------------------------------- 更新源的配置
//
// 手机版从 Gitee Releases 检查更新（src/mobile/platform/updater.ts）。
// 常量放这里，是为了「换仓库」只改一处：发布脚本、检查逻辑、界面上显示的来源都读它。
//
// APK 资产的命名规则（发布脚本必须照做）：
//   照片故事-<四段版本号>.m.apk     例：照片故事-0.1.2.0.m.apk
//   结尾 .m.apk 的 m = mobile，是手机版的唯一标记；电脑版是 `-安装版.exe` / `-setup.exe`。
// Release 正文第一行写构建标记：<!-- build:20261207a -->（同版本重打包只递增这个字母）。
export const updateRepo = {
  owner: 'konxi33',
  repo: 'photo-story',
  /** 界面上显示的来源名 */
  label: 'Gitee',
  /** 仓库主页，给用户「去看看」用 */
  home: 'https://gitee.com/konxi33/photo-story',
} as const;

/** Releases 列表接口。公开仓库不需要 token。 */
export const updateApi = `https://gitee.com/api/v5/repos/${updateRepo.owner}/${updateRepo.repo}/releases?per_page=100`;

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
    // WebView 太旧时 Capacitor 会停在这里兜底（错误页是纯 ES5 + 内联样式，
    // 不依赖打包产物）。没有 errorPath 时它只往 logcat 打一行日志然后静默白屏。
    errorPath: 'error.html',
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
