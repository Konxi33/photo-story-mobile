import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const BUILD = path.resolve('build');
for (const name of ['icon.svg', 'icon-source-small.svg', 'icon-foreground.svg', 'icon-background.svg']) {
  const svg = await fs.readFile(path.join(BUILD, name), 'utf8');
  for (const size of [48, 192, 512]) {
    const resized = svg.replace(/\swidth="\d+"/, ` width="${size}"`).replace(/\sheight="\d+"/, ` height="${size}"`);
    try {
      const buf = await sharp(Buffer.from(resized)).resize(size, size).png().toBuffer();
      console.log('ok  ', name, size, buf.length);
    } catch (error) {
      console.log('FAIL', name, size, error.message);
    }
  }
}
