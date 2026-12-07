(() => {
  const root = document.documentElement;
  const header = document.querySelector('header');
  const nav = document.querySelector('nav');
  const read = (el) => {
    if (!el) return null;
    const s = getComputedStyle(el);
    return {
      backdropFilter: s.backdropFilter || s.webkitBackdropFilter,
      background: s.backgroundColor,
    };
  };
  return {
    hash: location.hash,
    perf: root.getAttribute('data-perf'),
    storedPerf: localStorage.getItem('ps:perf-mode'),
    auto: localStorage.getItem('ps:perf-auto'),
    hardwareConcurrency: navigator.hardwareConcurrency,
    deviceMemory: navigator.deviceMemory ?? null,
    header: read(header),
    nav: read(nav),
  };
})()
