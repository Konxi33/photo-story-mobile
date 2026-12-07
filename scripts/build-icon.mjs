// scripts/build-icon.mjs
// 从两张可编辑 SVG 生成 Android 全套图标资源（自适应图标前景/背景 + 传统方图 + 圆形 + 启动图）。
// 用法：node scripts/build-icon.mjs [--preview]
// 只用 sharp，无网络。输出到 android/app/src/main/res/mipmap-*/ 与 res/drawable*/。
import fs from 'node:fs/promises';
import path from 'node:path';

import sharp from 'sharp';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/(?=[A-Za-z]:)/, ''));
const BUILD = path.join(ROOT, 'build');
const RES = path.join(ROOT, 'android/app/src/main/res');

// 自适应图标：108dp 画布里，中心 72dp 是安全区（66.7%），四周会被系统遮罩裁掉。
// 所以前景 SVG 的内容都排在中心 66% 内，这里只需按各密度铺满整张画布。
const FOREGROUND_SIZES = {
  'mipmap-mdpi': 108,
  'mipmap-hdpi': 162,
  'mipmap-xhdpi': 216,
  'mipmap-xxhdpi': 324,
  'mipmap-xxxhdpi': 432,
};

// 传统图标（Android 7 及以下会用到），带圆角的方图
const LEGACY_SIZES = {
  'mipmap-mdpi': 48,
  'mipmap-hdpi': 72,
  'mipmap-xhdpi': 96,
  'mipmap-xxhdpi': 144,
  'mipmap-xxxhdpi': 192,
};

const ROUND_SIZES = LEGACY_SIZES;

async function readSvg(name) {
  const file = path.join(BUILD, name);
  return fs.readFile(file).then((buffer) => buffer.toString('utf8'));
}

/**
 * SVG 里如果写了 width/height，sharp 会按那个尺寸渲染；这里强制铺满目标像素。
 * 注意：不能顺手把 viewBox 也改成 1024 —— 小尺寸专用图是 64 单位的坐标系，
 * 改了 viewBox 等于把图形缩到画布的 1/16，sharp 直接报 bad dimensions。
 */
function withSize(svg, size) {
  return svg
    .replace(/\swidth="\d+"/, ` width="${size}"`)
    .replace(/\sheight="\d+"/, ` height="${size}"`);
}

async function writePng(dir, name, svg, size) {
  await fs.mkdir(dir, { recursive: true });
  const buffer = await sharp(Buffer.from(withSize(svg, size))).resize(size, size).png().toBuffer();
  await fs.writeFile(path.join(dir, name), buffer);
  return buffer.length;
}

/**
 * 把前景铺满画布（前景 SVG 自身内容只占中心 63%，所以整张铺满后
 * 相册本体正好占图标约 63%，与自适应图标被系统裁到 66% 安全区后的观感一致）。
 * 旧系统没有自适应图标，方图/圆图都得自己把前景和背景合起来。
 */
async function compositeSquare(backgroundSvg, foregroundSvg, size) {
  const bg = await sharp(Buffer.from(withSize(backgroundSvg, size))).resize(size, size).png().toBuffer();
  const fg = await sharp(Buffer.from(withSize(foregroundSvg, size))).resize(size, size).png().toBuffer();
  return sharp(bg).composite([{ input: fg, left: 0, top: 0 }]).png().toBuffer();
}

/** 圆形图标：整张方图渲染好后用圆形遮罩裁一次（方图自身已含底色与圆角） */
async function compositeRound(svg, size) {
  const square = await sharp(Buffer.from(withSize(svg, size))).resize(size, size).png().toBuffer();
  const mask = Buffer.from(
    `<svg width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="#fff"/></svg>`,
  );
  return sharp(square).composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer();
}

/** 方形整图（传统图标、网页图标）：直接渲染同一个 SVG */
async function renderSquare(svg, size) {
  return sharp(Buffer.from(withSize(svg, size))).resize(size, size).png().toBuffer();
}

