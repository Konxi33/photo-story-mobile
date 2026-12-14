> **【兼容镜像 · 2026-12】** 新的正式版同时发布 PC 与 Android 在 **[photo-story](https://github.com/Konxi33/photo-story)**（手机包 tag 以 `.m` 结尾）。
> 本仓 `photo-story-mobile` 仅作为旧版手机客户端的兼容镜像，继续同步手机**正式版**，便于旧版 App 完成一次过渡更新；不再新增其它内容。历史安装包全部保留。

# 照片故事 · 手机版

把一组照片写成一册能直接打印的图文册。**完全本地**：照片、项目、AI 配置都在你自己的手机里，没有账号、没有云端。

- 技术栈：React 19 + Vite 7 + Capacitor 7（WebView 外壳）+ Tailwind CSS 4
- 包名：`com.konxi.photostory`
- 最低系统：Android 6.0（API 23），targetSdk 35

## 这个仓库是什么

手机版的界面与业务逻辑（`src/`），加上一层 Capacitor 安卓外壳（`android/`）。同一份页面代码既能跑浏览器里调样式，也能打包成 APK。

## 目录

```
src/mobile/         手机端界面：底部四个标签（首页 / 相册 / 排版 / 设置）与各页面
src/core/           跨端共用的数据层：IndexedDB 仓库、AI 客户端、备份、导出
src/styles/         Tailwind 入口与设计变量
android/            Capacitor 安卓工程
public/compat/      老 WebView 的兼容垫片
scripts/            构建辅助：CSS 降级（flatten-css.mjs）、Gitee 发布（publish-gitee.mjs）
docs/               版本更新日志（发布正文就是这一份）
.devtools/          构建期校验脚本（ES5 检查、界面自检）
```

## 本地开发

```bash
npm install
npm run dev          # 浏览器里看界面
npm run build        # 产物到 dist/，并自动做 CSS 降级与 legacy ES5 校验
npm test             # vitest
```

## 打安卓包

```bash
npm run build
npx cap sync android
cd android && ./gradlew assembleRelease
```

发布版签名读取根目录的 `keystore.properties` 与 `.jks`，不在仓库里。

## 老设备兼容

安卓 6–8 上的系统 WebView 可能停留在 Chromium 60–64，因此构建里有两道保险：

1. `scripts/flatten-css.mjs` —— 把 `@layer` / `:where()` / `:is()` / 逻辑属性 / `dvh` 降级
2. `.devtools/check-es5.cjs` —— 逐个检查 legacy 包是否真的是 ES5

`public/compat/` 里还有一层运行时垫片，兜住缺失的 API。

## 下载

- GitHub：[Releases](https://github.com/Konxi33/photo-story-mobile/releases)
- Gitee：[Releases](https://gitee.com/konxi33/photo-story/releases)（国内下载更快，应用内自动检查更新也走这里）

## 版本

当前 0.1.3.0。详细改动见 `docs/更新日志_0.1.3.0.m.md`，应用内「设置 → 更新日志」同源。
