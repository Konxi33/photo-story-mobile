(() => {
  const app = document.querySelector('#root');
  const header = document.querySelector('header');
  const tabs = document.querySelector('nav');
  return {
    href: location.href,
    title: document.title,
    bodyText: (document.body.innerText || '').slice(0, 600),
    rootChildren: app ? app.children.length : -1,
    headerHeight: header ? header.getBoundingClientRect().height : null,
    navRect: tabs ? tabs.getBoundingClientRect().toJSON() : null,
    scrollHeight: document.documentElement.scrollHeight,
    innerHeight: window.innerHeight,
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
})()
