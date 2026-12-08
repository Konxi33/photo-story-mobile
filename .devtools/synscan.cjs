const fs=require('fs');
const files=fs.readdirSync('dist/assets').filter(f=>f.endsWith('.js')&&!f.includes('legacy'));
const pats={
 'optional-chain ?.': /\?\.[a-zA-Z_$\[(]/,
 'nullish ??': /\?\?/,
 'logical-assign ||=': /\|\|=/,
 'logical-assign &&=': /&&=/,
 'nullish-assign ??=': /\?\?=/,
 'class-static-block': /static\s*\{/,
 'class-field': /\bclass\s+\w+[^{]*\{[^}]*\n\s*\w+\s*=/,
 'private-field #': /#[a-zA-Z_$]\w*\s*[=;(]/,
 'numeric-sep': /\d_\d/,
 'Array.at(': /\.at\(/,
 'Object.hasOwn': /Object\.hasOwn/,
 'replaceAll': /\.replaceAll\(/,
 'structuredClone': /structuredClone/,
 'top-level-await': /\bawait\b/,
 'import.meta': /import\.meta/,
 'dynamic-import': /import\(/,
};
for(const f of files){
  const s=fs.readFileSync('dist/assets/'+f,'utf8');
  const hits=[];
  for(const [k,r] of Object.entries(pats)){ const m=s.match(r); if(m) hits.push(k); }
  if(hits.length) console.log(f.padEnd(30), hits.join(', '));
}
