const fs = require('node:fs');
const path = require('node:path');
const dir = path.join(__dirname, '..', 'dist', 'assets');
const name = fs.readdirSync(dir).find((n) => n.endsWith('.css'));
const t = fs.readFileSync(path.join(dir, name), 'utf8');

function show(re, label, limit) {
  console.log('\n=== ' + label + ' ===');
  const hits = t.match(re) || [];
  console.log('count', hits.length);
  for (const h of hits.slice(0, limit || 3)) console.log(h.replace(/\s+/g, ' ').slice(0, 420));
}

show(/\.[a-zA-Z0-9\\:_-]*shadow[^{]*\{[^}]*\}/g, '.shadow-* 工具类', 3);
show(/\.[a-zA-Z0-9\\:_-]*ring-1[^{]*\{[^}]*\}/g, '.ring-* 工具类', 2);
show(/\.[^{}]*backdrop-blur[^{]*\{[^}]*\}/g, '.backdrop-blur-*', 2);
console.log('\n=== m-glass 定义 ===');
const g = t.match(/\.m-glass[^{]*\{[^}]*\}/g) || [];
for (const x of g) console.log(x.replace(/\s+/g, ' ').slice(0, 600));
