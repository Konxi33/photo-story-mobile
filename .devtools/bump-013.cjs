// 把版本从 0.1.2.0 提到 0.1.3.0（0.1.3.0.m 发布用）
const fs = require('fs');

function patch(file, pairs) {
  let s = fs.readFileSync(file, 'utf8');
  for (const [from, to] of pairs) {
    if (!s.includes(from)) throw new Error('missing in ' + file + ': ' + from.slice(0, 70));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s, 'utf8');
  console.log('patched ' + file);
}

patch('src/core/config/app.ts', [
  ["export const APP_VERSION = '0.1.2.0' as const;", "export const APP_VERSION = '0.1.3.0' as const;"],
]);
patch('package.json', [
  ['"version": "0.1.2.0"', '"version": "0.1.3.0"'],
  ['照片故事 手机版 0.1.2.0（版本号末尾加 m）', '照片故事 手机版 0.1.3.0（版本号末尾加 m）'],
]);
patch('android/app/build.gradle', [
  ['versionCode 3', 'versionCode 4'],
  ['versionName "0.1.2.0"', 'versionName "0.1.3.0"'],
]);
patch('build-stamp.json', [['20261207c', '20261208a']]);
console.log('done');
