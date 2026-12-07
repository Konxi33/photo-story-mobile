const fs = require('fs');
function patch(p, pairs) {
  let s = fs.readFileSync(p, 'utf8');
  for (const [a, b] of pairs) {
    if (!s.includes(a)) { console.log('MISS in ' + p + ': ' + a); continue; }
    s = s.split(a).join(b);
  }
  fs.writeFileSync(p, s, 'utf8');
}
patch('src/mobile/App.tsx', [
  ["import { CompatPage } from '@/mobile/pages/compat';",
   "import { CompatPage } from '@/mobile/pages/compat';\nimport { StoragePage } from '@/mobile/pages/storage';"],
  ['<Route path="/compat" element={<CompatPage />} />',
   '<Route path="/compat" element={<CompatPage />} />\n              <Route path="/storage" element={<StoragePage />} />'],
]);
patch('src/mobile/shell/navigation.ts', [
  ["  '/compat': '/settings',", "  '/compat': '/settings',\n  '/storage': '/settings',"],
]);
patch('src/mobile/shell/app-frame.tsx', [
  ["me: [ROUTES.settings, ROUTES.trash, ROUTES.changelog, ROUTES.compat],",
   "me: [ROUTES.settings, ROUTES.trash, ROUTES.changelog, ROUTES.compat, ROUTES.storage],"],
]);
console.log('done');
