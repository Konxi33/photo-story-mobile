// .devtools/eval.mjs —— 在当前手机版页面里跑一段 JS（从 stdin 读表达式），打印返回值
// 用法: node .devtools/eval.mjs path/to/snippet.js
import { readFileSync } from 'node:fs';

const CDP = 'http://127.0.0.1:9222';
const BASE = process.env.BASE_URL || 'http://127.0.0.1:5183/';
const [, , file] = process.argv;

async function pageWs() {
  const list = await (await fetch(`${CDP}/json/list`)).json();
  const page =
    list.find((t) => t.type === 'page' && String(t.url).startsWith(BASE)) ||
    list.find((t) => t.type === 'page');
  return page.webSocketDebuggerUrl;
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let id = 0;
    const waiting = new Map();
    ws.addEventListener('open', () =>
      resolve({
        send(method, params = {}, timeout = 120000) {
          return new Promise((res, rej) => {
            const mid = ++id;
            waiting.set(mid, { res, rej });
            ws.send(JSON.stringify({ id: mid, method, params }));
            setTimeout(() => {
              if (waiting.has(mid)) {
                waiting.delete(mid);
                rej(new Error('timeout ' + method));
              }
            }, timeout);
          });
        },
        close: () => ws.close(),
      }),
    );
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && waiting.has(m.id)) {
        const { res, rej } = waiting.get(m.id);
        waiting.delete(m.id);
        m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
      }
    });
    ws.addEventListener('error', reject);
  });
}

const cdp = await connect(await pageWs());
await cdp.send('Runtime.enable');
const res = await cdp.send('Runtime.evaluate', {
  expression: readFileSync(file, 'utf8'),
  awaitPromise: true,
  returnByValue: true,
});
console.log(JSON.stringify(res.result?.value ?? res.exceptionDetails ?? res, null, 1));
cdp.close();
