const fs = require('node:fs');
const show = (file, from, len) => {
  const text = fs.readFileSync(file, 'utf8');
  console.log('=== ' + file + ' (' + text.length + ' chars) ===');
  if (from === undefined) console.log(text);
  else console.log(text.slice(from, from + len));
};
show('vite.config.ts');
show('src/mobile/support/polyfills.ts');
show('src/mobile/shell/navigation.ts', 0, 4000);
