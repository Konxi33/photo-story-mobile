// 主题馆（手机版）。
//
// 电脑版是四列卡片 + 右侧抽屉，一屏能扫完八类；手机放在两列里更好认图，
// 详情改成铺满全屏的抽屉——「怎么拍 / 怎么写」是整段文字，挤在半屏高的抽屉里要一直滚。
// 卡片封面没有照片时用主题自带的 accent 双色渐变，色值从 tailwind 类里抽出来：
// 库里存的是 `from-[#1b1b25] to-[#3a2b46]` 这种类名，手机端不跑 tailwind 的任意值，
// 得自己解析成两个十六进制色，再用在 linear-gradient 上。

import type { CSSProperties } from 'react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { ROUTES } from '@/core/config/app';
import { PhotoRepository } from '@/core/lib/db';
import { matchThemes, suggestTheme, type ThemeMatch } from '@/core/lib/themes/library';
import type { Photo } from '@/core/types/domain';
import { SectionTitle, RatioBox } from '@/mobile/components/common';
import { MobileHeader, PageBottom } from '@/mobile/shell/app-frame';
import { useMobileBack } from '@/mobile/shell/use-mobile-back';
import { useAssetUrl, useAssetUrls } from '@/mobile/support/asset-url';
import { Button, EmptyState, Sheet, Spinner, useToast } from '@/mobile/ui';
import { Icon } from '@/mobile/ui/icons';

/** 详情里最多列这么多张，再多就该去照片库看了 */
const MAX_THUMBS = 24;

export function ThemesPage() {
  const navigate = useNavigate();
  const toast = useToast();

  const [loading, setLoading] = useState(true);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);

  // 大图预览 → 主题详情 → 页面，一层层退
  useMobileBack(() => {
    if (previewId) {
      setPreviewId(null);
      return true;
    }
    if (openId) {
      setOpenId(null);
      return true;
    }
    return false;
  }, Boolean(previewId || openId));

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const list = await PhotoRepository.listAll();
        if (!cancelled) setPhotos(list);
      } catch (error) {
        if (!cancelled) toast('读取照片失败', (error as Error).message, 'bad');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [toast]);

  const matches = useMemo(() => matchThemes(photos), [photos]);
  const suggestion = useMemo(() => suggestTheme(matches), [matches]);
  const open = matches.find((match) => match.theme.id === openId) ?? null;

  const totalMatched = matches.reduce((sum, match) => sum + match.photos.length, 0);

  return (
    <>
      <MobileHeader
        large
        back
        title="主题馆"
        subtitle="八类照片，各自怎么拍、怎么写"
      />

      <main className="m-page-in">
        {loading ? (
          <div className="flex justify-center py-16">
            <Spinner size={22} />
          </div>
        ) : photos.length === 0 ? (
          <EmptyState
            icon={<Icon.palette size={36} />}
            title="还没有照片可以归类"
            description="导入并生成之后，照片会按题材自动归到八个馆里：夜色、街头、静物、人像、风光、建筑、雨雪、细节。"
            action={
              <Button variant="primary" onClick={() => navigate(ROUTES.projects)}>
                去建项目
              </Button>
            }
          />
        ) : (
          <>
            {/* 建议条：只在「有一类完全空着」时出现，不是每次都刷存在感 */}
            {suggestion ? (
              <div className="px-4 pt-1">
                <div
                  className="flex items-start gap-3 px-3.5 py-3"
                  style={{
                    background: 'var(--m-surface)',
                    border: '1px solid var(--m-line)',
                    borderRadius: 'var(--m-r-md)',
                  }}
                >
                  <span className="mt-0.5 shrink-0" style={{ color: 'var(--m-copper)' }}>
                    <Icon.palette size={19} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] leading-relaxed" style={{ color: 'var(--m-ink-2)' }}>
                      你还没有「{suggestion.name}」的照片。这类题材专门练一件事：{suggestion.tagline}。
                    </p>
                    <button
                      type="button"
                      onClick={() => setOpenId(suggestion.id)}
                      className="m-press mt-1.5 inline-flex items-center gap-1 text-[12.5px] font-medium"
                      style={{ color: 'var(--m-copper)' }}
                    >
                      看看怎么拍
                      <Icon.chevronRight size={14} color="var(--m-copper)" />
                    </button>
                  </div>
                </div>
              </div>
            ) : null}

            <div className="mt-5">
              <SectionTitle
                title="八类题材"
                hint={
                  totalMatched > 0
                    ? `${totalMatched} 张照片已归类，其余没命中的不算`
                    : '还没有照片命中任何一类'
                }
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5 px-4">
              {matches.map((match) => (
                <ThemeCard key={match.theme.id} match={match} onOpen={() => setOpenId(match.theme.id)} />
              ))}
            </div>

            <p className="mt-4 px-4 text-[11.5px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
              归类依据是 AI 生成的标签、氛围与标题。一张照片可以同时属于好几类；
              都没命中的照片不会显示在这里，但仍在照片库里。
            </p>

            <PageBottom extra={8} />
          </>
        )}
      </main>

      {/* 详情：全屏抽屉，一屏只讲一个题材 */}
      <Sheet
        open={open !== null}
        onClose={() => setOpenId(null)}
        full
        title={open?.theme.name}
        subtitle={open?.theme.tagline}
      >
        {open ? (
          <ThemeDetail
            match={open}
            onPreview={(photoId) => setPreviewId(photoId)}
          />
        ) : null}
      </Sheet>

      {previewId ? <PhotoViewer photoId={previewId} onClose={() => setPreviewId(null)} /> : null}
    </>
  );
}

