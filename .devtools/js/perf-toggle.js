(async () => {
  const root = document.documentElement;
  const read = (el) => {
    if (!el) return null;
    const s = getComputedStyle(el);
    return { backdropFilter: s.backdropFilter, background: s.backgroundColor };
  };
  const before = { perf: root.getAttribute('data-perf'), header: read(document.querySelector('header')), nav: read(document.querySelector('nav')) };

  // 走真实入口：setPerfMode 写 localStorage + 立刻 applyPerfMode
  const mod = await import('/src/mobile/support/perf.ts');
  const applied = mod.setPerfMode('smooth');
  await new Promise((r) => setTimeout(r, 220));
  const after = { perf: root.getAttribute('data-perf'), header: read(document.querySelector('header')), nav: read(document.querySelector('nav')), stored: localStorage.getItem('ps:perf-mode') };

  // 再切回自动（清除手动偏好）
  const backToAuto = mod.setPerfMode('auto');
  await new Promise((r) => setTimeout(r, 220));
  const restored = { perf: root.getAttribute('data-perf'), stored: localStorage.getItem('ps:perf-mode'), readBack: mod.readPerfMode(), applied };

  return { before, after, backToAuto, restored };
})()
