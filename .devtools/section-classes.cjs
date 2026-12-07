// .devtools/section-classes.cjs
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');

for (const rel of ['src/core/lib/export/pdf.ts', 'src/core/lib/export/pdf-design.ts']) {
  const text = fs.readFileSync(path.join(root, rel), 'utf8');
  const re = /<section class="([^"]*)"/g;
  const set = new Set();
  let m;
  while ((m = re.exec(text))) set.add(m[1]);
  console.log(rel, [...set]);
}
