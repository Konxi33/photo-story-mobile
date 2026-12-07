// .devtools/patch-score-defensive2.cjs
// 第二遍：body.ts（Word）、pdf.ts（PDF 版式）、pdf-grid.ts（积木页）也走 readScore。
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
let changed = 0;

function edit(rel, pairs) {
  const file = path.join(root, rel);
  let text = fs.readFileSync(file, 'utf8');
  for (const [from, to] of pairs) {
    if (!text.includes(from)) {
      console.log('MISS ' + rel + ' :: ' + from.slice(0, 70).replace(/\n/g, '\\n'));
      continue;
    }
    text = text.split(from).join(to);
    changed += 1;
  }
  fs.writeFileSync(file, text, 'utf8');
}

// ---- body.ts（Word 评分卡）----
edit('src/core/lib/export/body.ts', [
  [
    `    case 'score': {
      if (!analysis?.score) return [];
      return [scoreTable(analysis.score)];
    }`,
    `    case 'score': {
      const score = readScore(analysis?.score);
      if (!score) return [];
      return [scoreTable(score)];
    }`,
  ],
  [
    `/** 评分卡：左边总分，右边六项 */
function scoreTable(score: NonNullable<PhotoAnalysis['score']>): Table {`,
    `/** 评分卡：左边总分，右边六项（score 已由 readScore 归一，六项都保证是数字） */
function scoreTable(score: PhotoScore): Table {`,
  ],
]);

// ---- pdf.ts（PDF 单页版式）----
edit('src/core/lib/export/pdf.ts', [
  [
    `    const score = blocks.includes('score') && a?.score
      ? {
          overall: a.score.overall,
          parts: [
            ['构图', a.score.breakdown.composition],
            ['光线', a.score.breakdown.lighting],
            ['调色', a.score.breakdown.color],
            ['主体', a.score.breakdown.subject],
            ['时机', a.score.breakdown.timing],
            ['技术', a.score.breakdown.technique],
          ] as [string, number][],
        }
      : undefined;`,
    `    const readOut = blocks.includes('score') ? readScore(a?.score) : null;
    const score =
      readOut && hasBreakdown(readOut)
        ? {
            overall: readOut.overall,
            parts: [
              ['构图', readOut.breakdown.composition],
              ['光线', readOut.breakdown.lighting],
              ['调色', readOut.breakdown.color],
              ['主体', readOut.breakdown.subject],
              ['时机', readOut.breakdown.timing],
              ['技术', readOut.breakdown.technique],
            ] as [string, number][],
          }
        : undefined;`,
  ],
]);

// ---- pdf-grid.ts（积木页评分卡）----
edit('src/core/lib/export/pdf-grid.ts', [
  [
    `function scoreHtml(score: NonNullable<PhotoAnalysis['score']>, widthCm: number, pt: number, maxHeightMm: number): string {
  const b = score.breakdown;`,
    `function scoreHtml(raw: NonNullable<PhotoAnalysis['score']>, widthCm: number, pt: number, maxHeightMm: number): string {
  const read = readScore(raw);
  if (!read || !hasBreakdown(read)) return '';
  const b = read.breakdown;`,
  ],
]);

console.log('changed ' + changed);
