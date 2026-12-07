const fs = require('fs');
const s = fs.readFileSync('C:/sheyingruanjian-mobile/src/core/lib/export/pdf.ts', 'utf8');
const i = s.indexOf('coverImg');
console.log(s.slice(Math.max(0, i - 1500), i + 900));
console.log('=== url helpers in lib/export');
for (const f of fs.readdirSync('C:/sheyingruanjian-mobile/src/core/lib/export')) {
  const t = fs.readFileSync('C:/sheyingruanjian-mobile/src/core/lib/export/' + f, 'utf8');
  if (/toDataUrl|toDataURL|objectUrl|ObjectURL/.test(t)) console.log('>>', f);
}
