const fs = require('fs');
const p = 'src/mobile/components/export-dialog.tsx';
let s = fs.readFileSync(p, 'utf8');
s = s.replace("import { useAppSettings, loadSettings } from '@/mobile/support/app-settings';",
  "import { setKeepAwake } from '@/mobile/platform/screen';\nimport { useAppSettings, loadSettings } from '@/mobile/support/app-settings';");
fs.writeFileSync(p, s, 'utf8');
console.log('ok');
