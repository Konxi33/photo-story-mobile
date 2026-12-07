// 验证全局任务胶囊：启动假任务 → 截主页 → 切到照片页 → 再截
// 用法: BASE_URL=http://127.0.0.1:5183/ node .devtools/eval.mjs .devtools/js/job-demo.js
(async () => {
  const demo = window.__psJobDemo;
  if (typeof demo !== 'function') return { ok: false, reason: '__psJobDemo 不在（生产构建会摇掉）' };
  location.hash = '#/home';
  await new Promise((r) => setTimeout(r, 500));
  demo(15);
  await new Promise((r) => setTimeout(r, 2500));
  return { ok: true, snapshot: document.body.innerText.slice(0, 300) };
})();
