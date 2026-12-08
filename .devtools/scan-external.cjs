// 扫描 src/ 与 index.html 里的外部 URL：手机版必须是「本地跑」，网络只允许用户自己配的 AI 与更新检查。
const fs = require('node:fs');
const path = require('node:path');

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (['node_modules', 'dist', 'android', 'build', '.git'].includes(entry.name)) continue;
      walk(full, out);
    } else {
      out.push(full);
    }
  }
  return out;
}

const files = walk('src').concat(['index.html']);
const found = new Map();
for (const file of files) {
  const text = fs.readFileSync(file, 'utf8');
  const matches = text.match(/https?:\/\/[^\s'"`)]+/g);
  if (!matches) continue;
  for (const url of new Set(matches)) {
    if (!found.has(url)) found.set(url, []);
    found.get(url).push(file);
  }
}

const rows = [...found.entries()].sort((a, b) => a[0].localeCompare(b[0]));
for (const [url, where] of rows) {
  console.log(url + '  <-  ' + [...new Set(where)].slice(0, 3).join(', '));
}
console.log('---- 共 ' + rows.length + ' 个外部 URL');
