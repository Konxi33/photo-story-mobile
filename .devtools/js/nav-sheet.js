(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const log = [];
  const sheetOpen = () => !!document.querySelector('[role="dialog"]');
  const rec = (label, extra) => log.push({ step: label, hash: location.hash, sheet: sheetOpen(), ...(extra || {}) });
  try {
    location.hash = '#/score?sheet=1';
    await sleep(1200);
    rec('arrive /score');

    // 点「退潮线」那一行，打开详情弹层
    const rowBtn = Array.from(document.querySelectorAll('button')).find((b) => (b.innerText || '').indexOf('退潮线') >= 0);
    if (!rowBtn) return JSON.stringify({ error: 'row not found', body: (document.body.innerText || '').slice(0, 200) });
    rowBtn.click();
    await sleep(700);
    rec('open detail sheet (点「退潮线」)', { advice: (document.querySelector('[role="dialog"]') ? document.querySelector('[role="dialog"]').innerText : '').slice(0, 80) });

    const d1 = window.__psBack();
    await sleep(450);
    rec('BACK #1 → 应只关弹层', { decision: d1 });

    const d2 = window.__psBack();
    await sleep(450);
    rec('BACK #2 → 应退到 /projects', { decision: d2 });
  } catch (err) {
    log.push({ step: 'ERROR', message: String((err && err.message) || err) });
  }
  return JSON.stringify(log);
})()
