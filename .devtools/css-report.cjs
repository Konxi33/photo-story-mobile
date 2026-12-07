const fs = require('node:fs');
const path = require('node:path');
const dir = 'dist/assets';
const file = fs.readdirSync(dir).find((n) => n.endsWith('.css'));
const css = fs.readFileSync(path.join(dir, file), 'utf8');
const count = (re) => (css.match(re) || []).length;
console.log(file, css.length, 'bytes');
console.log('  :where( =', count(/:where\(/g));
console.log('  :is(    =', count(/:is\(/g));
console.log('  inset-inline =', count(/inset-inline/g));
console.log('  margin-inline =', count(/margin-inline/g));
console.log('  padding-inline =', count(/padding-inline/g));
console.log('  margin-block =', count(/margin-block/g));
console.log('  padding-block =', count(/padding-block/g));
console.log('  inset-block =', count(/inset-block/g));
console.log('  gap: =', count(/gap:/g));
console.log('  dvh =', count(/dvh/g));
for (const m of css.matchAll(/[^{};]{0,80}(?:inset|margin|padding)-(?:inline|block)[^{};]{0,80}/g)) {
  console.log('    LEFT>', m[0].trim().slice(0, 140));
}
