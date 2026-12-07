(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const log = [];
  const idx = () => (history.state && typeof history.state.idx === 'number' ? history.state.idx : null);
  const rec = (label) => log.push({ step: label, hash: location.hash, idx: idx(), historyLength: history.length });

  location.hash = '#/home';
  await sleep(320);
  rec('start home');

  const tab = (href) => document.querySelector('nav a[href="#' + href + '"]');
  tab('/projects').click();
  await sleep(300);
  rec('click tab projects (replace → idx 不变)');
  tab('/gallery').click();
  await sleep(300);
  rec('click tab gallery (replace)');
  tab('/settings').click();
  await sleep(300);
  rec('click tab settings (replace)');
  tab('/projects').click();
  await sleep(300);
  rec('click tab projects (replace)');

  const card = Array.from(document.querySelectorAll('button')).find((b) => (b.innerText || '').indexOf('十一月的海') >= 0);
  card.click();
  await sleep(600);
  rec('click project card (push → idx +1)');

  const d1 = window.__psBack();
  await sleep(400);
  rec('back from project detail (' + d1 + ')');

  location.hash = '#/projects/test-project-1';
  await sleep(500);
  rec('open workbench (push)');
  location.hash = '#/score';
  await sleep(400);
  rec('open score (push)');
  const d2 = window.__psBack();
  await sleep(400);
  rec('back from score (' + d2 + ' → replace，idx 不涨)');
  const d3 = window.__psBack();
  await sleep(300);
  log.push({
    step: 'back on root tab (' + d3 + ')',
    hash: location.hash,
    idx: idx(),
    toast: (document.body.innerText || '').indexOf('再按一次退出') >= 0,
  });

  return log;
})()
