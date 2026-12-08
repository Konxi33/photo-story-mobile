const fs = require('fs');
fs.writeFileSync('build-stamp.json', JSON.stringify({ stamp: '20261207c' }) + '\n', 'utf8');
console.log(fs.readFileSync('build-stamp.json', 'utf8').trim());
