// .devtools/read-text.mjs —— 打开某个 hash 路由，把整页文字抓回来（含滚动到底）
// 用法：node .devtools/read-text.mjs <route> [outFile]
//   route 必须带 #，如 "#/settings"；也可以直接写 "/settings"，脚本会补 #
const BASE = process.env.BASE_URL || 'http://127.0.0.1:5183/';
const route = process.argv[2];
const outFile = process.argv[3];
if (!route) {
  console.error('用法：node .devtools/read-text.mjs <route> [outFile]');
  process.exit(2);
}
const hash = route.startsWith('#') ? route : `#${route}`;

const { writeFileSync } = await import('node:fs');

const list = await (await fetch('http://127.0.0.1:9222/json/list')).json();
const page = list.find((item) => item.type === 'page' && item.webSocketDebuggerUrl);
if (!page) {
  console.error('没有可用的 page target，请先启动 Edge CDP');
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
ws.onmessage = (event) => {
  const data = JSON.parse(event.data);
  if (data.id && pending.has(data.id)) {
    const { resolve, reject } = pending.get(data.id);
    pending.delete(data.id);
    if (data.error) reject(new Error(JSON.stringify(data.error)));
    else resolve(data.result);
  }
};

await send('Page.enable', {});
await send('Page.navigate', { url: `${BASE}${hash}` });
await new Promise((r) => setTimeout(r, Number(process.env.WAIT_MS || 2500)));

// 滚到底再读，让懒渲染的内容都进 DOM
await send('Runtime.evaluate', {
  expression: 'window.scrollTo(0, document.body.scrollHeight)',
  awaitPromise: false,
});
await new Promise((r) => setTimeout(r, 700));

const result = await send('Runtime.evaluate', {
  expression: 'document.body.innerText',
  returnByValue: true,
});
const text = result?.result?.value ?? '';
console.log(text);
if (outFile) {
  writeFileSync(outFile, text, 'utf8');
  console.log(`\n[saved] ${outFile}`);
}
ws.close();
