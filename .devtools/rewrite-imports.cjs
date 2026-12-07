// 一次性脚本：把桌面版复制过来的 core 代码里的 @/lib、@/types、@/config 改成 @/core/...
const fs = require('node:fs');
const path = require('node:path');

const ROOT = 'C:/sheyingruanjian-mobile/src/core';
const walk = (dir, out = []) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
};

let changed = 0;
for (const file of walk(ROOT)) {
  const src = fs.readFileSync(file, 'utf8');
  const next = src
    .replace(/(['"])@\/lib\//g, '$1@/core/lib/')
    .replace(/(['"])@\/types\//g, '$1@/core/types/')
    .replace(/(['"])@\/config\//g, '$1@/core/config/');
  if (next !== src) {
    fs.writeFileSync(file, next, 'utf8');
    changed += 1;
  }
}
console.log('rewritten', changed);
