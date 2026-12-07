const fs = require('fs');
const p = 'src/core/config/app.ts';
let s = fs.readFileSync(p, 'utf8');
s = s.replace("  SCHEMA_INVALID: true,\n  CONFIG_MISSING: false,",
  "  SCHEMA_INVALID: true,\n  NETWORK: true,\n  INTERRUPTED: true,\n  CONFIG_MISSING: false,");
s = s.replace("  EXPORT_FAILED: true,\n} as const satisfies Record<PhotoErrorCode, boolean>;",
  "  EXPORT_FAILED: true,\n  UNKNOWN: false,\n} as const satisfies Record<PhotoErrorCode, boolean>;");
s = s.replace("export const ROUTES = {\n  home: '/home',\n  project:",
  "export const ROUTES = {\n  home: '/home',\n  projects: '/projects',\n  project:");
s = s.replace("  compat: '/compat',\n  storage: '/storage',",
  "  compat: '/compat',\n  storage: '/storage',\n  settings: '/settings',");
fs.writeFileSync(p, s, 'utf8');
console.log('patched');
