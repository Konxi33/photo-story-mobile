const fs = require('node:fs');
const path = require('node:path');
const dir = path.join(__dirname, '..', 'dist', 'assets');
const name = fs.readdirSync(dir).find((n) => n.endsWith('.css'));
const t = fs.readFileSync(path.join(dir, name), 'utf8');

// 1) tw 变量兜底块前面是什么选择器 / 在不在 @supports 里
const anchor = t.indexOf('--tw-rotate-x:initial');
console.log('=== tw 变量声明块前的 900 字符 ===');
console.log(t.slice(Math.max(0, anchor - 900), anchor + 60).replace(/\s+/g, ' '));

// 2) 谁用了 --m-bg-a88 等
for (const v of ['--m-bg-a88', '--m-bg-a92', '--m-bg-a78', '--m-ink-a62', '--m-ink-a08', '--m-good-a14', '--m-warn-a16', '--m-bad-a12', '--m-bad-a14']) {
  const re = new RegExp('var\\(' + v + '[),]', 'g');
  let c = 0;
  let i = -1;
  const ctx = [];
  while ((i = t.indexOf('var(' + v, i + 1)) !== -1) {
    c += 1;
    if (ctx.length < 2) ctx.push(t.slice(Math.max(0, i - 150), i + 60).replace(/\s+/g, ' '));
  }
  console.log('\n' + v + ' 被引用 ' + c + ' 次');
  for (const x of ctx) console.log('   …' + x + '…');
}

