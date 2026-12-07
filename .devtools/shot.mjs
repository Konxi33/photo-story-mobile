// .devtools/shot.mjs —— 用 CDP 打开手机版页面，按 iPhone 尺寸截图并收集控制台错误
// 用法: node .devtools/shot.mjs <hashRoute> <out.png> [waitMs] [jsFile] [width] [height]
//   hashRoute 形如 "#/home" 或 "#/settings"；写 "-" 表示沿用当前页面
import { writeFileSync, readFileSync } from 'node:fs';

const CDP = 'http://127.0.0.1:9222';
const BASE = process.env.BASE_URL || 'http://127.0.0.1:4173/';
const [, , route = '#/home', out = '.devtools/shot.png', waitArg = '3000', jsFile, wArg = '390', hArg = '844'] =
  process.argv;
const width = Number(wArg);
const height = Number(hArg);

async function pageWs() {
  const list = await (await fetch(`${CDP}/json/list`)).json();
  const page =
    list.find((t) => t.type === 'page' && String(t.url).startsWith(BASE)) ||
    list.find((t) => t.type === 'page' && t.url === 'about:blank') ||
    list.find((t) => t.type === 'page');
  if (!page) throw new Error('no page target; targets=' + list.map((t) => t.url).join(','));
  return page.webSocketDebuggerUrl;
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let id = 0;
    const waiting = new Map();
    const events = [];
    ws.addEventListener('open', () =>
      resolve({
        events,
        send(method, params = {}, timeout = 60000) {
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
      } else if (m.method) {
        events.push(m);
      }
    });
    ws.addEventListener('error', reject);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const cdp = await connect(await pageWs());

await cdp.send('Runtime.enable');
await cdp.send('Log.enable');
await cdp.send('Page.enable');
// dev 服务器上 ?t=xxx 版本的模块会被浏览器 HTTP 缓存住，改了源码却还在跑旧的转换结果
await cdp.send('Network.enable');
await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
await cdp.send('Emulation.setDeviceMetricsOverride', {
  width,
  height,
  deviceScaleFactor: 2,
  mobile: true,
  screenWidth: width,
  screenHeight: height,
});
await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await cdp.send('Emulation.setUserAgentOverride', {
  userAgent:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
});

if (route !== '-') {
  // dev 服务器上模块被 HMR 改过之后，同一个地址再 navigate 可能是空操作，
  // 页面还用着旧的模块图（import 里少了新加的名字就会报 ReferenceError）。
  // FRESH=1 时先清到 about:blank 再进页面，强制重建整棵模块图。
  if (process.env.FRESH === '1') {
    await cdp.send('Page.navigate', { url: 'about:blank' });
    await sleep(250);
  }
  await cdp.send('Page.navigate', { url: BASE + route });
  await sleep(Number(waitArg));
}

if (jsFile) {
  const js = readFileSync(jsFile, 'utf8');
  const res = await cdp.send('Runtime.evaluate', {
    expression: js,
    awaitPromise: true,
    returnByValue: true,
  });
  console.log('JS:', JSON.stringify(res.result?.value ?? res.result));
}

const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
writeFileSync(out, Buffer.from(shot.data, 'base64'));

const problemText = cdp.events
  .filter((e) => e.method === 'Runtime.consoleAPICalled' || e.method === 'Runtime.exceptionThrown' || e.method === 'Log.entryAdded')
  .map((e) => {
    if (e.method === 'Runtime.exceptionThrown') return 'EXC ' + (e.params.exceptionDetails?.exception?.description || e.params.exceptionDetails?.text);
    if (e.method === 'Log.entryAdded') return 'LOG ' + e.params.entry.level + ' ' + e.params.entry.text;
    const type = e.params.type;
    const text = (e.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
    return type + ' ' + text;
  })
  .filter((t) => /error|warn|EXC/i.test(t));

console.log('saved', out);
console.log('problems:', problemText.length ? JSON.stringify(problemText.slice(0, 12), null, 1) : 'none');
cdp.close();
