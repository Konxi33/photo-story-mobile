// .devtools/patch-score-defensive.cjs
// 把导出里所有「直接读 score.overall / score.breakdown」的地方改成走 readScore()，
// 形状不对就当作没有分数（不显示这一块），而不是在导出那一刻抛 toFixed 崩溃。
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
let changed = 0;

function edit(rel, pairs) {
  const file = path.join(root, rel);
  let text = fs.readFileSync(file, 'utf8');
  for (const [from, to] of pairs) {
    if (!text.includes(from)) {
      console.log('MISS ' + rel + ' :: ' + from.slice(0, 60).replace(/\n/g, '\\n'));
      continue;
    }
    text = text.split(from).join(to);
    changed += 1;
  }
  fs.writeFileSync(file, text, 'utf8');
}

// ---- pptx.ts：两处 scoreLine ----
edit('src/core/lib/export/pptx.ts', [
  [
    `import { AssetRepository } from '@/core/lib/db';`,
    `import { AssetRepository } from '@/core/lib/db';
import { hasBreakdown, readScore } from './score-read';`,
  ],
  [
    `  const scoreLine = a?.score
    ? '总分 ' +
      a.score.overall.toFixed(1) +
      '　构图 ' +
      a.score.breakdown.composition.toFixed(0) +
      '　光线 ' +
      a.score.breakdown.lighting.toFixed(0) +
      '　调色 ' +
      a.score.breakdown.color.toFixed(0)
    : '';`,
    `  const score = readScore(a?.score);
  const scoreLine = score
    ? '总分 ' +
      score.overall.toFixed(1) +
      (hasBreakdown(score)
        ? '　构图 ' +
          score.breakdown.composition.toFixed(0) +
          '　光线 ' +
          score.breakdown.lighting.toFixed(0) +
          '　调色 ' +
          score.breakdown.color.toFixed(0)
        : '')
    : '';`,
  ],
  [
    `    const scoreLine = a?.score
      ? '总分 ' +
        a.score.overall.toFixed(1) +
        '　构图 ' +
        a.score.breakdown.composition.toFixed(0) +
        '　光线 ' +
        a.score.breakdown.lighting.toFixed(0) +
        '　调色 ' +
        a.score.breakdown.color.toFixed(0)
      : '';`,
    `    const score = readScore(a?.score);
    const scoreLine = score
      ? '总分 ' +
        score.overall.toFixed(1) +
        (hasBreakdown(score)
          ? '　构图 ' +
            score.breakdown.composition.toFixed(0) +
            '　光线 ' +
            score.breakdown.lighting.toFixed(0) +
            '　调色 ' +
            score.breakdown.color.toFixed(0)
          : '')
      : '';`,
  ],
]);

console.log('changed ' + changed);
