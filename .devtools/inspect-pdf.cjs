const fs = require('fs');
const s = fs.readFileSync('C:/sheyingruanjian-mobile/src/core/lib/export/pdf.ts', 'utf8');
const idx = [];
let i = -1;
while ((i = s.indexOf('src="', i + 1)) >= 0) idx.push(i);
console.log('src= count', idx.length);
for (const k of idx.slice(0, 6)) console.log(s.slice(Math.max(0, k - 140), k + 220).replace(/\s+/g, ' '));
console.log('=== blob/data mentions');
s.split('\n').forEach((l, n) => {
  if (/blob:|createObjectURL|toDataURL|data:image/.test(l)) console.log(n + 1 + ': ' + l.trim().slice(0, 160));
});
