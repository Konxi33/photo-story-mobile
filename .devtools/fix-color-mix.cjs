// .devtools/fix-color-mix.cjs
// 把 `color-mix(in srgb, var(--m-x) N%, transparent)` 换成语义令牌 var(--m-x-aN)，
// 老 WebView 上退化成预置 rgba，新 WebView 上由 @supports 重新算成实时混色。
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', 'src');
const PATTERN = /color-mix\(in srgb,\s*var\((--m-[a-z0-9-]+)\)\s*(\d+)%,\s*transparent\)/g;

function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue;
      walk(full, out);
    } else if (/\.(tsx?|css)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

let touched = 0;
let replaced = 0;
for (const file of walk(ROOT, [])) {
  const before = fs.readFileSync(file, 'utf8');
  const after = before.replace(PATTERN, (_, token, percent) => {
    replaced += 1;
    return `var(${token}-a${percent})`;
  });
  if (after !== before) {
    fs.writeFileSync(file, after, 'utf8');
    touched += 1;
    console.log('改：' + path.relative(ROOT, file));
  }
}
console.log(`\n共替换 ${replaced} 处，涉及 ${touched} 个文件`);

// 剩下没被换掉的 color-mix（不在白名单里的写法）列出来人工看
const leftovers = [];
for (const file of walk(ROOT, [])) {
  const text = fs.readFileSync(file, 'utf8');
  text.split('\n').forEach((line, i) => {
    if (line.includes('color-mix(')) leftovers.push(`${path.relative(ROOT, file)}:${i + 1}  ${line.trim()}`);
  });
}
console.log('\n剩余 color-mix：');
console.log(leftovers.join('\n') || '（无）');
