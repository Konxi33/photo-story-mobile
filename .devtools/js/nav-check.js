(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const log = [];
  const snap = (label) =>
    log.push({ step: label, hash: location.hash, historyLength: history.length });
  const go = async (hash, label) => {
    location.hash = hash;
    await sleep(320);
    snap(label || hash);
  };
  const back = async (label) => {
    const decision = window.__psBack ? window.__psBack() : 'NO_HOOK';
    await sleep(320);
    log.push({ step: 'BACK ' + label, decision, hash: location.hash, historyLength: history.length });
  };
  const clickTab = async (href, label) => {
    const link = document.querySelector('nav a[href="#' + href + '"]');
    if (!link) return log.push({ step: 'TAB ' + label, error: 'no tab link ' + href });
    link.click();
    await sleep(320);
    snap('TAB ' + label);
  };
  const clickByText = async (selector, text, label) => {
    const el = Array.from(document.querySelectorAll(selector)).find(
      (node) => (node.innerText || '').indexOf(text) >= 0,
    );
    if (!el) return log.push({ step: label, error: 'not found: ' + text });
    el.click();
    await sleep(400);
    snap(label);
  };

  await go('#/home', 'start home');

  /* 1. 四个 Tab 之间切换：根 Tab 用 replace，不堆历史 */
  await clickTab('/projects', 'projects');
  await clickTab('/gallery', 'gallery');
  await clickTab('/settings', 'settings');
  await clickTab('/projects', 'projects again');

  /* 2. 项目 → 工作台（项目卡是 button 不是 a） */
  await clickByText('button', '十一月的海', 'open project card');

  /* 3. 工作台 → 评分页 → 返回：应回项目列表，而不是工作台 */
  await go('#/score', 'score (模拟从工作台进入)');
  await back('on /score');

  /* 4. /trash → 返回落回设置 */
  await go('#/trash', 'trash');
  await back('on /trash');

  /* 5. /studio/:id → 返回落回项目详情 */
  const projectButton = Array.from(document.querySelectorAll('button, a')).find((node) =>
    /^#\/projects\/.+/.test(node.getAttribute('href') || ''),
  );
  let projectId = '';
  if (projectButton) {
    projectId = String(projectButton.getAttribute('href')).replace('#/projects/', '');
  }
  if (!projectId) {
    await go('#/projects', 'back to projects');
    await clickByText('button', '十一月的海', 'open project card again');
    const m = /#\/projects\/([^/?]+)/.exec(location.hash);
    projectId = m ? m[1] : '';
  }
  log.push({ step: 'resolved projectId', projectId });
  if (projectId) {
    await go('#/projects/' + projectId, 'project detail ' + projectId);
    await go('#/studio/' + projectId, 'studio');
    await back('on /studio/:id');
  }

  /* 6. 根 Tab 上按返回：不退出，给「再按一次退出」提示 */
  await go('#/home', 'home');
  const exitDecision = window.__psBack ? window.__psBack() : 'NO_HOOK';
  await sleep(400);
  log.push({
    step: 'BACK on /home (exit intent)',
    decision: exitDecision,
    hash: location.hash,
    toastVisible: (document.body.innerText || '').indexOf('再按一次退出') >= 0,
  });

  return log;
})()
