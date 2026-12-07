// src/lib/image/decode.ts
'use client';

import { MAX_IMAGE_PIXELS } from '@/core/config/app';
import type { PhotoErrorCode } from '@/core/types/domain';

import { readExifFromBlob } from './exif';

export class ImageError extends Error {
  readonly code: PhotoErrorCode;

  constructor(code: PhotoErrorCode, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'ImageError';
    this.code = code;
  }
}

/**
 * 能被 `ctx.drawImage` 直接吃进去的图画源。
 *
 * 新版内核给 ImageBitmap（解码在后台线程、速度快）；安卓 6/7 那批机器的
 * WebView 既没有 createImageBitmap、也不认 imageOrientation 选项，只能退回
 * `<img>` 元素 —— 两者对下游（派生缩略图、统计像素）是一回事，所以统一成
 * 这个类型，调用方不需要知道自己拿到的是哪种。
 */
export type ImageSource = ImageBitmap | HTMLImageElement | HTMLCanvasElement;

export interface DecodedImage {
  /** 直接喂给 canvas.drawImage */
  bitmap: ImageSource;
  width: number;
  height: number;
  /** 释放占用的内存 / 对象 URL；用完必须调一次 */
  release: () => void;
}

/** 能不能用 createImageBitmap（Chrome 50+） */
function hasCreateImageBitmap(): boolean {
  return typeof createImageBitmap === 'function';
}

/**
 * 用 `<img>` + objectURL 解码，给没有 createImageBitmap 的老内核兜底。
 *
 * 这条路解不了 EXIF 方向（老指令集下浏览器不会自动转正），所以拿到图之后
 * 再读一次 EXIF，需要转就画到 canvas 里转，最后交出一个 canvas 作为图画源。
 */
async function decodeViaImageElement(file: File): Promise<DecodedImage> {
  const url = URL.createObjectURL(file);
  const img = new Image();
  // crossOrigin 不用设：blob URL 同源
  img.decoding = 'async';

  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () =>
        reject(new ImageError('IMAGE_UNSUPPORTED', '这张图片的格式这台手机读不出来，先转成 JPEG 再试'));
      img.src = url;
    });

    const natural = { width: img.naturalWidth, height: img.naturalHeight };
    if (!natural.width || !natural.height) {
      throw new ImageError('IMAGE_UNSUPPORTED', '这张图片没有有效的画面内容');
    }

    if (natural.width * natural.height > MAX_IMAGE_PIXELS) {
      throw new ImageError('IMAGE_TOO_LARGE', '图片像素总量过大，请先缩小尺寸再上传');
    }

    // 老内核不会自动按 EXIF 转正，这里自己转
    const orientation = await readExifFromBlob(file)
      .then((exif) => exif?.orientation ?? 1)
      .catch(() => 1);

    if (orientation === 1) {
      return {
        bitmap: img,
        width: natural.width,
        height: natural.height,
        release: () => {
          img.src = '';
          URL.revokeObjectURL(url);
        },
      };
    }

    const rotated = rotateToCanvas(img, natural.width, natural.height, orientation);
    URL.revokeObjectURL(url);
    return {
      bitmap: rotated,
      width: rotated.width,
      height: rotated.height,
      release: () => {
        rotated.width = 0;
        rotated.height = 0;
      },
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

/**
 * 按 EXIF 方向把图画正。方向 1 是正常，2~8 是 8 种翻转/旋转组合。
 * 只保留 6 / 8（90° 与 270°）和 3（180°）三条主要路径，其余按镜像处理 ——
 * 手机上相机产出的方向值几乎全是 1 / 3 / 6 / 8。
 */
function rotateToCanvas(
  source: ImageSource,
  width: number,
  height: number,
  orientation: number,
): HTMLCanvasElement {
  const swapped = orientation === 6 || orientation === 8;
  const canvas = document.createElement('canvas');
  canvas.width = swapped ? height : width;
  canvas.height = swapped ? width : height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new ImageError('UNKNOWN', '浏览器不支持 Canvas 2D');

  switch (orientation) {
    case 2:
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
      break;
    case 3:
      ctx.translate(width, height);
      ctx.rotate(Math.PI);
      break;
    case 4:
      ctx.translate(0, height);
      ctx.scale(1, -1);
      break;
    case 5:
      ctx.rotate(0.5 * Math.PI);
      ctx.scale(1, -1);
      break;
    case 6:
      ctx.rotate(0.5 * Math.PI);
      ctx.translate(0, -height);
      break;
    case 7:
      ctx.rotate(0.5 * Math.PI);
      ctx.translate(width, -height);
      ctx.scale(-1, 1);
      break;
    case 8:
      ctx.rotate(-0.5 * Math.PI);
      ctx.translate(-width, 0);
      break;
    default:
      break;
  }

  ctx.drawImage(source, 0, 0, width, height);
  return canvas;
}

export async function decodeImageFile(file: File): Promise<DecodedImage> {
  if (file.type && !file.type.startsWith('image/')) {
    throw new ImageError('IMAGE_UNSUPPORTED', '这不是图片文件');
  }

  if (!hasCreateImageBitmap()) {
    return decodeViaImageElement(file);
  }

  let bitmap: ImageBitmap | null = null;
  try {
    // 先按带方向选项的方式解；老内核（Chrome < 79）不认这个选项会直接抛，
    // 再退回不带选项的写法，这样至少图能出来，方向由后面的兜底补偿。
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      bitmap = await createImageBitmap(file);
    }
  } catch (error) {
    // createImageBitmap 存在却解不开（HEIC、损坏文件等），再试一次 <img> 路径：
    // 有的机型 ImageBitmap 解不了但 <img> 能解。
    try {
      return await decodeViaImageElement(file);
    } catch {
      throw new ImageError(
        'IMAGE_UNSUPPORTED',
        '当前浏览器无法解码这张图片，建议先转成 JPEG 后重试',
        error,
      );
    }
  }

  if (bitmap.width * bitmap.height > MAX_IMAGE_PIXELS) {
    bitmap.close();
    throw new ImageError('IMAGE_TOO_LARGE', '图片像素总量过大，请先缩小尺寸再上传');
  }

  return {
    bitmap,
    width: bitmap.width,
    height: bitmap.height,
    release: () => bitmap?.close(),
  };
}
