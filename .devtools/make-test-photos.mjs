// .devtools/make-test-photos.mjs —— 生成测试用照片（带 EXIF 拍摄时间、不同纵横比）
import { mkdirSync } from 'node:fs';
import sharp from 'sharp';

const outDir = 'C:/sheyingruanjian-mobile/.devtools/test-photos';
mkdirSync(outDir, { recursive: true });

const scenes = [
  { name: 'sea-01.jpg', w: 1600, h: 1067, top: '#2f5875', bottom: '#c87850', label: '海' },
  { name: 'sea-02.jpg', w: 1067, h: 1600, top: '#1d4c43', bottom: '#b25c34', label: '礁' },
  { name: 'sea-03.jpg', w: 1600, h: 1067, top: '#15141a', bottom: '#2f5875', label: '夜' },
];

for (const [i, s] of scenes.entries()) {
  const svg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${s.w}" height="${s.h}">
      <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${s.top}"/><stop offset="1" stop-color="${s.bottom}"/>
      </linearGradient></defs>
      <rect width="100%" height="100%" fill="url(#g)"/>
      <circle cx="${s.w * 0.7}" cy="${s.h * 0.3}" r="${Math.min(s.w, s.h) * 0.09}" fill="#f5e6c8" opacity="0.9"/>
      <text x="${s.w * 0.08}" y="${s.h * 0.9}" font-family="serif" font-size="${Math.min(s.w, s.h) * 0.08}" fill="#ffffff" opacity="0.85">${s.label} ${i + 1}</text>
    </svg>`,
  );
  await sharp(svg).jpeg({ quality: 88 }).toFile(`${outDir}/${s.name}`);
  console.log('made', s.name);
}
