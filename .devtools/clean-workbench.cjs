// 一次性清理：删掉 workbench 里已不再使用的 stopRef / busyRef 与 PhotoJobProgress
const fs = require('node:fs');
const path = 'C:/sheyingruanjian-mobile/src/mobile/pages/workbench.tsx';
let s = fs.readFileSync(path, 'utf8');
const before = s.length;

s = s.replace("  const stopRef = useRef(false);\r\n", '');
s = s.replace("  const stopRef = useRef(false);\n", '');
s = s.replace("  const busyRef = useRef<'batch' | 'regen' | 'score' | null>(null);\r\n", '');
s = s.replace("  const busyRef = useRef<'batch' | 'regen' | 'score' | null>(null);\n", '');
s = s.replace(
  "interface PhotoJobProgress {\r\n  kind: 'batch' | 'regen' | null;\r\n  done: number;\r\n  total: number;\r\n}\r\n\r\n",
  '',
);
s = s.replace(
  "interface PhotoJobProgress {\n  kind: 'batch' | 'regen' | null;\n  done: number;\n  total: number;\n}\n\n",
  '',
);

fs.writeFileSync(path, s);
console.log('bytes', before, '->', s.length);
console.log('stopRef left', (s.match(/stopRef/g) || []).length);
console.log('busyRef left', (s.match(/busyRef/g) || []).length);
console.log('PhotoJobProgress left', (s.match(/PhotoJobProgress/g) || []).length);
