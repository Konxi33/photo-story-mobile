const fs = require('fs');
const p = 'C:/sheyingruanjian-mobile/src/core/lib/export/pptx.ts';
let s = fs.readFileSync(p, 'utf8');

const oldStart = s.indexOf("const VENDOR_SRC = '/vendor/pptxgen.bundle.js';");
const oldEnd = s.indexOf('export interface ExportPptxParams');
if (oldStart < 0 || oldEnd < 0) throw new Error('anchor not found');

const replacement = `// 手机版：不再从 public/vendor 注入脚本，直接把 npm 包打进 bundle。
// pptxgenjs 的 browser 字段已经把 fs/https/os 这些 Node 依赖置空，
// 打包后是一个纯浏览器库；这样 APK 里没有网络请求、也没有额外的 vendor 文件要同步。
let loading: Promise<PptxConstructor> | null = null;

function loadPptx(): Promise<PptxConstructor> {
  if (loading) return loading;
  loading = import('pptxgenjs').then((module) => {
    const candidate = (module as unknown as { default?: unknown }).default ?? module;
    const Ctor = candidate as PptxConstructor;
    if (typeof Ctor !== 'function') throw new Error('PPT 组件加载失败');
    return Ctor;
  });
  return loading;
}

`;

s = s.slice(0, oldStart) + replacement + s.slice(oldEnd);
fs.writeFileSync(p, s, 'utf8');
console.log('rewritten; window.PptxGenJS refs left:', (s.match(/PptxGenJS/g) || []).length);
