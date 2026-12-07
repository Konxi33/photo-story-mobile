JSON.stringify({
  ready: document.readyState,
  hash: location.hash,
  bodyLen: (document.body.innerText || '').length,
  bodyHead: (document.body.innerText || '').slice(0, 120),
  buttons: document.querySelectorAll('button').length,
  rootChildren: document.getElementById('root') ? document.getElementById('root').children.length : -1,
  hasBack: typeof window.__psBack,
})
