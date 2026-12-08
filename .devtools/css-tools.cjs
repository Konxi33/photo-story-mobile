const fs = require('node:fs');
const path = require('node:path');
const dir = path.join(__dirname, '..', 'dist', 'assets');
const name = fs.readdirSync(dir).find((n) => n.endsWith('.css'));
const t = fs.readFileSync(path.join(dir, name), 'utf8');

function one(re, label) {
  console.log('\n=== ' + label + ' ===');
  const hits = t.match(re) || [];
  console.log('count', hits.length);
  for (const h of hits.slice(0, 2)) console.log(h.replace(/\s+/g, ' ').slice(0, 400));
}

one(/\.border\{[^}]*\}/g, '.border');
one(/\.border-t\{[^}]*\}/g, '.border-t');
one(/\.divide-y[^{]*\{[^}]*\}/g, '.divide-y');
one(/\.bg-gradient[^{]*\{[^}]*\}/g, '.bg-gradient');
one(/\.from-[a-z]+[^{]*\{[^}]*\}/g, '.from-*');
one(/\.rotate-1[^{]*\{[^}]*\}/g, '.rotate-1');
one(/\.blur-[a-z0-9]+[^{]*\{[^}]*\}/g, '.blur-*');
one(/\.opacity-[0-9]+[^{]*\{[^}]*\}/g, '.opacity-*');