/* ------------------------------------------------------------------ 卡片 */

function ThemeCard({ match, onOpen }: { match: ThemeMatch; onOpen: () => void }) {
  const { theme, photos, best, avgScore } = match;
  const cover = useAssetUrl(best?.id, 'preview');
  const empty = photos.length === 0;
  const [from, to] = accentPair(theme.accent);

  return (
    <button
      type="button"
      onClick={onOpen}
      className="m-press relative overflow-hidden text-left"
      style={{
        background: 'var(--m-surface)',
        border: '1px solid var(--m-line)',
        borderRadius: 'var(--m-r-md)',
      }}
    >
      <RatioBox
        ratio="4 / 3"
        style={{ background: `linear-gradient(140deg, ${from}, ${to})` }}
      >
        {cover ? (
          <img
            src={cover}
            alt={theme.name}
            className="m-photo"
            loading="lazy"
            decoding="async"
            style={{ opacity: 0.92 }}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center">
            <Icon.palette size={26} color="rgba(255,255,255,0.28)" />
          </div>
        )}

        {/* 照片上必须压暗，否则浅色照片里的白字读不出来 */}
        <div
          className="absolute inset-0"
          style={{ background: 'linear-gradient(to top, rgba(10,8,6,0.76), rgba(10,8,6,0.08) 58%, transparent)' }}
        />

        <span
          className="m-num absolute right-2 top-2 px-1.5 text-[10px] font-medium"
          style={{
            height: 20,
            lineHeight: '20px',
            borderRadius: 'var(--m-r-full)',
            background: empty ? 'rgba(10,8,6,0.34)' : 'rgba(10,8,6,0.5)',
            color: 'rgba(255,255,255,0.88)',
          }}
        >
          {photos.length > 0 ? `${photos.length} 张` : '还没拍'}
        </span>

        <div className="absolute inset-x-0 bottom-0 px-2.5 pb-2">
          <div className="truncate text-[13.5px] font-semibold" style={{ color: '#fff' }}>
            {theme.name}
          </div>
          <div className="m-clamp-2 mt-0.5 text-[10.5px] leading-snug" style={{ color: 'rgba(255,255,255,0.72)' }}>
            {theme.tagline}
          </div>
        </div>
      </RatioBox>

      <div className="flex items-center gap-1.5 px-2.5 py-2">
        <span className="m-num text-[11px]" style={{ color: 'var(--m-ink-3)' }}>
          {avgScore === null ? '暂无评分' : `平均 ${avgScore.toFixed(1)} 分`}
        </span>
        <span className="ml-auto" style={{ color: 'var(--m-ink-3)' }}>
          <Icon.chevronRight size={15} />
        </span>
      </div>
    </button>
  );
}

/* ------------------------------------------------------------------ 详情 */

