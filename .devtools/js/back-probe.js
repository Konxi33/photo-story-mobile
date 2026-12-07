// .devtools/js/back-probe.js —— 在整页里跑一套返回路径，打印每一步落在哪个路由
// 依赖 use-mobile-back 暴露的 window.__psBack()（非原生环境）
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const steps = [];
  const where = () => location.hash || '/';

  const back = (label) => {
    const decision = window.__psBack ? window.__psBack() : 'no-bridge';
    steps.push(`${label}: ${decision} → ${where()}`);
  };

  // 1. 从主页点进「项目」，再退
  location.hash = '#/home';
  await sleep(700);
  location.hash = '#/projects';
  await sleep(700);
  back('projects 退一步');
  await sleep(700);

  // 2. 项目 → 评分 → 退
  location.hash = '#/score';
  await sleep(700);
  back('score 退一步');
  await sleep(700);

  // 3. 底部标签来回切（替换历史，不该堆栈）
  location.hash = '#/gallery';
  await sleep(600);
  location.hash = '#/settings';
  await sleep(600);
  back('settings 退一步');
  await sleep(700);

  return { steps, historyLength: history.length, final: where() };
})();
