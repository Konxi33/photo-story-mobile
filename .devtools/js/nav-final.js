(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const log = [];
  const rec = (label, extra) => log.push({ step: label, hash: location.hash, ...(extra || {}) });
  const tab = (href) => document.querySelector('nav a[href="#' + href + '"]');
  const card = () =>
    Array.from(document.querySelectorAll('button')).find((b) => (b.innerText || '').indexOf('十一月的海') >= 0);

  try {
    location.hash = '#/home';
    await sleep(700);
    rec('起点 主页');

    for (const href of ['/projects', '/gallery', '/settings', '/projects']) {
      tab(href).click();
      await sleep(420);
      rec('切 Tab → ' + href);
    }

    if (!card()) return JSON.stringify({ error: 'card missing', head: (document.body.innerText || '').slice(0, 160) });
    card().click();
    await sleep(800);
    rec('点项目卡 → 工作台');

    const dOpen = window.__psBack();
    await sleep(600);
    rec('工作台按返回 #1（关工作台内弹层或退页）', { decision: dOpen });

    location.hash = '#/projects/test-project-1';
    await sleep(700);
    rec('重新进工作台');

    location.hash = '#/score';
    await sleep(700);
    rec('工作台 → 评分页');

    const dScore = window.__psBack();
    await sleep(600);
    rec('评分页按返回', { decision: dScore });

    location.hash = '#/trash';
    await sleep(700);
    rec('我的 → 回收站');

    const dTrash = window.__psBack();
    await sleep(600);
    rec('回收站按返回', { decision: dTrash });

    location.hash = '#/projects/test-project-1';
    await sleep(700);
    location.hash = '#/studio/test-project-1';
    await sleep(900);
    rec('项目详情 → 排版台');

    const dStudio = window.__psBack();
    await sleep(700);
    rec('排版台按返回', { decision: dStudio });

    location.hash = '#/home';
    await sleep(600);
    const dHome = window.__psBack();
    await sleep(400);
    rec('主页按返回（应提示再按一次，不退出）', {
      decision: dHome,
      toast: (document.body.innerText || '').indexOf('再按一次退出') >= 0,
      stillHere: location.hash,
    });
  } catch (err) {
    log.push({ step: 'ERROR', message: String((err && err.message) || err) });
  }
  return JSON.stringify(log);
})()
