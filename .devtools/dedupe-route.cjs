const fs = require('fs');
const p = 'src/core/config/app.ts';
let lines = fs.readFileSync(p, 'utf8').split('\n');
const seen = new Set();
const out = [];
for (const line of lines) {
  const m = line.match(/^\s{2}([A-Za-z][A-Za-z0-9]*):\s/);
  if (m) {
    if (seen.has(m[1])) { console.log('drop dup: ' + line.trim()); continue; }
    seen.add(m[1]);
  }
  out.push(line);
}
fs.writeFileSync(p, out.join('\n'), 'utf8');
console.log('ok');
