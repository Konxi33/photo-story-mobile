// .devtools/export-to-disk.mjs —— 在无头浏览器里跑手机端三格式导出，把结果落盘
// 用法：node .devtools/export-to-disk.mjs [outDir]
//
// 注意：一次 evaluate 返回三份文件的 base64 会超出 CDP 的返回体积，所以分两步：
// ① 导出并把 base64 存在 window 上；② 按格式逐个取回。
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5183/';
const OUT = process.argv[2] || '.devtools/export-out';
mkdirSync(OUT, { recursive: true });

const targets = await (await fetch('http://127.0.0.1:9222/json/list')).json();
const page = targets.find((t) => t.type === 'page');
if (!page) throw new Error('没有可用的页面目标');
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
ws.addEventListener('message', (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  }
});
await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve);
  ws.addEventListener('error', reject);
});
function send(method, params = {}) {
  id += 1;
  const myId = id;
  return new Promise((resolve) => {
    pending.set(myId, resolve);
    ws.send(JSON.stringify({ id: myId, method, params }));
  });
}
async function evaluate(expression) {
  const res = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
    timeout: 300000,
  });
  const remote = res?.result;
  if (remote?.exceptionDetails) {
    throw new Error(JSON.stringify(remote.exceptionDetails).slice(0, 800));
  }
  return remote?.result?.value;
}

await send('Page.navigate', { url: BASE + '#/home' });
await new Promise((r) => setTimeout(r, 3000));

const summary = await evaluate(`
(async () => {
  const mod = await import('/src/core/lib/export/index.ts?t=' + Date.now());
  const db = await import('/src/core/lib/db/index.ts');
  const project = await db.ProjectRepository.get('seed-30-photos');
  const photos = await db.PhotoRepository.listByProject('seed-30-photos');
  const orig = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {};
  const urls = [];
  const realCreate = URL.createObjectURL.bind(URL);
  // saveDocument 下载完会 revokeObjectURL，所以这里把 blob 本体留下来，不靠 URL 取回
  window.__psBlobs = [];
  URL.createObjectURL = (blob) => {
    window.__psBlobs.push(blob);
    const u = realCreate(blob);
    urls.push({ url: u, size: blob.size, type: blob.type });
    return u;
  };
  const out = {};
  try {
    out.docx = await mod.exportToDocx({ project, photos, settings: project.exportSettings });
    out.pptx = await mod.exportToPptx({ project, photos, settings: project.exportSettings });
    out.pdf = await mod.exportToPdf({ project, photos, settings: project.exportSettings });
  } finally {
    HTMLAnchorElement.prototype.click = orig;
    URL.createObjectURL = realCreate;
  }
  window.__psExport = [];
  for (let i = 0; i < urls.length; i += 1) {
    const item = urls[i];
    const bytes = new Uint8Array(await window.__psBlobs[i].arrayBuffer());
    let binary = '';
    const chunk = 0x8000;
    for (let k = 0; k < bytes.length; k += chunk) {
      binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(k, k + chunk)));
    }
    window.__psExport.push({ size: item.size, type: item.type, b64: btoa(binary) });
  }
  return {
    count: window.__psExport.length,
    list: window.__psExport.map((f) => ({ size: f.size, type: f.type })),
    docxPages: out.docx?.report?.pageCount ?? null,
    pptxPages: out.pptx?.report?.pageCount ?? null,
    pdfPages: out.pdf?.report?.pageCount ?? null,
  };
})()
`);

if (!summary || !summary.count) {
  console.log('导出失败：', JSON.stringify(summary));
  process.exit(1);
}
console.log('导出完成：', JSON.stringify(summary.list), 'docx页', summary.docxPages, 'pptx页', summary.pptxPages, 'pdf页', summary.pdfPages);

for (let i = 0; i < summary.count; i += 1) {
  const item = summary.list[i];
  const b64 = await evaluate(`window.__psExport[${i}].b64`);
  if (typeof b64 !== 'string' || b64.length < 100) {
    console.log(`第 ${i} 份取回失败`);
    continue;
  }
  const ext = /word/.test(item.type) ? 'docx' : /presentation/.test(item.type) ? 'pptx' : /pdf/.test(item.type) ? 'pdf' : 'bin';
  const file = path.join(OUT, `mobile-export.${ext}`);
  writeFileSync(file, Buffer.from(b64, 'base64'));
  console.log(`写入 ${file}  ${item.size} 字节`);
}
await evaluate('delete window.__psExport');
ws.close();
