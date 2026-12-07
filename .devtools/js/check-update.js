// .devtools/js/check-update.js —— 在设置页点「检查更新」，等结果并抓文字
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const find = (text) =>
    Array.from(document.querySelectorAll('button, [role="button"]')).find((el) =>
      (el.innerText || '').includes(text),
    );

  // 滚到底找「检查更新」
  const btn = find('检查更新');
  if (!btn) return { ok: false, why: 'no button', body: document.body.innerText.slice(-600) };
  btn.scrollIntoView({ block: 'center' });
  await sleep(200);
  btn.click();
  await sleep(6000);
  const sheet = document.querySelector('[data-sheet], .m-sheet, [role="dialog"]');
  const text = (sheet?.innerText || document.body.innerText).slice(0, 1400);
  return { ok: true, text };
})();
