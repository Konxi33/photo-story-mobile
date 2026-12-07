// .devtools/js/back-probe2.js —— 每一步都等路由真的变了再记录
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const steps = [];

  const go = async (hash) => {
    location.hash = hash;
    await sleep(800);
  };

  const back = async (label) => {
    const before = location.hash;
    const decision = window.__psBack ? window.__psBack() : 'no-bridge';
    await sleep(900);
    steps.push(`${label}: ${decision} | ${before} → ${location.hash}`);
  };

  // 场景 A：底部标签根页 —— 应当提示「再按一次退出」，页面不动
  await go('#/projects');
  await back('A 根标签 projects');

  // 场景 B：列表 → 子页 → 返回应当回到列表
  await go('#/gallery');
  await go('#/score');
  await back('B score（projects 的兄弟页）');

  // 场景 C：我的 → 回收站 → 返回应当回到我的
  await go('#/settings');
  await go('#/trash');
  await back('C trash（settings 的子页）');

  // 场景 D：我的 → 关于 → 更新日志 → 返回应当回到我的
  await go('#/settings');
  await go('#/changelog');
  await back('D changelog');

  return { steps, final: location.hash, historyLength: history.length };
})();
