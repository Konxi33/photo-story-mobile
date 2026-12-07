const fs = require('fs');
const s = fs.readFileSync('C:/sheyingruanjian-mobile/src/core/lib/export/pdf.ts', 'utf8');
const i = s.indexOf('const encoded');
console.log(s.slice(Math.max(0, i - 200), i + 1400));
const j = s.indexOf('loadThumbs');
console.log('=== thumbs');
console.log(s.slice(Math.max(0, j - 400), j + 1000));
