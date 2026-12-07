// .devtools/js/grid-probe.js —— 工作台分批渲染：数首屏挂了多少张、滚到底会不会续上
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  location.hash = '#/projects/seed-30-photos';
  await sleep(2600);

  const count = () => document.querySelectorAll('img').length;
  const moreOf = () => {
    const btn = Array.from(document.querySelectorAll('button')).find((el) =>
      /还有 \d+ 张/.test(el.innerText || ''),
    );
    return btn ? btn.innerText.replace(/\s+/g, ' ').trim() : null;
  };

  const first = { imgs: count(), more: moreOf() };

  // 滚到底三次，每次等一会儿
  const steps = [];
  for (let i = 0; i < 4; i += 1) {
    window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' });
    await sleep(700);
    steps.push({ round: i + 1, imgs: count(), more: moreOf() });
  }

  return { first, steps, bodyText: document.body.innerText.slice(0, 260) };
})();
