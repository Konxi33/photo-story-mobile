// 校验 public/compat/prelude.js：语法可用 + 不含 ES2015+ 语法 + 关键垫片都在。
const fs = require('node:fs');
const path = require('node:path');
const target = path.resolve(__dirname, '..', 'public', 'compat', 'prelude.js');
const code = fs.readFileSync(target, 'utf8');

function stripLiterals(s) {
  let o = '';
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '"' || c === "'") {
      const q = c;
      i += 1;
      while (i < s.length) {
        if (s[i] === '\\') { i += 2; continue; }
        if (s[i] === q) { i += 1; break; }
        i += 1;
      }
      o += '""';
      continue;
    }
    if (c === '/' && s[i + 1] === '*') {
      const e = s.indexOf('*/', i + 2);
      i = e === -1 ? s.length : e + 2;
      continue;
    }
    if (c === '/' && s[i + 1] === '/') {
      while (i < s.length && s[i] !== '\n') i += 1;
      continue;
    }
    o += c;
    i += 1;
  }
  return o;
}

const bare = stripLiterals(code);
const checks = [
  [/=>/, '箭头函数'],
  [/\bconst\s+[A-Za-z_$]/, 'const'],
  [/\blet\s+[A-Za-z_$]/, 'let'],
  [/\bclass\s+[A-Za-z_$]/, 'class'],
  [/\u0060/, '模板字符串'],
  [/\?\.[A-Za-z_$(]/, '可选链'],
  [/\?\?/, '空值合并'],
  [/\.\.\.[A-Za-z_$[(]/, '展开'],
  [/\basync\s+function\b/, 'async'],
  [/\bfunction\s*\*/, 'generator'],
];
let bad = 0;
for (const [re, name] of checks) {
  if (re.test(bare)) { console.error('非 ES5：' + name); bad += 1; }
}

const must = ['__PS_COMPAT_PRELUDE__', '__PS_OLDWEBVIEW_SHIM__', 'BigInt', 'RegExp', 'AbortController', 'AbortSignal', 'globalThis', 'asyncIterator', 'Promise', 'queueMicrotask', 'ResizeObserver'];
const missing = must.filter((k) => code.indexOf(k) < 0);
if (missing.length) { console.error('缺少：' + missing.join(', ')); bad += 1; }

if (bad) {
  console.error('[verify-prelude] FAIL');
  process.exit(1);
}
console.log('[verify-prelude] OK — ' + code.length + ' 字节，纯 ES5，关键垫片齐全');
