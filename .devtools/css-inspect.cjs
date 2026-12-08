const fs = require('node:fs');
const path = require('node:path');
const dir = path.join(__dirname, '..', 'dist', 'assets');
const name = fs.readdirSync(dir).find((n) => n.endsWith('.css'));
const t = fs.readFileSync(path.join(dir, name), 'utf8');

console.log('=== @property examples ===');
const props = t.match(/@property[^{]*\{[^}]*\}/g) || [];
console.log('count', props.length);
for (const p of props.slice(0, 6)) console.log(p.replace(/\s+/g, ' ').slice(0, 240));

console.log('\n=== names of @property ===');
console.log(props.map((p) => (p.match(/@property\s+(\S+)/) || [])[1]).join(', '));

console.log('\n=== color-mix examples ===');
const cm = t.match(/[^{};]*color-mix\([^;]*;/g) || [];
console.log('count', cm.length);
for (const c of cm) console.log(c.replace(/\s+/g, ' ').slice(0, 200));
