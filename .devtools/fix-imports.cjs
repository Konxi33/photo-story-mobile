// 一次性：workbench 去掉 scorePhoto 引入；ai/index.ts 补 BatchRunSummary 类型导出
const fs = require('node:fs');

const wb = 'C:/sheyingruanjian-mobile/src/mobile/pages/workbench.tsx';
let s = fs.readFileSync(wb, 'utf8');
s = s.replace("import { scorePhoto } from '@/core/lib/score/dispatch';\r\n", '');
s = s.replace("import { scorePhoto } from '@/core/lib/score/dispatch';\n", '');
fs.writeFileSync(wb, s);

const idx = 'C:/sheyingruanjian-mobile/src/core/lib/ai/index.ts';
let t = fs.readFileSync(idx, 'utf8');
if (!t.includes('BatchRunSummary')) {
  t = t.replace(
    "export { runBatchAnalysis, type BatchAnalyzeOptions } from './client-queue';",
    "export { runBatchAnalysis, type BatchAnalyzeOptions } from './client-queue';\r\nexport type { BatchRunSummary } from '@/core/types/domain';",
  );
}
fs.writeFileSync(idx, t);
console.log('done');