async function main() {
  const preview = process.argv.includes('--preview');
  const foreground = await readSvg('icon-foreground.svg');
  const background = await readSvg('icon-background.svg');
  const full = await readSvg('icon.svg');
  // 小尺寸专用图：<= 96px 时用单张照片版，两张叠放在这个尺寸会糊成灰团
  const small = await readSvg('icon-source-small.svg');

  /** 传统方图按尺寸选图：小的用单张照版，大的用两张叠放版 */
  const squareSvgFor = (size) => (size <= 96 ? small : full);

  // 1. 自适应图标前景（直接放 108dp 画布）
  for (const [density, size] of Object.entries(FOREGROUND_SIZES)) {
    await writePng(path.join(RES, density), 'ic_launcher_foreground.png', foreground, size);
  }

  // 2. 自适应图标背景（纯色渐变铺满）
  for (const [density, size] of Object.entries(FOREGROUND_SIZES)) {
    await writePng(path.join(RES, density), 'ic_launcher_background.png', background, size);
  }

  // 3. 传统方图 / 圆形图标（整张图含自己的圆角底，不叠前景，避免小尺寸糊掉）
  for (const [density, size] of Object.entries(LEGACY_SIZES)) {
    const dir = path.join(RES, density);
    await fs.mkdir(dir, { recursive: true });
    const svg = squareSvgFor(size);
    const square = await sharp(Buffer.from(withSize(svg, size))).resize(size, size).png().toBuffer();
    await fs.writeFile(path.join(dir, 'ic_launcher.png'), square);
    await fs.writeFile(path.join(dir, 'ic_launcher_round.png'), await compositeRound(svg, size));
  }

  // 4. 自适应图标 XML（Android 8+）
  const anydpi = path.join(RES, 'mipmap-anydpi-v26');
  await fs.mkdir(anydpi, { recursive: true });
  const adaptiveXml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@mipmap/ic_launcher_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
</adaptive-icon>
`;
  await fs.writeFile(path.join(anydpi, 'ic_launcher.xml'), adaptiveXml);
  await fs.writeFile(path.join(anydpi, 'ic_launcher_round.xml'), adaptiveXml);

  // 5. 启动画面：深墨绿底 + 居中的相册（Android 12+ 用 splash API，低版本用 drawable）
  const splashDir = path.join(RES, 'drawable');
  await fs.mkdir(splashDir, { recursive: true });
  const splashFg = await sharp(Buffer.from(withSize(foreground, 512))).resize(512, 512).png().toBuffer();
  await fs.writeFile(path.join(splashDir, 'splash_logo.png'), splashFg);

  // 6. 网页图标（PWA / 调试用）
  const publicDir = path.join(ROOT, 'public');
  await fs.mkdir(publicDir, { recursive: true });
  await fs.writeFile(path.join(publicDir, 'app-icon.png'), await renderSquare(full, 512));
  await fs.writeFile(path.join(publicDir, 'favicon.png'), await renderSquare(small, 64));
  await fs.writeFile(path.join(publicDir, 'icon.svg'), full);

  // 7. 预览图：上排方图、下排圆图，尺寸从小到大（含 48px 这种小尺寸看糊不糊）
  const previews = await Promise.all(
    [48, 72, 96, 144, 192].map(async (size) => ({
      size,
      square: await renderSquare(squareSvgFor(size), size),
      round: await compositeRound(squareSvgFor(size), size),
    })),
  );
  const gap = 24;
  const cellWidth = 192;
  const width = previews.length * (cellWidth + gap) + gap;
  const height = cellWidth * 2 + gap * 3;
  const layers = [];
  let left = gap;
  for (const item of previews) {
    layers.push({ input: await sharp(item.square).resize(cellWidth, cellWidth, { kernel: 'nearest' }).png().toBuffer(), left, top: gap });
    layers.push({ input: await sharp(item.round).resize(cellWidth, cellWidth, { kernel: 'nearest' }).png().toBuffer(), left, top: cellWidth + gap * 2 });
    left += cellWidth + gap;
  }
  await sharp({ create: { width, height, channels: 4, background: '#ececec' } })
    .composite(layers)
    .png()
    .toFile(path.join(BUILD, 'icon-preview.png'));

  console.log(preview ? '图标已生成，预览见 build/icon-preview.png' : '图标已生成（自适应 + 方图 + 圆图 + 启动图 + 网页图标）');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
