// 手机端设置「假开关」审计：找出 AppSettings 里存了但没有任何消费方的字段。
// 与电脑端 .devtools/audit-settings-usage.cjs 同思路，但排除规则按手机工程调整。
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const files = walk(SRC);

// 从 domain.ts 抠出 AppSettings 的字段名
const domain = fs.readFileSync(path.join(SRC, 'core', 'types', 'domain.ts'), 'utf8');
const start = domain.indexOf('export interface AppSettings');
if (start < 0) throw new Error('没找到 AppSettings');
let depth = 0;
let end = start;
for (let i = domain.indexOf('{', start); i < domain.length; i += 1) {
  if (domain[i] === '{') depth += 1;
  else if (domain[i] === '}') {
    depth -= 1;
    if (depth === 0) {
      end = i;
      break;
    }
  }
}
const block = domain.slice(start, end);
const fields = [];
for (const line of block.split('\n')) {
  const matched = line.match(/^\s{2}([A-Za-z_][\w]*)\??:/);
  if (matched) fields.push(matched[1]);
}

// 这些文件里出现字段名不算「有消费」
const EXCLUDE = [/src[\\/]core[\\/]types[\\/]domain\.ts$/, /src[\\/]core[\\/]lib[\\/]app-settings\.ts$/, /src[\\/]mobile[\\/]pages[\\/]settings\.tsx$/];

const rows = [];
for (const field of fields) {
  const re = new RegExp('\\b' + field + '\\b', 'g');
  let hits = 0;
  const where = [];
  for (const file of files) {
    if (EXCLUDE.some((rule) => rule.test(file))) continue;
    const text = fs.readFileSync(file, 'utf8');
    const count = (text.match(re) || []).length;
    if (count > 0) {
      hits += count;
      where.push(path.relative(ROOT, file) + '×' + count);
    }
  }
  rows.push({ field, hits, where });
}

const dead = rows.filter((row) => row.hits === 0);
const weak = rows.filter((row) => row.hits > 0 && row.hits <= 3);

console.log('AppSettings 字段数：' + fields.length);
console.log('\n== 完全没有消费方（假开关）==');
for (const row of dead) console.log('  ' + row.field);
console.log('\n== 引用很少（≤3 处，需人工判断是否真生效）==');
for (const row of weak) console.log('  ' + row.field + '  (' + row.hits + ')  ' + row.where.join('  '));

fs.writeFileSync(
  path.join(ROOT, '.devtools', 'settings-audit.json'),
  JSON.stringify({ fields: fields.length, dead: dead.map((r) => r.field), weak }, null, 2),
  'utf8',
);
