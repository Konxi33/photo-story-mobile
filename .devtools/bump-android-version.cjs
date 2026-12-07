const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const file = path.join(ROOT, 'android', 'app', 'build.gradle');
let text = fs.readFileSync(file, 'utf8');

const before = {
  code: (text.match(/versionCode (\d+)/) || [])[1],
  name: (text.match(/versionName "([^"]+)"/) || [])[1],
};

text = text.replace(/versionCode \d+/, 'versionCode 2');
text = text.replace(/versionName "[^"]+"/, 'versionName "0.1.1.0"');
fs.writeFileSync(file, text, 'utf8');

const after = {
  code: (text.match(/versionCode (\d+)/) || [])[1],
  name: (text.match(/versionName "([^"]+)"/) || [])[1],
};
console.log(JSON.stringify({ before, after }, null, 2));
