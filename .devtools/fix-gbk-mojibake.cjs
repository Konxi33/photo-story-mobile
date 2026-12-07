// .devtools/fix-gbk-mojibake.cjs —— 还原「UTF-8 字节被当成 GBK 读」造成的乱码
//
// 现象：文件里出现「涓嬭浇娌℃垚鍔?」这种汉字串，且字符串的收尾引号被吞
//      （E3 80 82 的第三字节被 GBK 当成双字节字符的一部分消费掉）。
// 做法：把当前文本按 GBK 编码回字节，再按 UTF-8 解码。
// 校验：还原后必须满足 ①不含 U+FFFD ②不含「銆/鍔/鏄/涓」这类 GBK 残留高频字
//
// 用法：node .devtools/fix-gbk-mojibake.cjs <file> [--write]
const fs = require('node:fs');
const iconv = require('iconv-lite');

const file = process.argv[2];
const write = process.argv.includes('--write');
if (!file) {
  console.error('用法：node .devtools/fix-gbk-mojibake.cjs <file> [--write]');
  process.exit(2);
}

const before = fs.readFileSync(file, 'utf8');
const bytes = iconv.encode(before, 'gbk');
const after = iconv.decode(bytes, 'utf8');

const fffd = (text) => (text.match(/\uFFFD/g) || []).length;
const residue = (text) => (text.match(/[銆鍔鏄涓鐨勮繖浜嗗簲]/g) || []).length;

console.log('原文件字符数', before.length, '→ GBK 字节', bytes.length, '→ 还原字符数', after.length);
console.log('还原后 U+FFFD', fffd(after), '残留乱码字', residue(after));

if (fffd(after) > 0 || residue(after) > 0) {
  console.error('[fix-gbk] 还原不干净，放弃写入');
  process.exit(1);
}

if (!write) {
  console.log('[fix-gbk] 只检查不写入（加 --write 才落盘）');
  process.exit(0);
}

fs.writeFileSync(file, after, 'utf8');
console.log('[fix-gbk] 已写回', file);
