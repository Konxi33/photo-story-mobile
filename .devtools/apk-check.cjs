// .devtools/apk-check.cjs — 核对 APK 里的 Web 资源是不是最新构建
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const apk = process.argv[2] || '照片故事-手机版-0.1.0.apk';
const buf = fs.readFileSync(apk);

// 直接扫中央目录里的文件名（APK 是 zip，文件名以明文存在）
const names = [];
const seen = new Set();
for (let i = 0; i < buf.length - 4; i += 1) {
  if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 0x01 && buf[i + 3] === 0x02) {
    const nameLen = buf.readUInt16LE(i + 28);
    const extraLen = buf.readUInt16LE(i + 30);
    const commentLen = buf.readUInt16LE(i + 32);
    const name = buf.toString('utf8', i + 46, i + 46 + nameLen);
    if (!seen.has(name)) {
      seen.add(name);
      names.push(name);
    }
    i += 45 + nameLen + extraLen + commentLen;
  }
}

const distDir = path.join(process.cwd(), 'dist', 'assets');
const localBundles = fs
  .readdirSync(distDir)
  .filter((f) => /^index-.*\.js$/.test(f))
  .map((f) => ({ name: f, size: fs.statSync(path.join(distDir, f)).size }));

const apkBundles = names.filter((n) => n.startsWith('assets/public/assets/index-'));
const missing = localBundles.filter((b) => !apkBundles.some((n) => n.endsWith(b.name)));

console.log('本地 dist:', localBundles);
console.log('APK 内  :', apkBundles);
console.log('一致    :', missing.length === 0);
if (missing.length > 0) console.log('缺      :', missing.map((b) => b.name));
console.log('APK 内 index.html:', names.includes('assets/public/index.html'));
console.log('APK 内 图标数:', names.filter((n) => /ic_launcher/.test(n)).length);
console.log('APK 内 测试图泄漏:', names.filter((n) => n.startsWith('assets/public/test-photos/')).length);
