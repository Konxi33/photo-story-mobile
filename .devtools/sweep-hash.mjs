// .devtools/sweep-hash.mjs —— 一次 CDP 会话里跑多个 hash 路由并截图
// 用法: node .devtools/sweep-hash.mjs <outPrefix> <route1> <route2> ...
//   route 形如 /home 或 #/home
import { writeFileSync } from 'node:fs';

const CDP = 'http://127.0.0.1:9222';
const BASE = process.env.BASE_URL || 'http://127.0.0.1:5183/';
const [, , prefix = '.devtools/sw', ...routes] = process.argv;
const WAIT = Number(process.env.WAIT || 2200);
const width = 390;
const height = 844;

const list = await (await fetch(`${CDP}/json/list`)).json();
const page =
  list.find((t) => t.type === 'page' && String(t.url).startsWith(BASE)) ||
  list.find((t) => t.type === 'page' && t.url === 'about:blank') ||
  list.find((t) => t.type === 'page');
if (!page) throw new Error('no page target');

const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const waiting = new Map();
let events = [];
await new Promise((res, rej) => {
  ws.addEventListener('open', res);
  ws.addEventListener('error', rej);
});
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && waiting.has(m.id)) {
    const { res, rej } = waiting.get(m.id);
    waiting.delete(m.id);
    m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
  } else if (m.method) {
    events.push(m);
  }
});
const send = (method, params = {}, timeout = 60000) =>
  new Promise((res, rej) => {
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', {
  width,
  height,
  deviceScaleFactor: 2,
  mobile: true,
  screenWidth: width,
  screenHeight: height,
});
await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await send('Emulation.setUserAgentOverride', {
  userAgent:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
});

for (const route of routes) {
  const hash = route.startsWith('#') ? route : '#' + (route.startsWith('/') ? route : '/' + route);
  const name = hash.replace(/[#/]/g, '') || 'root';
  events = [];
  await send('Page.navigate', { url: BASE + hash });
  await sleep(WAIT);
  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  const out = `${prefix}-${name}.png`;
  writeFileSync(out, Buffer.from(shot.data, 'base64'));
  const problems = events
    .filter((e) => e.method === 'Runtime.consoleAPICalled' || e.method === 'Runtime.exceptionThrown' || e.method === 'Log.entryAdded')
    .map((e) => {
      if (e.method === 'Runtime.exceptionThrown') {
        return 'EXC ' + (e.params.exceptionDetails?.exception?.description || e.params.exceptionDetails?.text);
      }
      if (e.method === 'Log.entryAdded') return 'LOG ' + e.params.entry.level + ' ' + e.params.entry.text;
      const type = e.params.type;
      const text = (e.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
      return type + ' ' + text;
    })
    .filter((t) => /error|warn|EXC/i.test(t));
  console.log(out, problems.length ? JSON.stringify(problems.slice(0, 6)) : 'ok');
}

ws.close();
