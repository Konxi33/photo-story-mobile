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

let files = 0;
for (const name of readdirSync(DIR)) {
  if (!name.endsWith('.css')) continue;
  const path = join(DIR, name);
  const before = readFileSync(path, 'utf8');
  if (!before.includes('@layer')) continue;
  const after = flattenLayers(before);
  writeFileSync(path, after, 'utf8');
  files += 1;
  console.log(
    `[flatten-css] ${name}: ${before.length} → ${after.length} 字节` +
      (after.includes('@layer') ? '（仍有 @layer，需检查）' : ''),
  );
}
console.log(`[flatten-css] 处理 ${files} 个文件`);
