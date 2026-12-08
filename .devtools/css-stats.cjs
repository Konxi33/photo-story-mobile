const fs = require('node:fs');
const path = require('node:path');
const dir = path.join(__dirname, '..', 'dist', 'assets');
for (const name of fs.readdirSync(dir).filter((n) => n.endsWith('.css'))) {
  const t = fs.readFileSync(path.join(dir, name), 'utf8');
  const count = (re) => (t.match(re) || []).length;
  console.log(
    name +
      '  bytes=' + t.length +
      '  @property=' + count(/@property/g) +
      '  color-mix=' + count(/color-mix/g) +
      '  oklch=' + count(/oklch/g) +
      '  dvh=' + count(/dvh/g) +
      '  :where=' + count(/:where/g) +
      '  :is=' + count(/:is\(/g),
  );
}
