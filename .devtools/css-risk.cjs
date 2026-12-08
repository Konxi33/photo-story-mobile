// 统计 dist CSS 里的老内核风险点
const fs = require('node:fs');
const path = require('node:path');
const dir = 'dist/assets';
const files = fs.readdirSync(dir).filter((n) => n.endsWith('.css'));
const patterns = {
  oklch: /oklch\(/g,
  colorMix: /color-mix\(/g,
  atProperty: /@property/g,
  has: /:has\(/g,
  insetShorthand: /(^|[;{}\s])inset\s*:/g,
  gapDecl: /(^|[;{}\s])gap\s*:/g,
  containerQuery: /@container/g,
  nesting: /&/g,
  supports: /@supports/g,
  dvh: /dvh/g,
  backdrop: /backdrop-filter/g,
};
for (const name of files) {
  const css = fs.readFileSync(path.join(dir, name), 'utf8');
  const counts = Object.entries(patterns).map(([k, re]) => k + '=' + ((css.match(re) || []).length));
  console.log(name, css.length + 'B', counts.join(' '));
}
