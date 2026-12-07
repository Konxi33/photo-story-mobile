const fs = require('fs');
const p = 'src/mobile/pages/compat.tsx';
let s = fs.readFileSync(p, 'utf8');
const anchor = "import { APP_VERSION_LABEL } from '@/core/config/app';";
if (!s.includes(anchor)) throw new Error('no anchor');
s = s.replace(anchor,
"import { APP_VERSION_LABEL } from '@/core/config/app';\nimport { clearLastError, readLastError, type ErrorRecord } from '@/mobile/shell/error-boundary';");
fs.writeFileSync(p, s, 'utf8');
console.log('ok');
