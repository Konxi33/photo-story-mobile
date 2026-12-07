import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const BUILD = path.resolve('build');

function withSize(svg, size) {
  return svg
    .replace(/\swidth="\d+"/, ` width="${size}"`)
    .replace(/\sheight="\d+"/, ` height="${size}"`);
}

async function compositeRound(svg, size) {
  const square = await sharp(Buffer.from(withSize(svg, size))).resize(size, size).png().toBuffer();
  const mask = Buffer.from(
    `<svg width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="#fff"/></svg>`,
  );
  return sharp(square).composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer();
}

const small = await fs.readFile(path.join(BUILD, 'icon-source-small.svg'), 'utf8');
try {
  const buf = await compositeRound(small, 48);
  console.log('ok round 48', buf.length);
} catch (error) {
  console.log('FAIL round 48', error.message);
}
