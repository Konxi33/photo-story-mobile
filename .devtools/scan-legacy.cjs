// .devtools/scan-legacy.cjs
// 0.1.1.0.m：扫「老 WebView 会当场崩溃」的正则字面量。
//
// 为什么需要它：这类问题不是运行时失败，是**解析阶段** SyntaxError，
// try/catch 接不住、控制台也看不到。只能靠静态扫描提前发现。
// 目标机型：红米 8A（安卓 8），出厂 WebView 相当于 Chrome 5x。
//
// 关键区别（本脚本存在的意义）：
// · `/...(?<=x).../` 这种**正则字面量**在解析阶段就 SyntaxError，整个 bundle 不执行 → 白屏。
// · `new RegExp("...(?<=x)...")` 是运行时构造，老内核只有真用到那条才抛，
//   抛的是普通 Error，被上层接住就只影响单个功能。
// 所以只有字面量算失败，运行时构造只记 warning。
//
// 用法：node .devtools/scan-legacy.cjs            # 扫 src + dist
//      node .devtools/scan-legacy.cjs --src      # 只扫源码
// 退出码：发现字面量问题 = 1

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

/** 每一条：正则字面量里出现即判失败 */
const RULES = [
  {
    id: 'lookbehind',
    chrome: 62,
    re: /\(\?<[=!]/,
    why: '后行断言 lookbehind，Chrome 62+',
  },
  {
    id: 'unicode-property',
    chrome: 64,
    re: /\\p\{[A-Za-z_]+\}/,
    why: '\\p{...} 需要 u 标志且 Chrome 64+',
  },
  {
    id: 'named-group',
    chrome: 64,
    re: /\(\?<[A-Za-z_]/,
    why: '具名捕获组，Chrome 64+',
  },
];

/** 只扫这些扩展名（.css/.html 里的字符串不会在解析阶段崩，跳过） */
const EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']);

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.next',
  'dist',
  'android',
  '.devtools',
  '__snapshots__',
]);

function walk(dir, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(full, out);
      continue;
    }
    if (!EXTS.has(path.extname(entry.name))) continue;
    out.push(full);
  }
}

/** 上一处有意义的字符能不能让后面的 `/` 被当成正则起点 */
const REGEX_PRECEDERS = new Set([
  '(',
  ',',
  '=',
  ':',
  '[',
  '!',
  '&',
  '|',
  '?',
  '{',
  '}',
  ';',
  '+',
  '-',
  '*',
  '%',
  '<',
  '>',
  '~',
  '^',
]);

const REGEX_KEYWORDS = [
  'return',
  'typeof',
  'instanceof',
  'in',
  'of',
  'new',
  'delete',
  'void',
  'throw',
  'case',
  'do',
  'else',
  'yield',
  'await',
];

/**
 * 从一行代码里找出所有**正则字面量**的文本（不含两侧斜杠）。
 *
 * 这里没必要做完整 JS 词法分析，只需要区分三种状态：
 * 字符串（' " `，含转义）、注释（// 与 /*）、正则字面量。
 * 其余情况靠「前一个有意义字符」判断 `/` 是除法还是正则起点。
 */
