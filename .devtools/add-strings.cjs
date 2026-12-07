const fs = require('fs');
const p = 'android/app/src/main/res/values/strings.xml';
let s = fs.readFileSync(p, 'utf8');
const add = `    <string name="sc_new_short">新建项目</string>
    <string name="sc_new_long">新建一个照片项目</string>
    <string name="sc_score_short">给照片评分</string>
    <string name="sc_score_long">打开评分页，给照片打分</string>
    <string name="sc_compat_short">兼容性自检</string>
    <string name="sc_compat_long">看看这台手机有没有兼容问题</string>
`;
if (!s.includes('sc_new_short')) {
  s = s.replace('</resources>', add + '</resources>');
}
fs.writeFileSync(p, s, 'utf8');
console.log('ok');
