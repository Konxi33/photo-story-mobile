// .devtools/seed.mjs —— 在手机版开发服务器里灌入一个测试项目 + 3 张照片
// 用法: BASE_URL=http://127.0.0.1:5183/ node .devtools/seed.mjs
const CDP = 'http://127.0.0.1:9222';
const BASE = process.env.BASE_URL || 'http://127.0.0.1:5183/';

async function pageWs() {
  const list = await (await fetch(`${CDP}/json/list`)).json();
  const page =
    list.find((t) => t.type === 'page' && String(t.url).startsWith(BASE)) ||
    list.find((t) => t.type === 'page' && t.url === 'about:blank') ||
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
        send(method, params = {}, timeout = 180000) {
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const SEED = String.raw`(async () => {
  const db = await import('/src/core/lib/db/index.ts');
  const upload = await import('/src/core/lib/upload/index.ts');
  const bookStore = await import('/src/core/lib/book/store.ts');
  const { ProjectRepository, PhotoRepository, KvRepository } = db;

  const now = Date.now();
  const projectId = 'test-project-1';
  try { await ProjectRepository.delete(projectId); } catch {}

  await ProjectRepository.create({
    id: projectId,
    name: '十一月的海',
    createdAt: now - 86400000 * 3,
    updatedAt: now,
    exportSettings: {
      includeCover: true,
      includeOverview: true,
      includeAppendix: true,
      format: 'pdf',
      paper: 'a4',
      margin: 'normal',
      frame: 'none',
      editions: {}
    },
    schemaVersion: 1
  });

  const files = ['sea-01.jpg', 'sea-02.jpg', 'sea-03.jpg'];
  const palettes = [
    ['#2c4a63', '#c98a5a'],
    ['#2f4b3a', '#d9b26a'],
    ['#1b2b3a', '#7f9fb5'],
  ];
  // 测试图在页面里用 canvas 现画：不依赖 public/ 里的静态文件
  // （public 是会被打进 APK 的，测试资源不能留在那里）。
  const makeTestJpeg = async (index) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 1600;
    const ctx = canvas.getContext('2d');
    const [from, to] = palettes[index % palettes.length];
    const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
    grad.addColorStop(0, from);
    grad.addColorStop(1, to);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'rgba(255, 246, 224, 0.92)';
    ctx.beginPath();
    ctx.arc(canvas.width * 0.72, canvas.height * 0.22, 42, 0, Math.PI * 2);
    ctx.fill();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    return blob;
  };
  const log = [];
  for (let index = 0; index < files.length; index += 1) {
    const name = files[index];
    const blob = await makeTestJpeg(index);
    const file = new File([blob], name, { type: 'image/jpeg' });
    const photo = await upload.uploadOnePhoto(file, projectId);
    if (index < 2) {
      const analysis = {
        title: index === 0 ? '退潮线' : '礁石上的等',
        story:
          index === 0
            ? '潮水退到最远的地方，沙上留下一条细白的线。他蹲下去，把被浪推歪的贝壳扶正，像在替谁整理衣角。风从背后过来，带着盐粒，也带着远处渔船归港的柴油味。'
            : '礁石被浪磨了很多年，边缘圆钝。她站在上面，脚尖悬空，等一个确定的落点。海面反着午后的白光，亮得让人眯眼。',
        tags: ['海边', '午后', '静态'],
        mood: '平静',
        colorGrade: '冷调',
        score: {
          overall: index === 0 ? 82 : 76,
          breakdown: {
            composition: 84,
            lighting: 80,
            color: 78,
            subject: 72,
            timing: 70,
            technique: 80,
          },
        },
        scoreAdvice: '构图稳，主体偏小，可再靠近一点。',
        technique: { composition: '三分法', lighting: '自然光', suggestion: '尝试更低机位。' }
      };
      await PhotoRepository.update(photo.id, {
        status: 'success',
        selected: index === 0,
        analysis,
        meta: { model: 'mock', promptVersion: 'v19', durationMs: 1200, warnings: [] },
        updatedAt: Date.now()
      });
      log.push(photo.id + ' ok:' + analysis.title);
    } else {
      await PhotoRepository.update(photo.id, {
        status: 'failed',
        error: { code: 'AI_TIMEOUT', message: '模型超时', retryable: true, attempts: 1, at: Date.now() },
        updatedAt: Date.now()
      });
      log.push(photo.id + ' failed');
    }
  }

  const photos = await PhotoRepository.listByProject(projectId);
  await bookStore.writeBook({
    projectId,
    chapters: [
      { id: 'ch-1', title: '一、退潮', note: '最早的一组', photoIds: photos.slice(0, 2).map((p) => p.id) },
      { id: 'ch-2', title: '二、礁石', note: '', photoIds: photos.slice(2).map((p) => p.id) }
    ],
    updatedAt: Date.now()
  });
  localStorage.setItem('ps:last-project', projectId);
  return { projectId, log, count: photos.length };
})()`;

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
await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await cdp.send('Emulation.setUserAgentOverride', {
  userAgent:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
});

if (!String((await cdp.send('Runtime.evaluate', { expression: 'location.href', returnByValue: true })).result.value).startsWith(BASE)) {
  await cdp.send('Page.navigate', { url: BASE + '#/home' });
  await sleep(4000);
}

const res = await cdp.send('Runtime.evaluate', { expression: SEED, awaitPromise: true, returnByValue: true });
console.log(JSON.stringify(res.result?.value ?? res.exceptionDetails ?? res, null, 1));
cdp.close();