function findRegexLiterals(line) {
  const out = [];
  const n = line.length;
  let i = 0;
  let lastSignificant = '';
  let lastWordEnd = 0;

  while (i < n) {
    const ch = line[i];

    // 普通字符串
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      while (i < n) {
        if (line[i] === '\\') {
          i += 2;
          continue;
        }
        if (line[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      lastSignificant = '"';
      lastWordEnd = i;
      continue;
    }

    // 模板字符串（不处理里面的 ${} 嵌套，扫描场景够用）
    if (ch === '`') {
      i += 1;
      while (i < n) {
        if (line[i] === '\\') {
          i += 2;
          continue;
        }
        if (line[i] === '`') {
          i += 1;
          break;
        }
        i += 1;
      }
      lastSignificant = '"';
      lastWordEnd = i;
      continue;
    }

    // 注释
    if (ch === '/' && line[i + 1] === '/') {
      break;
    }
    if (ch === '/' && line[i + 1] === '*') {
      const end = line.indexOf('*/', i + 2);
      i = end === -1 ? n : end + 2;
      continue;
    }

    // 可能是正则起点
    if (ch === '/') {
      const word = line.slice(lastWordEnd, i).trim();
      const keywordBefore = REGEX_KEYWORDS.includes(word);
      const canStart = REGEX_PRECEDERS.has(lastSignificant) || lastSignificant === '' || keywordBefore;
      if (!canStart) {
        // 除法
        lastSignificant = '/';
        i += 1;
        lastWordEnd = i;
        continue;
      }
      // 收集到未转义的下一个 /
      let j = i + 1;
      let inClass = false;
      let body = '';
      let ok = false;
      while (j < n) {
        const c = line[j];
        if (c === '\\') {
          body += c + (line[j + 1] ?? '');
          j += 2;
          continue;
        }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) {
          ok = true;
          break;
        } else if (c === '\n') {
          break;
        }
        body += c;
        j += 1;
      }
      if (ok) {
        out.push({ body, index: i });
        // 跳过 flags
        let k = j + 1;
        while (k < n && /[a-z]/.test(line[k])) k += 1;
        i = k;
        lastSignificant = '/';
        lastWordEnd = i;
        continue;
      }
      // 不闭合，当作除法处理
      lastSignificant = '/';
      i += 1;
      lastWordEnd = i;
      continue;
    }

    if (!/\s/.test(ch)) {
      lastSignificant = ch;
      lastWordEnd = i + 1;
    }
    i += 1;
  }

  return out;
}

function main() {
  const srcOnly = process.argv.includes('--src');
  const targets = [path.join(ROOT, 'src')];
  if (!srcOnly) targets.push(path.join(ROOT, 'dist'));

  const files = [];
  for (const target of targets) {
    if (!fs.existsSync(target)) continue;
    walk(target, files);
  }

  const problems = [];
  const runtimeOnly = new Map();

  for (const file of files) {
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }

    // 先粗筛：整份文件里没有这些记号就不用逐行跑状态机
    const quick = /\(\?<[=!A-Za-z_]|\\p\{[A-Za-z_]+\}/;
    if (!quick.test(text)) continue;

    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (!quick.test(line)) continue;
      if (line.includes('legacy-ok')) continue;

      const literals = findRegexLiterals(line);
      for (const literal of literals) {
        for (const rule of RULES) {
          if (!rule.re.test(literal.body)) continue;
          problems.push({
            file: path.relative(ROOT, file),
            line: i + 1,
            rule: rule.id,
            snippet: `/...${literal.body.slice(0, 60)}.../`.slice(0, 100),
          });
          break;
        }
      }

      // 剩下的（在字符串 / new RegExp 里）算运行时构造
      if (literals.length === 0) {
        const key = `${path.relative(ROOT, file)}:${i + 1}`;
        if (!runtimeOnly.has(key)) runtimeOnly.set(key, line.trim().slice(0, 90));
      }
    }
  }

  if (runtimeOnly.size > 0) {
    console.log(`[scan-legacy] 另有 ${runtimeOnly.size} 处属于运行时构造（new RegExp / 字符串），不阻塞启动`);
  }

  if (problems.length === 0) {
    console.log(`[scan-legacy] OK：${files.length} 个文件里没有老 WebView 会解析失败的正则字面量`);
    return 0;
  }

  console.error(`[scan-legacy] 发现 ${problems.length} 处会在老 WebView 解析阶段崩溃的正则字面量：`);
  for (const p of problems) {
    console.error(`  ${p.file}:${p.line}  [${p.rule}]`);
    console.error(`    ${p.snippet}`);
  }
  return 1;
}

process.exit(main());
