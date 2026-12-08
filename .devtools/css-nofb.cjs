const fs = require('node:fs');
const path = require('node:path');
const dir = path.join(__dirname, '..', 'dist', 'assets');
const name = fs.readdirSync(dir).find((n) => n.endsWith('.css'));
const t = fs.readFileSync(path.join(dir, name), 'utf8');

// @property 的 initial-value
const propInit = {};
const reProp = /@property\s+(--[\w-]+)\s*\{([^}]*)\}/g;
let m;
while ((m = reProp.exec(t))) {
  const iv = (m[2].match(/initial-value\s*:\s*([^;}]+)/) || [])[1];
  propInit[m[1]] = iv ? iv.trim() : null;
}

// 没有兜底的 var(--tw-X) 引用
const noFb = {};
const reVar = /var\(\s*(--tw-[\w-]+)\s*\)/g;
while ((m = reVar.exec(t))) noFb[m[1]] = (noFb[m[1]] || 0) + 1;

console.log('无兜底 var() 引用的 tw 变量：');
for (const [k, v] of Object.entries(noFb)) {
  console.log('  ' + k + '  x' + v + '   @property initial-value = ' + JSON.stringify(propInit[k]));
}
