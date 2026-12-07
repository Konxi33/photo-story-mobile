// 图片资源 → 可直接放进 <img src> 的地址。
//
// 照片在 IndexedDB 里是 Blob，每次渲染都 createObjectURL 会漏内存（手机上尤其明显：
// 一张预览图 200KB，滑一遍照片墙就是几十 MB）。这里做三件事：
//   1. 同一个 (photoId, variant) 只创建一次 URL，用引用计数决定何时 revoke；
//   2. 组件卸载一律调用 release，不会因为翻页/换筛选而堆积；
//   3. 提供 useAssetUrl 与批量预取 preloadAssets，让列表可以按需加载。

import { useEffect, useRef, useState } from 'react';

import { AssetRepository } from '@/core/lib/db';
import type { AssetVariant } from '@/core/types/domain';

interface CacheEntry {
  url: string;
  refs: number;
}

const cache = new Map<string, CacheEntry>();
const CACHE_LIMIT = 400;

function keyOf(photoId: string, variant: AssetVariant): string {
  return `${photoId}@${variant}`;
}

async function ensureUrl(photoId: string, variant: AssetVariant): Promise<string | null> {
  const key = keyOf(photoId, variant);
  const hit = cache.get(key);
  if (hit) {
    hit.refs += 1;
    return hit.url;
  }
  try {
    const asset = await AssetRepository.get(photoId, variant);
    if (!asset) return null;
    const url = URL.createObjectURL(asset.blob);
    cache.set(key, { url, refs: 1 });

    // 超出上限时从最老的开始回收（refs 为 0 的才真正 revoke）
    if (cache.size > CACHE_LIMIT) {
      for (const [oldKey, entry] of cache) {
        if (cache.size <= CACHE_LIMIT) break;
        if (entry.refs <= 0) {
          URL.revokeObjectURL(entry.url);
          cache.delete(oldKey);
        }
      }
    }
    return url;
  } catch {
    return null;
  }
}

function releaseUrl(photoId: string, variant: AssetVariant): void {
  const key = keyOf(photoId, variant);
  const entry = cache.get(key);
  if (!entry) return;
  entry.refs -= 1;
  // 不立刻 revoke：马上重新进入同一页时会闪一下白，留给上限回收处理
}

/** 预取（照片墙滑动时提前取下一屏） */
export async function preloadAssets(
  ids: Array<{ photoId: string; variant: AssetVariant }>,
): Promise<void> {
  await Promise.all(ids.map(({ photoId, variant }) => ensureUrl(photoId, variant)));
}

export function useAssetUrl(
  photoId: string | undefined,
  variant: AssetVariant = 'preview',
): string | null {
  const [url, setUrl] = useState<string | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    if (!photoId) {
      setUrl(null);
      return () => undefined;
    }
    let acquired = false;
    void ensureUrl(photoId, variant).then((next) => {
      acquired = true;
      if (alive.current) setUrl(next);
    });
    return () => {
      alive.current = false;
      if (acquired) releaseUrl(photoId, variant);
    };
  }, [photoId, variant]);

  return url;
}

/**
 * 列表里一次取一批（照片墙/相册用）。
 * 返回 Map<photoId, url>；只会在数量变化或 variant 改变时重新取。
 */
export function useAssetUrls(
  photoIds: readonly string[],
  variant: AssetVariant = 'preview',
): Record<string, string> {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const signature = photoIds.join(',');

  useEffect(() => {
    let cancelled = false;
    const ids = signature ? signature.split(',') : [];
    const acquired: string[] = [];

    void (async () => {
      const next: Record<string, string> = {};
      for (const id of ids) {
        const url = await ensureUrl(id, variant);
        if (url) {
          next[id] = url;
          acquired.push(id);
        }
      }
      if (!cancelled) setUrls(next);
    })();

    return () => {
      cancelled = true;
      for (const id of acquired) releaseUrl(id, variant);
    };
  }, [signature, variant]);

  return urls;
}
