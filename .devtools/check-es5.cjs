// .devtools/check-es5.cjs
// 0.1.1.0.m：确认 legacy 包真的降到了 ES5（老 WebView 只认到这里）。
//
// 为什么需要单独验：plugin-legacy 会在 index.html 里挂 nomodule 脚本，
// 但如果降级没生效（比如 terser 没装、或某依赖被标成 external），
// 那个「legacy 包」里仍然留着箭头函数 / class / ?.，老内核一样解析失败。
// 这个脚本只做一件事：对 legacy 产物里**代码部分**（去掉字符串与注释）做特征检测。
//
// 用法：node .devtools/check-es5.cjs
// 退出码：发现问题 = 1

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'dist', 'assets');

/** 把字符串与注释清掉，避免把文案里的 `=>` 当成语法 */
function stripLiterals(code) {
  let out = '';
  let i = 0;
  const n = code.length;
  while (i < n) {
    const ch = code[i];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      while (i < n) {
        if (code[i] === '\\') {
          i += 2;
          continue;
        }
        if (code[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      out += '""';
      continue;
    }
    if (ch === '`') {
      i += 1;
      while (i < n) {
        if (code[i] === '\\') {
          i += 2;
          continue;
        }
        if (code[i] === '`') {
          i += 1;
          break;
        }
        i += 1;
      }
      out += '""';
      continue;
    }
    if (ch === '/' && code[i + 1] === '*') {
      const end = code.indexOf('*/', i + 2);
      i = end === -1 ? n : end + 2;
      continue;
    }
    if (ch === '/' && code[i + 1] === '/') {
      while (i < n && code[i] !== '\n') i += 1;
      continue;
    }
    // 正则字面量（粗略：/ 后面直到同行的 /）
    if (ch === '/' && (i === 0 || /[=(,:;[!&|?{}]\s*$/.test(code.slice(Math.max(0, i - 6), i)))) {
      let j = i + 1;
      let inClass = false;
      while (j < n) {
        const c = code[j];
        if (c === '\\') {
          j += 2;
          continue;
        }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) {
          j += 1;
          break;
        } else if (c === '\n') {
          break;
        }
        j += 1;
      }
      out += '/RE/';
      i = j;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

const CHECKS = [
  { id: 'arrow', re: /=>/, note: '箭头函数（ES2015）' },
  { id: 'const', re: /\bconst\s+[A-Za-z_$]/, note: 'const（ES2015）' },
  { id: 'let', re: /\blet\s+[A-Za-z_$]/, note: 'let（ES2015）' },
  { id: 'class', re: /\bclass\s+[A-Za-z_$]/, note: 'class（ES2015）' },
  { id: 'template-literal', re: /\u0060/, note: '模板字符串（ES2015）' },
  { id: 'optional-chain', re: /\?\.[A-Za-z_$(]/, note: '可选链 ?.（ES2020）' },
  { id: 'nullish', re: /\?\?/, note: '空值合并 ??（ES2020）' },
  { id: 'spread', re: /\.\.\.[A-Za-z_$[(]/, note: '展开/剩余参数（ES2015）' },
  { id: 'async', re: /\basync\s+function\b|\basync\s*\(/, note: 'async function（ES2017）' },
  { id: 'generator', re: /\bfunction\s*\*/, note: 'generator（ES2015）' },
];

function main() {
  if (!fs.existsSync(ASSETS)) {
    console.error('[check-es5] 没有 dist/assets，请先 npm run build');
    return 1;
  }

  const legacyFiles = fs.readdirSync(ASSETS).filter((name) => name.includes('legacy') && name.endsWith('.js'));
  if (legacyFiles.length === 0) {
    console.error('[check-es5] dist/assets 里没有 *-legacy-*.js —— legacy 构建没生效');
    return 1;
  }

  let failed = 0;
  for (const name of legacyFiles) {
    const code = stripLiterals(fs.readFileSync(path.join(ASSETS, name), 'utf8'));
    const hits = [];
    for (const check of CHECKS) {
      check.re.lastIndex = 0;
      const m = check.re.exec(code);
      if (!m) continue;
      const start = Math.max(0, m.index - 60);
      hits.push({ ...check, sample: code.slice(start, m.index + 60).replace(/\s+/g, ' ') });
    }
    if (hits.length === 0) {
      console.log(`  ✓ ${name} 是 ES5`);
      continue;
    }
    failed += 1;
    console.error(`  ✗ ${name} 里还有非 ES5 语法：`);
    for (const hit of hits) {
      console.error(`      ${hit.note}  …${hit.sample}…`);
    }
  }

  if (failed > 0) return 1;
  console.log(`[check-es5] OK：${legacyFiles.length} 个 legacy 包都是 ES5`);
  return 0;
}

process.exit(main());
