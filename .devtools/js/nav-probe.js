(() => {
  const anchors = Array.from(document.querySelectorAll('a')).map((a) => ({
    href: a.getAttribute('href'),
    text: (a.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 40),
  }));
  const clickable = Array.from(document.querySelectorAll('[role="button"], button, article')).slice(0, 20).map((el) => ({
    tag: el.tagName,
    cls: String(el.className).slice(0, 60),
    text: (el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 40),
  }));
  return { hash: location.hash, anchors, clickable };
})()
