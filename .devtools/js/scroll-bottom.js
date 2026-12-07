(async () => {
  window.scrollTo(0, document.body.scrollHeight);
  await new Promise(r => setTimeout(r, 600));
  const h = document.documentElement.scrollHeight;
  window.scrollTo(0, h);
  await new Promise(r => setTimeout(r, 400));
  return 'scrollHeight=' + h + ' y=' + window.scrollY;
})()
