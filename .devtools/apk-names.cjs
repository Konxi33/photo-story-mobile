// .devtools/apk-names.cjs — 列出 APK 里匹配关键字的条目
const fs = require('node:fs');

const apk = process.argv[2] || '照片故事-手机版-0.1.0.apk';
const pattern = new RegExp(process.argv[3] || 'ic_launcher', 'i');
const buf = fs.readFileSync(apk);
const seen = new Set();
for (let i = 0; i < buf.length - 4; i += 1) {
  if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 0x01 && buf[i + 3] === 0x02) {
    const nameLen = buf.readUInt16LE(i + 28);
    const extraLen = buf.readUInt16LE(i + 30);
    const commentLen = buf.readUInt16LE(i + 32);
    const name = buf.toString('utf8', i + 46, i + 46 + nameLen);
    seen.add(name);
    i += 45 + nameLen + extraLen + commentLen;
  }
}
const hits = [...seen].filter((n) => pattern.test(n));
console.log(hits.join('\n'));
console.log('--- 共', hits.length, '条');
