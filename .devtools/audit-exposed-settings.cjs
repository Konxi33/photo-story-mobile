// 手机端设置页到底暴露了哪些开关（用户能改的），再对照有没有消费方。
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');

const settings = fs.readFileSync(path.join(ROOT, 'src', 'mobile', 'pages', 'settings.tsx'), 'utf8');
const domain = fs.readFileSync(path.join(ROOT, 'src', 'core', 'types', 'domain.ts'), 'utf8');
const start = domain.indexOf('export interface AppSettings');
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
const fields = [];
for (const line of domain.slice(start, end).split('\n')) {
  const m = line.match(/^\s{2}([A-Za-z_][\w]*)\??:/);
  if (m) fields.push(m[1]);
}

const audit = JSON.parse(fs.readFileSync(path.join(ROOT, '.devtools', 'settings-audit.json'), 'utf8'));
const dead = new Set(audit.dead);

const exposed = fields.filter((f) => new RegExp('\\b' + f + '\\b').test(settings));
const exposedDead = exposed.filter((f) => dead.has(f));
const hiddenDead = [...dead].filter((f) => !exposed.includes(f));

console.log('设置页出现的字段（' + exposed.length + '）：');
console.log('  ' + exposed.join(', '));
console.log('\n设置页暴露了、但没人消费（真·假开关，必须修）：');
console.log('  ' + (exposedDead.join(', ') || '无'));
console.log('\n没人消费、但设置页也没暴露（可以不修，或清掉死代码）：');
console.log('  ' + (hiddenDead.join(', ') || '无'));
