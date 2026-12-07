const fs = require('fs');
const p = 'src/core/config/app.ts';
let s = fs.readFileSync(p, 'utf8');
const before = s;
s = s.replace("  compat: '/compat',", "  compat: '/compat',\n  storage: '/storage',");
fs.writeFileSync(p, s, 'utf8');
console.log(before === s ? 'NO CHANGE' : 'ok');
