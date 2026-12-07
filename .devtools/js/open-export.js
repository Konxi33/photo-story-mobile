// .devtools/js/open-export.js — 在工作台里打开导出对话框（点底部工具条的「更多」再点「导出成书」）
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const find = (text) =>
    [...document.querySelectorAll('button, [role="button"], a')].find((el) =>
      (el.textContent || '').trim().includes(text),
    );
  const clicked = [];
  for (const label of ['更多', '导出', '导出成书']) {
    const el = find(label);
    if (el) {
      el.click();
      clicked.push(label);
      await sleep(700);
      break;
    }
  }
  await sleep(900);
  const sheets = document.querySelectorAll('[data-sheet], .m-sheet');
  return {
    clicked,
    sheetCount: sheets.length,
    text: (document.body.innerText || '').slice(0, 600),
  };
})()
