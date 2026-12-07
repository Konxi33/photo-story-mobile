// .devtools/fix-body-scoretype.cjs
const fs = require('node:fs');
const path = require('node:path');
const file = path.join(__dirname, '..', 'src/core/lib/export/body.ts');
let text = fs.readFileSync(file, 'utf8');
const from = "import type { ExportSettings, Photo, PhotoAnalysis, Technique } from '@/core/types/domain';";
const to = "import type { ExportSettings, Photo, PhotoAnalysis, PhotoScore, Technique } from '@/core/types/domain';";
if (!text.includes(from)) {
  console.log('MISS');
} else {
  text = text.replace(from, to);
  fs.writeFileSync(file, text, 'utf8');
  console.log('ok');
}
