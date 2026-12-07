const fs = require('fs');
const p = 'C:/sheyingruanjian-mobile/src/core/lib/export/pptx.ts';
const s = fs.readFileSync(p, 'utf8');
const start = s.indexOf("const VENDOR_SRC = '/vendor/pptxgen.bundle.js';");
const end = s.indexOf('export interface ExportPptxParams');
console.log('start', start, 'end', end);
console.log(s.slice(start, end));
