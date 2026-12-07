// .devtools/fix-pdfgrid-score.cjs
const fs = require('node:fs');
const path = require('node:path');
const file = path.join(__dirname, '..', 'src/core/lib/export/pdf-grid.ts');
let text = fs.readFileSync(file, 'utf8');
const before = (text.match(/\$\{score\.overall\.toFixed\(1\)\}/g) || []).length;
text = text.split('${score.overall.toFixed(1)}').join('${read.overall.toFixed(1)}');
fs.writeFileSync(file, text, 'utf8');
console.log('replaced ' + before);
