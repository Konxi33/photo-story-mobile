const fs = require('node:fs');
const path = require('node:path');
const dir = path.join(__dirname, '..', 'dist', 'assets');
const name = fs.readdirSync(dir).find((n) => n.endsWith('.css'));
const t = fs.readFileSync(path.join(dir, name), 'utf8');

for (const v of ['--tw-border-style', '--tw-gradient-position', '--tw-shadow', '--tw-ring-shadow', '--tw-inset-shadow', '--tw-inset-ring-shadow', '--tw-ring-offset-shadow', '--tw-blur']) {
  const idxs = [];
  let i = -1;
  while ((i = t.indexOf(v + ':', i + 1)) !== -1) idxs.push(i);
  console.log('\n' + v + ' 声明处 ' + idxs.length + ' 次');
  for (const i of idxs.slice(0, 4)) {
    console.log('   …' + t.slice(Math.max(0, i - 110), i + 90).replace(/\s+/g, ' ') + '…');
  }
}
