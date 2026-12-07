// .devtools/js/open-more.js — 点开吸底工具条上的「⋯」，把弹出的操作列出来
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const buttons = [...document.querySelectorAll('button')];
  const target = buttons.find((b) => (b.getAttribute('aria-label') || '') === '更多操作') || buttons.find((b) => (b.textContent || '').trim() === '⋯');
  if (!target) return { error: 'no more button', labels: buttons.map((b) => b.getAttribute('aria-label') || b.textContent.trim()).slice(-12) };
  target.click();
  await sleep(900);
  const text = document.body.innerText || '';
  return { text: text.slice(text.indexOf('更多操作'), text.indexOf('更多操作') + 800) };
})()
