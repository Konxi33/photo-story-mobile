// 把 changelogs.ts 拆成「手机版」与「电脑版历史」两份（按花括号配对切分，不靠缩进猜）。
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const FILE = path.join(ROOT, 'src', 'core', 'config', 'changelogs.ts');
const DESKTOP = path.join(ROOT, 'src', 'core', 'config', 'changelogs-desktop.ts');
const BACKUP = path.join(ROOT, '.devtools', 'changelogs.orig.ts');

const source = fs.readFileSync(BACKUP, 'utf8');
const start = source.indexOf('export const CHANGELOGS');
if (start < 0) throw new Error('没找到 CHANGELOGS 数组');
const eq = source.indexOf('= [', start);
if (eq < 0) throw new Error('没找到数组起点');
const open = eq + 2;
const close = source.lastIndexOf('];');
if (close < open) throw new Error('没找到数组结尾');

// 逐字符扫，忽略字符串与注释，按深度切出顶层对象
const body = source.slice(open + 1, close);
const parts = [];
let depth = 0;
let current = null;
let quote = null;
let escaped = false;
let lineComment = false;

for (let i = 0; i < body.length; i += 1) {
  const ch = body[i];
  const next = body[i + 1];

  if (lineComment) {
    if (current) current += ch;
    if (ch === '\n') lineComment = false;
    continue;
  }
  if (quote) {
    if (current) current += ch;
    if (escaped) {
      escaped = false;
    } else if (ch === '\\') {
      escaped = true;
    } else if (ch === quote) {
      quote = null;
    }
    continue;
  }
  if (ch === '/' && next === '/') {
    lineComment = true;
    if (current) current += ch;
    continue;
  }
  if (ch === "'" || ch === '"' || ch === '`') {
    quote = ch;
    if (current) current += ch;
    continue;
  }

  if (ch === '{') {
    if (depth === 0) current = '{';
    else if (current) current += ch;
    depth += 1;
    continue;
  }
  if (ch === '}') {
    depth -= 1;
    if (current) current += ch;
    if (depth === 0 && current) {
      parts.push(current.trim());
      current = null;
    }
    continue;
  }
  if (current && depth > 0) current += ch;
}

if (parts.length < 2) throw new Error('拆分失败，条目数 ' + parts.length);

const versionOf = (text) => {
  const matched = text.match(/version:\s*'([^']+)'/);
  return matched ? matched[1] : '';
};

const mobile = parts.filter((text) => versionOf(text).startsWith('0.1.'));
const desktop = parts.filter((text) => !versionOf(text).startsWith('0.1.'));

const INTERFACE = `export interface ChangelogEntry {
  version: string;
  date: string;
  title: string;
  items: string[];
}

`;

const indent = (text) => text.split('\n').map((line) => '  ' + line).join('\n');

const mobileFile = `// src/config/changelogs.ts
// 手机版的更新日志（随应用分发，离线可读）。
//
// 手机版与电脑版各有一份：这里只放手机版本自己的 0.1.x 记录，
// 电脑版 0.9/1.0 的历史在 changelogs-desktop.ts 里备查，不进手机界面。
// 新增版本时在最上面加一条即可。

${INTERFACE}export const CHANGELOGS: ChangelogEntry[] = [
${mobile.map(indent).join(',\n')},
];
`;

const desktopFile = `// src/config/changelogs-desktop.ts
// 电脑版（桌面端）的更新日志存档。
//
// 手机应用不引用这个文件：用户在手机上只该看到手机版改了什么，
// 把电脑版 0.9/1.0 的历史混进来会让人以为手机也经过了那些版本。
// 需要对照电脑版某次改动时，在这里查即可。

${INTERFACE}export const CHANGELOGS_DESKTOP: ChangelogEntry[] = [
${desktop.map(indent).join(',\n')},
];
`;

fs.writeFileSync(FILE, mobileFile, 'utf8');
fs.writeFileSync(DESKTOP, desktopFile, 'utf8');

console.log(
  JSON.stringify(
    {
      mobile: mobile.map(versionOf),
      desktopCount: desktop.length,
      desktopFirst: versionOf(desktop[0]),
      desktopLast: versionOf(desktop[desktop.length - 1]),
      desktopMissingVersion: desktop.filter((text) => !versionOf(text)).length,
      glitch: /\] = \[/.test(mobileFile + desktopFile),
    },
    null,
    2,
  ),
);
