// scripts/flatten-css.mjs
//
// 为什么需要这一步：Tailwind 4 把全部样式包在 `@layer theme / base / utilities` 里，
// 而 `@layer` 要到 Chrome 99（2022）才支持。安卓 9 那批机器如果没有更新过
// 系统 WebView，内核还在 Chrome 6x–8x —— 整份样式表会被直接丢弃，
// 页面看着就是「打开了但一片空白」。这里把 @layer 折平（保持原有顺序），
// 老内核也能正常吃到样式。执行在 vite build 之后，只改 dist 里的 CSS。
//
// 用法：node scripts/flatten-css.mjs（默认处理 dist/assets/*.css）

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = process.argv[2] || 'dist/assets';

/** 把 `@layer name { ... }` 换成 `{ ... }` 的内容（递归处理嵌套），空声明 `@layer x;` 直接删掉 */
function flattenLayers(css) {
  let out = '';
  let i = 0;
  const n = css.length;

  while (i < n) {
    const at = css.indexOf('@layer', i);
    if (at === -1) {
      out += css.slice(i);
      break;
    }
    out += css.slice(i, at);
    let j = at + '@layer'.length;
    // 读层名（可能是 a.b.c）
    while (j < n && /[\w.\-, ]/.test(css[j])) j += 1;
    if (css[j] === ';') {
      // 只是声明层顺序，没有块体
      i = j + 1;
      continue;
    }
    if (css[j] !== '{') {
      out += css.slice(at, j);
      i = j;
      continue;
    }
    // 找到匹配的右括号
    let depth = 0;
    let k = j;
    for (; k < n; k += 1) {
      if (css[k] === '{') depth += 1;
      else if (css[k] === '}') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    const body = css.slice(j + 1, k);
    out += flattenLayers(body);
    i = k + 1;
  }
  return out;
}

/** 读取从 `from`（指向 `(` 之后第一个字符）开始的括号内容，返回 [内容, 右括号下标] */
function readParen(css, from) {
  let depth = 1;
  for (let i = from; i < css.length; i += 1) {
    const ch = css[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return [css.slice(from, i), i];
    }
  }
  return [null, css.length];
}

/** 内容里有没有「顶层」逗号（不在括号内的逗号会把选择器拆成两支，不能简单展开） */
function hasTopLevelComma(text) {
  let depth = 0;
  for (const ch of text) {
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    else if (ch === ',' && depth === 0) return true;
  }
  return false;
}

// `:where()` / `:is()` 都要 Chrome 88（2021）。老内核不认这两个伪类时会把整条规则丢掉，
// 而 Tailwind 4 把 `space-y-*` 生成成 `:where(.space-y-2>:not(:last-child)){margin-block-start:…}`
// —— 一丢，列表的竖向间距就整个消失。这里只在「内容没有顶层逗号」时展开成裸选择器
// （有逗号的展开会改变选择器语义，宁可不展开）。
function flattenWhere(css) {
  let out = '';
  let i = 0;
  while (i < css.length) {
    const at = css.indexOf(':', i);
    if (at === -1) {
      out += css.slice(i);
      break;
    }
    out += css.slice(i, at);
    const isWhere = css.startsWith(':where(', at);
    const isIs = css.startsWith(':is(', at);
    if (!isWhere && !isIs) {
      // 不是要处理的伪类，原样吐掉这个冒号，继续
      out += css[at];
      i = at + 1;
      continue;
    }
    const name = isWhere ? ':where(' : ':is(';
    const [inner, closeAt] = readParen(css, at + name.length);
    if (inner === null || hasTopLevelComma(inner)) {
      out += css.slice(at, closeAt + 1);
      i = closeAt + 1;
      continue;
    }
    out += flattenWhere(inner);
    i = closeAt + 1;
  }
  return out;
}

// 逻辑属性（inset/margin/padding 的 inline / block 写法）要到 Chrome 87（2020）。
// Tailwind 4 的 px-4 / py-3 / mx-auto 全部生成成 padding-inline / padding-block / margin-inline，
// 老内核不认就直接没有内边距 —— 卡片贴边、按钮文字顶格，界面看着像没写完。
// 中文界面永远是横向 LTR，直接把逻辑属性换成物理属性，语义完全一致。
const LOGICAL_MAP = {
  'inset-inline-start': ['left'],
  'inset-inline-end': ['right'],
  'inset-block-start': ['top'],
  'inset-block-end': ['bottom'],
  'margin-inline-start': ['margin-left'],
  'margin-inline-end': ['margin-right'],
  'margin-block-start': ['margin-top'],
  'margin-block-end': ['margin-bottom'],
  'padding-inline-start': ['padding-left'],
  'padding-inline-end': ['padding-right'],
  'padding-block-start': ['padding-top'],
  'padding-block-end': ['padding-bottom'],
  'border-inline-start': ['border-left'],
  'border-inline-end': ['border-right'],
  'border-block-start': ['border-top'],
  'border-block-end': ['border-bottom'],
};

const LOGICAL_SHORT = {
  'inset-inline': ['left', 'right'],
  'inset-block': ['top', 'bottom'],
  'margin-inline': ['margin-left', 'margin-right'],
  'margin-block': ['margin-top', 'margin-bottom'],
  'padding-inline': ['padding-left', 'padding-right'],
  'padding-block': ['padding-top', 'padding-bottom'],
};

/** 按顶层逗号拆值（calc(...) 里的逗号/空格不能拆） */
function splitValues(text) {
  const values = [];
  let depth = 0;
  let current = '';
  for (const ch of text) {
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    if (/\s/.test(ch) && depth === 0) {
      if (current) values.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  if (current) values.push(current);
  return values;
}

function flattenLogical(css) {
  return css.replace(
    /(^|[;{}\s])((?:inset|margin|padding|border)-(?:inline|block)(?:-(?:start|end))?)\s*:\s*([^;{}]+)/g,
    (whole, lead, prop, rawValue) => {
      const value = rawValue.trim();
      const long = LOGICAL_MAP[prop];
      if (long) return `${lead}${long[0]}:${value}`;
      const pair = LOGICAL_SHORT[prop];
      if (!pair) return whole;
      const values = splitValues(value);
      if (values.length === 1) return `${lead}${pair[0]}:${values[0]};${pair[1]}:${values[0]}`;
      if (values.length === 2) return `${lead}${pair[0]}:${values[0]};${pair[1]}:${values[1]}`;
      return whole;
    },
  );
}

/**
 * `@property` 的兜底块（Tailwind 4 生成）：
 *
 *   @supports (((-webkit-hyphens:none)) and (not (margin-trim:block))) or (...)
 *   { *,:before,:after,::backdrop{--tw-border-style:solid;--tw-shadow:0 0 #0000;…} }
 *
 * 这块本来是给「不支持 @property 的浏览器」的兜底，但它的探测条件用的是
 * `-webkit-hyphens` / `margin-trim` / `rgb(from …)` —— 安卓 8 那批 Chrome 5x–6x
 * 三个都不支持，于是**兜底自己也被跳过**。实测 Chromium 61 上
 * `--tw-border-style` 是空值，`.border{border-style:var(--tw-border-style)}` 于是算出
 * `none`，`border-width` 跟着变 0 —— `secondary` 按钮的描边整条消失。
 *
 * 这些声明本身只是普通自定义属性（Chrome 49 就支持），老内核完全吃得下，
 * 所以直接把 `@supports` 外壳脱掉，让兜底无条件生效。
 */
function unwrapTwFallback(css) {
  let out = '';
  let i = 0;
  while (i < css.length) {
    const at = css.indexOf('@supports', i);
    if (at === -1) {
      out += css.slice(i);
      break;
    }
    out += css.slice(i, at);
    let j = css.indexOf('{', at);
    if (j === -1) {
      out += css.slice(at);
      break;
    }
    let depth = 0;
    let k = j;
    for (; k < css.length; k += 1) {
      if (css[k] === '{') depth += 1;
      else if (css[k] === '}') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    const body = css.slice(j + 1, k);
    // 只有「整块都在给 --tw-* 变量设初值」的兜底块才脱壳；
    // 真正的特性探测（color-mix 等）必须保留，否则新内核会被旧值覆盖。
    if (body.includes('--tw-') && !body.includes('color-mix(')) {
      out += unwrapTwFallback(body);
    } else {
      out += css.slice(at, k + 1);
    }
    i = k + 1;
  }
  return out;
}

/**
 * dvh / svh / lvh（动态视口单位）要 Chrome 108（2022-12）。
 * Tailwind 4 的 min-h-dvh 生成 `min-height:100dvh`；老内核不认这个单位，
 * 整条声明被丢弃 —— 容器就没有最小高度，页面可能塌成一条线。
 * 这里补一条 100vh 兜底（新内核仍走后面的 dvh，两条并存时后者生效）。
 */
function flattenViewportUnits(css) {
  return css.replace(
    /min-height:\s*100(dvh|svh|lvh)(;|})/g,
    (_whole, unit, tail) => `min-height:100vh;min-height:100${unit}${tail}`,
  );
}

let files = 0;
for (const name of readdirSync(DIR)) {
  if (!name.endsWith('.css')) continue;
  const path = join(DIR, name);
  const before = readFileSync(path, 'utf8');
  if (!before.includes('@layer') && !before.includes(':where(') && !before.includes(':is(') && !/(?:inset|margin|padding)-(?:inline|block)/.test(before)) continue;
  const after = flattenViewportUnits(unwrapTwFallback(flattenLogical(flattenWhere(flattenLayers(before)))));
  writeFileSync(path, after, 'utf8');
  files += 1;
  const leftovers = [];
  if (after.includes('@layer')) leftovers.push('@layer');
  if (after.includes(':where(')) leftovers.push(':where(');
  if (after.includes(':is(')) leftovers.push(':is(');
  const logicalLeft = (after.match(/(?:inset|margin|padding)-(?:inline|block)[:\s]/g) || []).length;
  if (logicalLeft > 0) leftovers.push(`逻辑属性 x${logicalLeft}`);
  console.log(
    `[flatten-css] ${name}: ${before.length} → ${after.length} 字节` +
      (leftovers.length > 0 ? `（仍有 ${leftovers.join(' ')}，需检查）` : ''),
  );
}
console.log(`[flatten-css] 处理 ${files} 个文件`);
