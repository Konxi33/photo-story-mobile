const fs = require('fs');
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8');
  for (const [from, to] of pairs) {
    if (!s.includes(from)) throw new Error('missing in ' + file + ': ' + from.slice(0, 60));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s, 'utf8');
  console.log('patched ' + file);
}
edit('src/core/config/app.ts', [
  ["export const APP_VERSION = '0.1.1.0' as const;", "export const APP_VERSION = '0.1.2.0' as const;"],
]);
edit('package.json', [
  ['"version": "0.1.1.0"', '"version": "0.1.2.0"'],
  ['照片故事 手机版 0.1.1.0（版本号末尾加 m）', '照片故事 手机版 0.1.2.0（版本号末尾加 m）'],
]);
edit('android/app/build.gradle', [
  ['versionCode 2', 'versionCode 3'],
  ['versionName "0.1.1.0"', 'versionName "0.1.2.0"'],
]);