function ThemeDetail({ match, onPreview }: { match: ThemeMatch; onPreview: (photoId: string) => void }) {
  const { theme, photos, avgScore } = match;
  const shown = photos.slice(0, MAX_THUMBS);
  const urls = useAssetUrls(
    shown.map((photo) => photo.id),
    'preview',
  );
  const [from, to] = accentPair(theme.accent);

  return (
    <div className="pb-6">
      <div
        className="mb-4 px-4 py-3.5"
        style={{ background: `linear-gradient(140deg, ${from}, ${to})`, borderRadius: 'var(--m-r-md)' }}
      >
        <div className="flex items-center gap-2 text-[11px]" style={{ color: 'rgba(255,255,255,0.78)' }}>
          <span className="m-num">{photos.length} 张</span>
          {avgScore !== null ? (
            <>
              <span aria-hidden>·</span>
              <span className="m-num">平均 {avgScore.toFixed(1)} 分</span>
            </>
          ) : null}
        </div>
        <p className="mt-1.5 text-[12.5px] leading-relaxed" style={{ color: 'rgba(255,255,255,0.86)' }}>
          {theme.challenge}
        </p>
      </div>

      <TipList title="怎么拍" tips={theme.shootTips} icon={<Icon.camera size={16} />} />
      <div className="mt-5">
        <TipList title="怎么写" tips={theme.writeTips} icon={<Icon.edit size={16} />} />
      </div>

      {shown.length > 0 ? (
        <div className="mt-6">
          <div className="mb-2 flex items-baseline justify-between">
            <h3 className="text-[14px] font-semibold" style={{ color: 'var(--m-ink)' }}>
              你的这一类
            </h3>
            <span className="m-num text-[11px]" style={{ color: 'var(--m-ink-3)' }}>
              {photos.length > MAX_THUMBS ? `前 ${MAX_THUMBS} 张` : `${photos.length} 张`}
            </span>
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {shown.map((photo) => {
              const src = urls[photo.id];
              const score = photo.analysis?.score?.overall;
              return (
                <button
                  key={photo.id}
                  type="button"
                  onClick={() => onPreview(photo.id)}
                  className="m-press m-arbox relative overflow-hidden"
                  style={{
                    ['--m-ar' as string]: '100%',
                    borderRadius: 'var(--m-r-xs)',
                    background: 'var(--m-surface-2)',
                  } as CSSProperties}
                  aria-label={photo.analysis?.title || photo.fileName}
                >
                  {src ? <img src={src} alt="" className="m-photo" loading="lazy" decoding="async" /> : null}
                  {typeof score === 'number' ? (
                    <span
                      className="m-num absolute bottom-0.5 left-0.5 px-1 text-[9px]"
                      style={{ background: 'rgba(0,0,0,0.55)', color: '#fff', borderRadius: 3 }}
                    >
                      {score.toFixed(0)}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="mt-6">
          <p className="text-[12.5px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
            这一类你还没有照片。下次出门按上面的三条去拍，回来就会出现在这儿。
          </p>
        </div>
      )}
    </div>
  );
}

function TipList({ title, tips, icon }: { title: string; tips: string[]; icon: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 flex items-center gap-1.5 text-[14px] font-semibold" style={{ color: 'var(--m-ink)' }}>
        <span style={{ color: 'var(--m-copper)' }}>{icon}</span>
        {title}
      </h3>
      <ul className="grid gap-2">
        {tips.map((tip) => (
          <li
            key={tip}
            className="flex gap-2.5 px-3 py-2.5 text-[12.5px] leading-relaxed"
            style={{
              background: 'var(--m-surface-2)',
              borderRadius: 'var(--m-r-sm)',
              color: 'var(--m-ink-2)',
            }}
          >
            <span
              aria-hidden
              className="mt-[7px] shrink-0"
              style={{ width: 4, height: 4, borderRadius: 999, background: 'var(--m-copper)' }}
            />
            <span className="min-w-0 flex-1">{tip}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ------------------------------------------------------------------ 大图 */

function PhotoViewer({ photoId, onClose }: { photoId: string; onClose: () => void }) {
  // 大图用 doc（长边 1200–1800）：主题馆看的是细节，预览图在手机上放大就糊
  const doc = useAssetUrl(photoId, 'doc');
  const preview = useAssetUrl(photoId, 'preview');
  const url = doc ?? preview;

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center"
      style={{ background: 'rgba(10,8,6,0.94)', animation: 'm-fade-in var(--m-dur-2) var(--m-ease) both' }}
      role="dialog"
      aria-modal="true"
      aria-label="查看大图"
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="关闭"
        className="m-press absolute right-2 flex h-11 w-11 items-center justify-center rounded-full"
        style={{ top: 'calc(var(--m-safe-top) + 8px)', color: '#fff', background: 'rgba(255,255,255,0.12)' }}
      >
        <Icon.close size={22} color="#fff" />
      </button>
      {url ? (
        <img src={url} alt="" className="max-h-[86vh] max-w-full object-contain" />
      ) : (
        <Spinner size={24} tone="light" />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ 工具 */

const HEX = /#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})/g;

/**
 * `theme.accent` 是 tailwind 的渐变类，例如 `from-[#1b1b25] to-[#3a2b46]`。
 * 手机端不跑这些任意值类，所以把里面的两个 hex 抠出来自己做 linear-gradient。
 * 抠不到时退回两条 --m-* 令牌，绝不写死颜色。
 */
function accentPair(accent: string): [string, string] {
  const hits = accent.match(HEX) ?? [];
  const first = hits[0];
  const second = hits[1];
  if (first && second) return [first, second];
  if (first) return [first, 'var(--m-ink-3)'];
  return ['var(--m-ink-2)', 'var(--m-ink)'];
}
