// .devtools/shot-dark.mjs —— 先设深色偏好再截图（shot.mjs 的 js 在导航之后跑，对首屏无效）
// 用法: node .devtools/shot-dark.mjs <hashRoute> <out.png> [waitMs]
const { writeFileSync } = await import('node:fs');

const CDP = 'http://127.0.0.1:9222';
const BASE = process.env.BASE_URL || 'http://127.0.0.1:5183/';
const [, , route = '#/home', out = '.devtools/dark.png', waitArg = '2500'] = process.argv;

async function pageWs() {
  const list = await (await fetch(`${CDP}/json/list`)).json();
  const page =
    list.find((t) => t.type === 'page' && String(t.url).startsWith(BASE)) ||
    list.find((t) => t.type === 'page' && t.url === 'about:blank') ||
    list.find((t) => t.type === 'page');
  if (!page) throw new Error('no page target');
  return page.webSocketDebuggerUrl;
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let id = 0;
    const waiting = new Map();
    const events = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && waiting.has(msg.id)) {
        const { res, rej } = waiting.get(msg.id);
        waiting.delete(msg.id);
        msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result);
      } else if (msg.method) {
        events.push(msg);
      }
    });
    ws.addEventListener('open', () =>
      resolve({
        events,
        send(method, params = {}) {
          return new Promise((res, rej) => {
            const mid = ++id;
            waiting.set(mid, { res, rej });
            ws.send(JSON.stringify({ id: mid, method, params }));
          });
        },
        close: () => ws.close(),
      }),
    );
    ws.addEventListener('error', reject);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cdp = await connect(await pageWs());
await cdp.send('Runtime.enable');
await cdp.send('Log.enable');
await cdp.send('Page.enable');
await cdp.send('Emulation.setDeviceMetricsOverride', {
  width: 390,
  height: 844,
  deviceScaleFactor: 2,
  mobile: true,
  screenWidth: 390,
  screenHeight: 844,
});
await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await cdp.send('Emulation.setUserAgentOverride', {
  userAgent:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
});
// 在页面脚本之前改偏好，首帧就是深色
const DEFAULT_PREFS = process.env.DARK === '0' ? "{a.themeMode='light';}" : "{a.themeMode='dark';}";
await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
  source: `try{var a=JSON.parse(localStorage.getItem('ps:appearance')||'{}');${DEFAULT_PREFS}localStorage.setItem('ps:appearance',JSON.stringify(a));}catch(e){}`,
});
// 先离开应用页：只在 hash 变化不会重建文档，addScriptToEvaluateOnNewDocument 就不会跑
await cdp.send('Page.navigate', { url: 'about:blank' });
await sleep(600);
await cdp.send('Page.navigate', { url: BASE + route });
await sleep(Number(waitArg));
const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
writeFileSync(out, Buffer.from(shot.data, 'base64'));
console.log('saved', out);
cdp.close();
