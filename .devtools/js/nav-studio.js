(() => {
  const errs = [];
  window.addEventListener('error', (e) => errs.push(String(e.message)));
  return Promise.resolve().then(() => ({
    hash: location.hash,
    hasBackHook: typeof window.__psBack === 'function',
    rootHTML: (document.querySelector('#root')?.innerHTML || '').slice(0, 300),
    bodyText: (document.body.innerText || '').slice(0, 300),
    errs,
  }));
})()
