const fs = require('node:fs');
const http = require('node:http');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5183';
const ROUTE = process.argv[2] || '/changelog';
const OUT = process.argv[3] || '.devtools/text.json';

function httpJson(url) {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let body = '';
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => {
          try {
            resolve(JSON.parse(body));
          } catch (err) {
            reject(err);
          }
        });
      })
      .on('error', reject);
  });
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const { WebSocket } = require('ws') || {};
    reject(new Error('no ws'));
  });
}

(async () => {
  const targets = await httpJson('http://127.0.0.1:9222/json/list');
  const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  if (!page) throw new Error('no page target');

  const WebSocketImpl = (await import('ws')).default || (await import('ws'));
  const ws = new WebSocketImpl(page.webSocketDebuggerUrl, { perMessageDeflate: false });
  let id = 0;
  const pending = new Map();
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const myId = ++id;
      pending.set(myId, (msg) => (msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result)));
      ws.send(JSON.stringify({ id: myId, method, params }));
    });

  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });

  await send('Page.enable');
  await send('Page.navigate', { url: BASE + '/#' + ROUTE });
  await new Promise((r) => setTimeout(r, 3500));

  const result = await send('Runtime.evaluate', {
    expression: `(() => {
      const text = document.body.innerText;
      return JSON.stringify({
        hash: location.hash,
        versions: Array.from(document.querySelectorAll('[data-version], article, li')).map(n => n.getAttribute && n.getAttribute('data-version')).filter(Boolean).slice(0, 6),
        firstLines: text.split('\\n').slice(0, 22),
        hasM: /0\\.1\\.1\\.0\\.m/.test(text),
        hasDesktopOnly: /0\\.9\\.4|1\\.0\\.0/.test(text),
      });
    })()`,
    returnByValue: true,
  });

  const data = JSON.parse(result.result.value);
  fs.writeFileSync(OUT, JSON.stringify(data, null, 2), 'utf8');
  console.log(JSON.stringify(data, null, 2));
  ws.close();
})().catch((err) => {
  console.error('ERR', err.message);
  process.exit(1);
});
