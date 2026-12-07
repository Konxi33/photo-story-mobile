// .devtools/show-imports.cjs <file> [...]
const fs = require('node:fs');
for (const file of process.argv.slice(2)) {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  console.log('=== ' + file);
  for (let i = 0; i < lines.length && i < 60; i += 1) {
    if (/^import |^} from |^export function|^function /.test(lines[i])) {
      console.log(i + 1 + ': ' + lines[i]);
    }
  }
}
