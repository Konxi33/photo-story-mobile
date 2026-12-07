// .devtools/count-highlights.cjs
const fs = require('node:fs');
const path = require('node:path');
const text = fs.readFileSync(path.join(__dirname, '..', 'src/core/config/changelogs.ts'), 'utf8');
const start = text.indexOf("version: '0.1.0'");
const end = text.indexOf("version: '1.0.0'");
const block = text.slice(start, end);
const items = block.split('\n').filter((line) => line.trim().startsWith("'"));
const marked = items.filter((line) => line.includes('【要点】'));
console.log('items', items.length, 'marked', marked.length);
