const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', 'src');
const hits = {};
const pats = [
  /\b(?:border|border-t|border-b|border-l|border-r|border-2|border-x|border-y)\b/,
  /\bshadow(?:-sm|-md|-lg|-xl|-2xl)?\b/,
  /\bring(?:-\d)?\b/,
  /\bblur(?:-\w+)?\b/,
  /\bbackdrop-blur(?:-\w+)?\b/,
  /\bbg-gradient-to-\w+\b/,
  /\bfrom-[\w-]+\b/,
  /\bvia-[\w-]+\b/,
  /\bto-[\w-]+\b/,
  /\bdivide-[xy]\b/,
  /\brotate-\d+\b/,
  /\bskew-[xy]-\d+\b/,
  /\bdrop-shadow\b/,
  /\bopacity-\d+\b/,
  /\boutline\b/,
];

function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(tsx?|css)$/.test(e.name)) {
      const text = fs.readFileSync(p, 'utf8');
      const lines = text.split(/\r?\n/);
      lines.forEach((line, idx) => {
        // 只看 className / class 里出现的类名
        if (!/className=|class=|\.css|@apply/.test(line) && !p.endsWith('.css')) return;
        pats.forEach((re, i) => {
          const m = line.match(re);
          if (m) {
            const key = i;
            hits[key] = hits[key] || [];
            hits[key].push(path.relative(root, p) + ':' + (idx + 1) + '  ' + line.trim().slice(0, 120));
          }
        });
      });
    }
  }
}
walk(root);

const labels = [
  'border', 'shadow', 'ring', 'blur', 'backdrop-blur', 'bg-gradient', 'from-', 'via-', 'to-', 'divide', 'rotate', 'skew', 'drop-shadow', 'opacity', 'outline',
];
labels.forEach((l, i) => {
  const arr = hits[i] || [];
  console.log('\n=== ' + l + ' : ' + arr.length + ' 处 ===');
  arr.slice(0, 6).forEach((x) => console.log('  ' + x));
});
