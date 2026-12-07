// .devtools/scan-fffd.cjs —— 扫源码里的 U+FFFD（编码损坏会让文件变成二进制，tsc 报 TS1490）
const fs = require('node:fs');
const path = require('node:path');

const roots = process.argv.slice(2);
const TARGETS = roots.length ? roots : ['src', 'index.html', 'scripts'];
const bad = [];
let total = 0;

function walk(target) {
  let stat;
  try {
    stat = fs.statSync(target);
  } catch {
    return;
  }
  if (stat.isDirectory()) {
    for (const name of fs.readdirSync(target)) {
      if (name === 'node_modules' || name === '.git' || name === 'dist') continue;
      walk(path.join(target, name));
    }
    return;
  }
  if (!/\.(ts|tsx|js|mjs|cjs|json|html|css)$/.test(target)) return;
  const text = fs.readFileSync(target, 'utf8');
  total += 1;
  const count = (text.match(/\uFFFD/g) || []).length;
  if (count > 0) bad.push([target, count]);
}

for (const root of TARGETS) walk(root);

if (!bad.length) {
  console.log(`[scan-fffd] OK：${total} 个文件都没有 U+FFFD`);
  process.exit(0);
}
console.log(`[scan-fffd] 发现 ${bad.length} 个文件含 U+FFFD：`);
for (const [file, count] of bad) console.log(`  ${file} → ${count} 处`);
process.exit(1);
