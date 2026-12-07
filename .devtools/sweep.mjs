// .devtools/sweep.mjs —— 一次开一个页面，循环跑完所有路由，报告 console 错误与横向溢出
// 用法: node .devtools/sweep.mjs [dark|light]
import { writeFileSync } from 'node:fs';

const CDP = 'http://127.0.0.1:9222';
const BASE = process.env.BASE_URL || 'http://127.0.0.1:5183/';
const MODE = process.argv[2] === 'dark' ? 'dark' : 'light';
const ROUTES = [
  '#/home',
  '#/projects',
  '#/gallery',
  '#/score',
  '#/review',
  '#/book',
  '#/compare',
  '#/growth',
  '#/lab',
  '#/themes',
  '#/trash',
  '#/changelog',
  '#/settings',
];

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
      } else if (msg.method) events.push(msg);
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
await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
  source: `try{var a=JSON.parse(localStorage.getItem('ps:appearance')||'{}');a.themeMode='${MODE}';localStorage.setItem('ps:appearance',JSON.stringify(a));}catch(e){}`,
});

const report = [];
for (const route of ROUTES) {
  const before = cdp.events.length;
  await cdp.send('Page.navigate', { url: 'about:blank' });
  await sleep(250);
  await cdp.send('Page.navigate', { url: BASE + route });
  await sleep(1800);

  const measured = await cdp.send('Runtime.evaluate', {
    expression: `(() => {
      const de = document.documentElement;
      const overflowX = de.scrollWidth - de.clientWidth;
      // 找出比视口宽的可见元素（排除有意横向滚动的容器）
      const wide = [];
      for (const el of document.querySelectorAll('body *')) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.right > de.clientWidth + 1.5) {
          const cs = getComputedStyle(el);
          if (cs.position === 'fixed' || cs.overflowX === 'auto' || cs.overflowX === 'scroll') continue;
          wide.push((el.className && typeof el.className === 'string' ? el.className.split(' ')[0] : el.tagName) + ' +' + Math.round(r.right - de.clientWidth));
        }
      }
      return { overflowX, wide: wide.slice(0, 5), body: document.body.innerText.slice(0, 40).replace(/\\n/g, ' ') };
    })()`,
    returnByValue: true,
  });

  const problems = cdp.events
    .slice(before)
    .map((e) => {
      if (e.method === 'Runtime.exceptionThrown')
        return 'EXC ' + (e.params.exceptionDetails?.exception?.description || e.params.exceptionDetails?.text);
      if (e.method === 'Log.entryAdded' && e.params.entry.level === 'error') return 'LOG ' + e.params.entry.text;
      if (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error')
        return 'ERR ' + (e.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
      return null;
    })
    .filter(Boolean);

  const v = measured.result.value;
  report.push({
    route,
    text: v.body,
    overflowX: v.overflowX,
    wide: v.wide,
    problems: problems.slice(0, 4),
  });
}

const line = (r) =>
  `${r.route.padEnd(12)} overflow=${String(r.overflowX).padStart(3)} wide=${r.wide.length} err=${r.problems.length}` +
  (r.wide.length ? `  [${r.wide.join(', ')}]` : '') +
  (r.problems.length ? `\n    ${r.problems.join('\n    ')}` : '');
console.log(`\n=== ${MODE} ===`);
console.log(report.map(line).join('\n'));
writeFileSync(`.devtools/sweep-${MODE}.json`, JSON.stringify(report, null, 1));
const bad = report.filter((r) => r.problems.length || r.overflowX > 0 || r.wide.length);
console.log(`\n有问题的路由: ${bad.length ? bad.map((r) => r.route).join(' ') : '无'}`);
cdp.close();
