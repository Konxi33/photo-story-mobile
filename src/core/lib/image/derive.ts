// src/lib/image/derive.ts
'use client';

import { JPEG_QUALITY } from '@/core/config/app';

import { ImageError, type ImageSource } from './decode';

export type VariantName = 'preview' | 'ai' | 'doc';

export interface DerivedVariant {
  blob: Blob;
  width: number;
  height: number;
}

export type DerivedVariants = Record<VariantName, DerivedVariant>;

export interface VariantEdges {
  preview: number;
  ai: number;
  doc: number;
}

async function encodeAt(bitmap: ImageSource, maxEdge: number): Promise<DerivedVariant> {
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new ImageError('UNKNOWN', '浏览器不支持 Canvas 2D');

  ctx.imageSmoothingEnabled = true;
  // 老内核没有 imageSmoothingQuality，赋值会被忽略，不影响结果
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, width, height);

  const blob = await new Promise<Blob | null>((resolve) => {
    if (typeof canvas.toBlob !== 'function') {
      resolve(dataUrlToBlob(canvas.toDataURL('image/jpeg', JPEG_QUALITY)));
      return;
    }
    canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY);
  });

  canvas.width = 0;
  canvas.height = 0;

  if (!blob) throw new ImageError('UNKNOWN', '图片编码失败');
  return { blob, width, height };
}

/** 极老内核上 canvas.toBlob 不存在，用 toDataURL 手动转 —— 慢一些但能出图 */
function dataUrlToBlob(dataUrl: string): Blob | null {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return null;
  const head = dataUrl.slice(0, comma);
  const body = dataUrl.slice(comma + 1);
  const isBase64 = head.indexOf('base64') >= 0;
  if (!isBase64) return new Blob([decodeURIComponent(body)], { type: 'text/plain' });
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  const mime = head.slice(5, head.indexOf(';')) || 'image/jpeg';
  return new Blob([bytes], { type: mime });
}

export async function deriveVariants(
  bitmap: ImageSource,
  edges: VariantEdges,
): Promise<DerivedVariants> {
  const preview = await encodeAt(bitmap, edges.preview);
  const ai = await encodeAt(bitmap, edges.ai);
  const doc = await encodeAt(bitmap, edges.doc);
  return { preview, ai, doc };
}
