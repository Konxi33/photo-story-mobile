const fs = require('node:fs');
const path = require('node:path');
const dir = path.join(__dirname, '..', 'dist', 'assets');
const name = fs.readdirSync(dir).find((n) => n.endsWith('.css'));
const t = fs.readFileSync(path.join(dir, name), 'utf8');

// 1. 找出所有 @supports 块，看被它包住的变量是否有 @supports 之外的兜底定义
const supportsBlocks = [];
let i = 0;
while (true) {
  const at = t.indexOf('@supports', i);
  if (at === -1) break;
  let depth = 0;
  let j = t.indexOf('{', at);
  let k = j;
  for (; k < t.length; k += 1) {
    if (t[k] === '{') depth += 1;
    else if (t[k] === '}') { depth -= 1; if (depth === 0) break; }
  }
  supportsBlocks.push({ head: t.slice(at, j), body: t.slice(j + 1, k) });
  i = k + 1;
}
console.log('@supports blocks:', supportsBlocks.length);
for (const b of supportsBlocks) {
  console.log('\n--- ' + b.head.replace(/\s+/g, ' ').trim());
  const vars = [...new Set((b.body.match(/--[a-zA-Z0-9-]+(?=\s*:)/g) || []))];
  console.log('  定义的变量 (' + vars.length + '): ' + vars.slice(0, 30).join(' '));
}

// 2. 每个变量在 @supports 之外有没有定义
const allDefs = {};
const re = /(--[a-zA-Z0-9-]+)\s*:/g;
let m;
while ((m = re.exec(t))) allDefs[m[1]] = (allDefs[m[1]] || 0) + 1;

const insideVars = new Set();
for (const b of supportsBlocks) for (const v of b.body.match(/--[a-zA-Z0-9-]+(?=\s*:)/g) || []) insideVars.add(v);

const missingFallback = [];
for (const v of insideVars) {
  const total = allDefs[v] || 0;
  const inSupports = (() => {
    let c = 0;
    for (const b of supportsBlocks) c += (b.body.match(new RegExp(v.replace(/-/g, '\\-') + '\\s*:', 'g')) || []).length;
    return c;
  })();
  if (total - inSupports <= 0) missingFallback.push(v);
}
console.log('\n只在 @supports 里定义、老内核拿不到的变量 (' + missingFallback.length + '):');
console.log(missingFallback.join(' '));

// 3. 这些变量被谁用了
console.log('\n使用处:');
for (const v of missingFallback) {
  const uses = [];
  const re2 = new RegExp('var\\(' + v.replace(/-/g, '\\-') + '[),]', 'g');
  let c = 0;
  while (re2.exec(t)) c += 1;
  console.log('  ' + v + ' -> var() 用了 ' + c + ' 次');
}
