// .devtools/scan-mojibake.cjs —— 找出被 GBK 误读过的源码文件
// 判据：出现「銆」「鍔」「鏄」「涓」「鐨」这类 GBK 双字节误读后才会出现的字
const fs = require('node:fs');
const path = require('node:path');

const ROOT = process.cwd();
const PATTERN = /[銆鍔鏄涓鐨勮繖浜嗗簲鍋氳鍚庢柟娉曠殑]/g;
const SKIP = new Set(['node_modules', '.git', 'dist', '.devtools', 'android']);

const hits = [];
let scanned = 0;

function walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const full = path.join(dir, name);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      walk(full);
      continue;
    }
    if (!/\.(ts|tsx|js|mjs|cjs|json|html|css)$/.test(name)) continue;
    const text = fs.readFileSync(full, 'utf8');
    scanned += 1;
    const matched = text.match(PATTERN);
    if (matched) hits.push([path.relative(ROOT, full), matched.length]);
  }
}

walk(ROOT);
console.log(`[scan-mojibake] 扫了 ${scanned} 个文件`);
if (!hits.length) {
  console.log('[scan-mojibake] OK：没有 GBK 误读残留');
  process.exit(0);
}
for (const [file, count] of hits) console.log(`  ${file} → ${count} 处`);
process.exit(1);
