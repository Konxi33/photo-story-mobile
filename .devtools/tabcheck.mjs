// 检查路由跳转与底部 Tab 高亮：node .devtools/tabcheck.mjs
const CDP = 'http://127.0.0.1:9222';
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8794/';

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
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && waiting.has(msg.id)) {
        const { res, rej } = waiting.get(msg.id);
        waiting.delete(msg.id);
        msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result);
      }
    });
    ws.addEventListener('open', () =>
      resolve({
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
await cdp.send('Page.enable');
await cdp.send('Emulation.setDeviceMetricsOverride', {
  width: 390,
  height: 844,
  deviceScaleFactor: 2,
  mobile: true,
  screenWidth: 390,
  screenHeight: 844,
});

const cases = process.argv.slice(2);
const out = [];
for (const route of cases) {
  await cdp.send('Page.navigate', { url: 'about:blank' });
  await sleep(200);
  await cdp.send('Page.navigate', { url: BASE + route });
  await sleep(2000);
  const r = await cdp.send('Runtime.evaluate', {
    expression: `(() => {
      const nav = document.querySelector('nav');
      const links = nav ? [...nav.querySelectorAll('a')] : [];
      const active = links.filter(a => {
        const sp = a.querySelector('span:last-child') || a;
        const cs = getComputedStyle(sp);
        return (cs.color || '').includes('37, 92, 52') || (a.getAttribute('aria-current') === 'page');
      }).map(a => (a.querySelector('span:last-child')||a).textContent.trim());
      return {
        hash: location.hash,
        h1: (document.querySelector('h1') || {}).textContent || '',
        text: document.body.innerText.slice(0, 60).replace(/\\n/g, ' | '),
        tabCount: links.length,
        active,
        ariaCurrent: links.map(a => a.getAttribute('aria-current')).join(','),
      };
    })()`,
    returnByValue: true,
  });
  out.push({ route, ...r.result.value });
}
for (const o of out) {
  console.log(`${o.route.padEnd(14)} -> hash=${o.hash.padEnd(16)} tabs=${o.tabCount} active=[${o.active.join(',')}] aria=[${o.ariaCurrent}] h1=${o.h1} | ${o.text}`);
}
cdp.close();
