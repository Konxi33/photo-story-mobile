const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const file = path.join(ROOT, 'src', 'mobile', 'pages', 'settings.tsx');
const text = fs.readFileSync(file, 'utf8');
const lines = text.split('\n');

const keys = process.argv.slice(2);
for (const key of keys) {
  const re = new RegExp('\\b' + key + '\\b');
  const hits = [];
  lines.forEach((line, index) => {
    if (re.test(line)) hits.push(index + 1);
  });
  console.log('=== ' + key + ' (' + hits.length + ') ===');
  for (const lineNo of hits.slice(0, 8)) {
    console.log('  ' + lineNo + ': ' + lines[lineNo - 1].trim().slice(0, 150));
  }
}
