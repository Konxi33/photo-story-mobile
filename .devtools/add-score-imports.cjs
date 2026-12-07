// .devtools/add-score-imports.cjs
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');

const jobs = [
  ['src/core/lib/export/body.ts', "import { readScore } from './score-read';"],
  ['src/core/lib/export/pdf.ts', "import { hasBreakdown, readScore } from './score-read';"],
  ['src/core/lib/export/pdf-grid.ts', "import { hasBreakdown, readScore } from './score-read';"],
];

const anchor = "import { tidyParam } from './params';";

for (const [rel, line] of jobs) {
  const file = path.join(root, rel);
  let text = fs.readFileSync(file, 'utf8');
  if (text.includes(line)) {
    console.log('skip ' + rel);
    continue;
  }
  if (!text.includes(anchor)) {
    console.log('MISS ' + rel);
    continue;
  }
  text = text.replace(anchor, anchor + '\n' + line);
  fs.writeFileSync(file, text, 'utf8');
  console.log('ok ' + rel);
}
