(async () => {
  const a = JSON.parse(localStorage.getItem('ps:appearance') || '{}');
  a.themeMode = 'dark';
  localStorage.setItem('ps:appearance', JSON.stringify(a));
  return 'dark set';
})()
