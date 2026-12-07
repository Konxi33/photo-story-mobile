// .devtools/shot-elm.mjs —— 把页面滚到某个文字/选择器处再截图（用于检查长页面中段）
// 用法：node .devtools/shot-elm.mjs <route> <out.png> <text|selector> [waitMs]
const BASE = process.env.BASE_URL || 'http://127.0.0.1:5183/';
const [route, outFile, target, waitArg] = process.argv.slice(2);
if (!route || !outFile || !target) {
  console.error('用法：node .devtools/shot-elm.mjs <route> <out.png> <text|selector> [waitMs]');
  process.exit(2);
}
const hash = route.startsWith('#') ? route : `#${route}`;
const { writeFileSync } = await import('node:fs');

const list = await (await fetch('http://127.0.0.1:9222/json/list')).json();
const page = list.find((item) => item.type === 'page' && item.webSocketDebuggerUrl);
if (!page) {
  console.error('没有可用的 page target');
  process.exit(1);
}

const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
function send(method, params) {
  const messageId = ++id;
  return new Promise((resolve, reject) => {
    pending.set(messageId, { resolve, reject });
    ws.send(JSON.stringify({ id: messageId, method, params }));
  });
}
await new Promise((resolve, reject) => {
  ws.onopen = resolve;
  ws.onerror = reject;
});
const problems = [];
ws.onmessage = (event) => {
  const data = JSON.parse(event.data);
  if (data.method === 'Runtime.consoleAPICalled' && data.params.type === 'error') {
    problems.push(data.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
  }
  if (data.method === 'Runtime.exceptionThrown') {
    problems.push(`EXC ${data.params.exceptionDetails.text} ${data.params.exceptionDetails.exception?.description ?? ''}`);
  }
  if (data.id && pending.has(data.id)) {
    const { resolve, reject } = pending.get(data.id);
    pending.delete(data.id);
    if (data.error) reject(new Error(JSON.stringify(data.error)));
    else resolve(data.result);
  }
};

await send('Page.enable', {});
await send('Runtime.enable', {});
await send('Emulation.setDeviceMetricsOverride', {
  width: 390,
  height: 844,
  deviceScaleFactor: 2,
  mobile: true,
});
await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await send('Page.navigate', { url: `${BASE}${hash}` });
await new Promise((r) => setTimeout(r, Number(waitArg || 2600)));

const scrolled = await send('Runtime.evaluate', {
  expression: `(() => {
    const t = ${JSON.stringify(target)};
    let el = null;
    try { el = document.querySelector(t); } catch {}
    if (!el) {
      const all = Array.from(document.querySelectorAll('*'));
      el = all.find((n) => n.textContent && n.textContent.trim() === t && n.children.length === 0)
        || all.find((n) => n.textContent && n.textContent.includes(t) && n.children.length === 0);
    }
    if (!el) return 'not-found';
    el.scrollIntoView({ block: 'center' });
    return 'ok';
  })()`,
  returnByValue: true,
});
await new Promise((r) => setTimeout(r, 600));

const shot = await send('Page.captureScreenshot', { format: 'png' });
writeFileSync(outFile, Buffer.from(shot.data, 'base64'));
console.log(`${outFile} scroll=${scrolled?.result?.value} problems=${problems.length ? JSON.stringify(problems) : 'none'}`);
ws.close();
