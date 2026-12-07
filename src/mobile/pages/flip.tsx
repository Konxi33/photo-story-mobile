// 翻页预览（手机版）。
//
// 电脑版是「左右对开的两张纸 + 缩放/放映/补白页」，因为显示器是横的，一屏正好放两页。
// 手机是竖屏、单手持握，对开在这里等于把每页压成一半宽，字和图都看不清，
// 所以手机版只有单页，也不再按印张补到 4 的倍数（那是印刷厂装订的规则，跟手机阅读无关）。
// 翻页手势照搬阅读器的习惯：左右滑、点左右两侧、点中间收放控制条；
// 控制条放在顶部安全区内，因为拇指在下方，盖住的正是最想看的那半张图。

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';

import { ROUTES } from '@/core/config/app';
import { CHAPTER_OPENER_MIN } from '@/core/lib/book/signature';
import { autoChapters, cleanChapters, readBook, type BookChapter } from '@/core/lib/book/store';
import { PhotoRepository, ProjectRepository } from '@/core/lib/db';
import { formatExifLine } from '@/core/lib/image/exif';
import type { Photo } from '@/core/types/domain';
import { RatioBox } from '@/mobile/components/common';
import { useAssetUrl } from '@/mobile/support/asset-url';
import { goBack } from '@/mobile/shell/navigation';
import { Button, Spinner, useToast } from '@/mobile/ui';
import { Icon } from '@/mobile/ui/icons';

/** 一次滑动超过这个横向位移才算翻页，否则当成点按（防手抖） */
const SWIPE_THRESHOLD = 40;

/** 判断这次抬手是不是落在左/右三分之一 */
const ZONE_WIDTH_RATIO = 1 / 3;

type PageNode =
  | { kind: 'cover'; title: string; subtitle: string; date: string; photoId?: string }
  | { kind: 'overview'; items: { photoId: string; index: number; title: string }[] }
  | { kind: 'chapter'; index: number; title: string; note: string }
  | { kind: 'breath'; note: string }
  | { kind: 'photo'; index: number; photo: Photo; chapterLabel?: string }
  | { kind: 'appendix'; rows: { index: number; title: string; param: string }[] };

const pad2 = (n: number): string => String(n).padStart(2, '0');

const dateText = (ts: number): string => {
  const d = new Date(ts);
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月`;
};

export function FlipPage() {
  const { projectId = '' } = useParams<{ projectId: string }>();
  const navigate = useNavigate();
  const toast = useToast();

  const [loading, setLoading] = useState(true);
  const [projectName, setProjectName] = useState('');
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [chapters, setChapters] = useState<BookChapter[]>([]);
  const [cursor, setCursor] = useState(0);
  const [controls, setControls] = useState(true);

  const startRef = useRef<{ x: number; y: number } | null>(null);

  // 项目信息 + 照片 + 编排
  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    setLoading(true);

    void (async () => {
      try {
        const [list, book, detail] = await Promise.all([
          PhotoRepository.listByProject(projectId),
          readBook(projectId),
          ProjectRepository.get(projectId),
        ]);
        if (cancelled) return;

        setPhotos(list);
        setProjectName(detail?.name ?? '');

        const valid = new Set(list.map((photo) => photo.id));
        const base = book ? cleanChapters(book.chapters, valid) : [];
        const hasPhotos = base.some((chapter) => chapter.photoIds.length > 0);
        if (hasPhotos) {
          setChapters(base);
        } else {
          // 没编排过就按日期先分一版，让用户能立刻翻 —— 和电脑版一致
          const picked = list.filter((photo) => photo.selected);
          setChapters(autoChapters(picked.length > 0 ? picked : list));
        }
      } catch (error) {
        if (!cancelled) toast('读取成书失败', (error as Error).message, 'bad');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [projectId, toast]);

  const byId = useMemo(() => new Map(photos.map((photo) => [photo.id, photo])), [photos]);

  // 页序列：与导出的成书结构一一对应（封面 → 总览 → 章扉 → 图版 → 附录）。
  // 手机单页，不补印张空白页。
  const pages = useMemo<PageNode[]>(() => {
    const ordered = chapters.flatMap((chapter) =>
      chapter.photoIds.map((id) => byId.get(id)).filter((item): item is Photo => Boolean(item)),
    );
    if (ordered.length === 0) return [];

    const first = ordered[0];
    const out: PageNode[] = [
      {
        kind: 'cover',
        title: projectName || '照片故事',
        subtitle: '照片故事 · 摄影集',
        date: dateText(first?.takenAt ?? first?.createdAt ?? Date.now()),
        photoId: first?.id,
      },
      {
        kind: 'overview',
        items: ordered.map((photo, index) => ({
          photoId: photo.id,
          index: index + 1,
          title: photo.analysis?.title?.trim() || photo.fileName,
        })),
      },
    ];

    let figure = 0;
    let chapterNo = 0;
    for (const chapter of chapters) {
      const list = chapter.photoIds
        .map((id) => byId.get(id))
        .filter((item): item is Photo => Boolean(item));

      if (list.length === 0) {
        // 空标题 + 有题记 = 呼吸页：导出里是一整页留白，预览也得有
        const note = chapter.note.trim();
        if (!chapter.title.trim() && note) out.push({ kind: 'breath', note });
        continue;
      }

      const label = chapter.title.trim() || '未命名章节';
      const opener = list.length >= CHAPTER_OPENER_MIN;
      if (opener) {
        chapterNo += 1;
        out.push({ kind: 'chapter', index: chapterNo, title: label, note: chapter.note.trim() });
      }
      for (const photo of list) {
        figure += 1;
        out.push({
          kind: 'photo',
          index: figure,
          photo,
          chapterLabel: opener ? undefined : label,
        });
      }
    }

    out.push({
      kind: 'appendix',
      rows: ordered.map((photo, index) => ({
        index: index + 1,
        title: photo.analysis?.title?.trim() || photo.fileName,
        param: formatExifLine(photo.exif) || photo.analysis?.params?.colorGrade || '—',
      })),
    });
    return out;
  }, [byId, chapters, projectName]);

  const total = pages.length;

  const go = useCallback(
    (delta: number) => {
      setCursor((prev) => Math.min(Math.max(prev + delta, 0), Math.max(total - 1, 0)));
    },
    [total],
  );

  // 页数变少（删了照片）时游标要收回来
  useEffect(() => {
    setCursor((prev) => (prev > total - 1 ? Math.max(total - 1, 0) : prev));
  }, [total]);

  // 键盘：外接键盘/模拟器上用方向键翻，不占屏幕位置
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'ArrowRight' || event.key === 'PageDown' || event.key === ' ') {
        event.preventDefault();
        go(1);
      } else if (event.key === 'ArrowLeft' || event.key === 'PageUp' || event.key === 'Backspace') {
        event.preventDefault();
        go(-1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go]);

  /* -------------------------------------------------------------- 手势 */

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    startRef.current = { x: event.clientX, y: event.clientY };
  };

  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>): void => {
    const start = startRef.current;
    startRef.current = null;
    if (!start) return;

    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;

    // 明显的横划：翻页
    if (Math.abs(dx) > SWIPE_THRESHOLD && Math.abs(dx) > Math.abs(dy)) {
      go(dx < 0 ? 1 : -1);
      return;
    }

    // 纵向拖动交给页面滚动，不当成点按
    if (Math.abs(dy) > SWIPE_THRESHOLD) return;

    // 点按：左右三分之一翻页，中间收放控制条
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientX - rect.left) / rect.width;
    if (ratio < ZONE_WIDTH_RATIO) go(-1);
    else if (ratio > 1 - ZONE_WIDTH_RATIO) go(1);
    else setControls((prev) => !prev);
  };

  const current = pages[cursor];

  return (
    <div
      className="fixed inset-0 flex flex-col"
      style={{ background: 'var(--m-ink)', color: 'var(--m-surface)' }}
    >
      {/* 控制条：顶部安全区内，半透明，点中间可以收起 */}
      <div
        className="absolute inset-x-0 top-0 z-20 transition-opacity"
        style={{
          paddingTop: 'var(--m-safe-top)',
          background: 'linear-gradient(to bottom, rgba(10,8,6,0.78), rgba(10,8,6,0))',
          opacity: controls ? 1 : 0,
          pointerEvents: controls ? 'auto' : 'none',
          transitionDuration: 'var(--m-dur-2)',
          transitionTimingFunction: 'var(--m-ease)',
        }}
      >
        <div className="flex items-center gap-1 px-2" style={{ minHeight: 52 }}>
          <button
            type="button"
            aria-label="退出预览"
            onClick={() => goBack(navigate, `/flip/${projectId}`)}
            className="m-press flex h-11 w-11 items-center justify-center rounded-full"
            style={{ color: '#fff' }}
          >
            <Icon.close size={22} color="#fff" />
          </button>
          <div className="min-w-0 flex-1 px-1">
            <div className="truncate text-[13.5px] font-semibold" style={{ color: '#fff' }}>
              {projectName || '照片故事'}
            </div>
            <div className="m-num mt-0.5 text-[11px]" style={{ color: 'rgba(255,255,255,0.66)' }}>
              {total > 0 ? `${cursor + 1} / ${total}` : '—'}
            </div>
          </div>
          <button
            type="button"
            aria-label="上一页"
            disabled={cursor === 0}
            onClick={() => go(-1)}
            className="m-press flex h-11 w-11 items-center justify-center rounded-full disabled:opacity-30"
            style={{ color: '#fff' }}
          >
            <span style={{ display: 'inline-block', transform: 'rotate(90deg)' }}>
              <Icon.chevronDown size={20} color="#fff" />
            </span>
          </button>
          <button
            type="button"
            aria-label="下一页"
            disabled={cursor >= total - 1}
            onClick={() => go(1)}
            className="m-press flex h-11 w-11 items-center justify-center rounded-full disabled:opacity-30"
            style={{ color: '#fff' }}
          >
            <span style={{ display: 'inline-block', transform: 'rotate(-90deg)' }}>
              <Icon.chevronDown size={20} color="#fff" />
            </span>
          </button>
        </div>
        {/* 进度条：一屏里知道还剩多少，比纯数字直观 */}
        <div style={{ height: 2, background: 'rgba(255,255,255,0.14)' }}>
          <div
            style={{
              width: total > 0 ? `${((cursor + 1) / total) * 100}%` : '0%',
              height: '100%',
              background: 'var(--m-copper)',
              transition: 'width var(--m-dur-3) var(--m-ease)',
            }}
          />
        </div>
      </div>

      {loading ? (
        <div className="flex flex-1 items-center justify-center">
          <Spinner size={24} tone="light" />
        </div>
      ) : total === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-8 text-center">
          <span style={{ color: 'rgba(255,255,255,0.5)' }}>
            <Icon.image size={36} color="rgba(255,255,255,0.5)" />
          </span>
          <p className="text-[15px] font-medium" style={{ color: '#fff' }}>
            还没有可以翻的页
          </p>
          <p className="text-[12.5px] leading-relaxed" style={{ color: 'rgba(255,255,255,0.62)' }}>
            这本书的每一页都来自项目里的照片。先导入照片、编排章节，再回来翻一遍。
          </p>
          <div className="mt-2 flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => navigate(ROUTES.projects)}>
              去项目
            </Button>
            <Button size="sm" variant="primary" onClick={() => navigate(ROUTES.book)}>
              去编排
            </Button>
          </div>
        </div>
      ) : (
        <div
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          onPointerCancel={() => {
            startRef.current = null;
          }}
          className="relative flex min-h-0 flex-1 flex-col"
          style={{ touchAction: 'pan-y' }}
        >
          <PageView node={current} />
        </div>
      )}

      {total > 0 && (
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex items-center justify-between px-4 pb-3 text-[11px]"
          style={{
            paddingBottom: 'calc(var(--m-safe-bottom) + 10px)',
            color: 'rgba(255,255,255,0.55)',
            opacity: controls ? 1 : 0,
            transition: 'opacity var(--m-dur-2) var(--m-ease)',
          }}
        >
          <span>左右滑翻页 · 点左右两侧也能翻</span>
          <span className="m-num">{current ? currentLabel(current) : ''}</span>
        </div>
      )}
    </div>
  );
}

function currentLabel(node: PageNode): string {
  switch (node.kind) {
    case 'cover':
      return '封面';
    case 'overview':
      return '总览';
    case 'chapter':
      return '章扉';
    case 'breath':
      return '留白';
    case 'photo':
      return `图 ${pad2(node.index)}`;
    case 'appendix':
      return '附录';
    default:
      return '';
  }
}

/* ------------------------------------------------------------------ 单页渲染 */

function PageView({ node }: { node: PageNode | undefined }) {
  if (!node) {
    return <div className="flex-1" />;
  }

  return (
    <div className="m-page-in m-scroll flex min-h-0 flex-1 flex-col px-6 pb-8" style={{ paddingTop: 'calc(var(--m-safe-top) + 76px)' }}>
      {node.kind === 'cover' ? <CoverPage node={node} /> : null}
      {node.kind === 'overview' ? <OverviewPage node={node} /> : null}
      {node.kind === 'breath' ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-5 text-center">
          <span style={{ width: 32, height: 1, background: 'rgba(255,255,255,0.3)' }} />
          <p className="max-w-[82%] text-[14px] leading-[1.9]" style={{ color: 'rgba(255,255,255,0.82)' }}>
            {node.note}
          </p>
          <span style={{ width: 32, height: 1, background: 'rgba(255,255,255,0.3)' }} />
        </div>
      ) : null}
      {node.kind === 'chapter' ? <ChapterPage node={node} /> : null}
      {node.kind === 'photo' ? <PhotoPage node={node} /> : null}
      {node.kind === 'appendix' ? <AppendixPage node={node} /> : null}
    </div>
  );
}

function CoverPage({ node }: { node: Extract<PageNode, { kind: 'cover' }> }) {
  const url = useAssetUrl(node.photoId, 'preview');

  return (
    <div className="flex flex-1 flex-col justify-between">
      <div>
        <div className="text-[10px] tracking-[0.24em] uppercase" style={{ color: 'rgba(255,255,255,0.45)' }}>
          Photo Story
        </div>
        <h1 className="m-title mt-3 text-[30px] leading-tight" style={{ color: '#fff' }}>
          {node.title}
        </h1>
        <p className="mt-2 text-[12.5px]" style={{ color: 'rgba(255,255,255,0.6)' }}>
          {node.subtitle}
        </p>
      </div>
      {url ? (
        <img
          src={url}
          alt={`${node.title} 的封面照片`}
          className="my-6 max-h-[46vh] w-full object-contain"
          style={{ borderRadius: 'var(--m-r-sm)' }}
        />
      ) : (
        <div className="my-6 flex flex-1 items-center justify-center">
          <span style={{ color: 'rgba(255,255,255,0.3)' }}>
            <Icon.book size={48} color="rgba(255,255,255,0.3)" />
          </span>
        </div>
      )}
      <p className="text-[11.5px]" style={{ color: 'rgba(255,255,255,0.5)' }}>
        {node.date}
      </p>
    </div>
  );
}

function OverviewPage({ node }: { node: Extract<PageNode, { kind: 'overview' }> }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        className="flex items-baseline justify-between pb-2"
        style={{ borderBottom: '1px solid rgba(255,255,255,0.14)' }}
      >
        <span className="text-[10px] tracking-[0.2em] uppercase" style={{ color: 'rgba(255,255,255,0.45)' }}>
          总览
        </span>
        <span className="m-num text-[11px]" style={{ color: 'rgba(255,255,255,0.5)' }}>
          共 {node.items.length} 张
        </span>
      </div>
      <div className="m-scroll-x mt-3 grid flex-1 auto-rows-min grid-cols-3 gap-1.5">
        {node.items.map((item) => (
          <OverviewThumb key={item.index} photoId={item.photoId} index={item.index} title={item.title} />
        ))}
      </div>
    </div>
  );
}

function OverviewThumb({ photoId, index, title }: { photoId: string; index: number; title: string }) {
  const url = useAssetUrl(photoId, 'preview');
  return (
    <figure className="grid gap-1">
      <RatioBox ratio="3 / 2" style={{ borderRadius: 4, background: 'rgba(255,255,255,0.06)' }}>
        {url ? <img src={url} alt={title} className="m-photo" loading="lazy" decoding="async" /> : null}
      </RatioBox>
      <figcaption className="m-num truncate text-center text-[9px]" style={{ color: 'rgba(255,255,255,0.5)' }}>
        {pad2(index)} · {title}
      </figcaption>
    </figure>
  );
}

function ChapterPage({ node }: { node: Extract<PageNode, { kind: 'chapter' }> }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
      <p className="m-num text-[10px] tracking-[0.24em]" style={{ color: 'rgba(255,255,255,0.45)' }}>
        第 {pad2(node.index)} 章
      </p>
      <h2 className="m-title max-w-[86%] text-[24px] leading-snug" style={{ color: '#fff' }}>
        {node.title}
      </h2>
      <span style={{ width: 40, height: 1, background: 'rgba(255,255,255,0.28)' }} />
      {node.note ? (
        <p className="max-w-[82%] text-[12.5px] leading-relaxed" style={{ color: 'rgba(255,255,255,0.62)' }}>
          {node.note}
        </p>
      ) : null}
    </div>
  );
}

function PhotoPage({ node }: { node: Extract<PageNode, { kind: 'photo' }> }) {
  // 书里的大图用 doc（长边 1200–1800），比预览图清楚，又不至于像原图那样拖慢翻页
  const doc = useAssetUrl(node.photo.id, 'doc');
  const preview = useAssetUrl(node.photo.id, 'preview');
  const url = doc ?? preview;
  const title = node.photo.analysis?.title?.trim() || node.photo.fileName;
  const story = node.photo.analysis?.story?.trim();

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {node.chapterLabel ? (
        <p className="mb-1 truncate text-[10px] tracking-[0.18em]" style={{ color: 'rgba(255,255,255,0.42)' }}>
          {node.chapterLabel}
        </p>
      ) : null}
      <p className="m-num text-[10px] tracking-[0.24em]" style={{ color: 'rgba(255,255,255,0.45)' }}>
        图 {pad2(node.index)}
      </p>
      <h2 className="mt-1 text-[17px] font-semibold leading-tight" style={{ color: '#fff' }}>
        {title}
      </h2>
      <div
        className="my-3 flex min-h-0 flex-1 items-center justify-center"
        style={{ background: 'rgba(255,255,255,0.04)', borderRadius: 'var(--m-r-xs)' }}
      >
        {url ? (
          <img src={url} alt={title} className="max-h-full max-w-full object-contain" />
        ) : (
          <span className="py-16" style={{ color: 'rgba(255,255,255,0.3)' }}>
            <Icon.image size={32} color="rgba(255,255,255,0.3)" />
          </span>
        )}
      </div>
      <p className="m-num text-[10.5px]" style={{ color: 'rgba(255,255,255,0.42)' }}>
        图 {pad2(node.index)} · {title}
      </p>
      {story ? (
        <p className="mt-2 text-[12.5px] leading-[1.75]" style={{ color: 'rgba(255,255,255,0.72)' }}>
          {story}
        </p>
      ) : null}
    </div>
  );
}

function AppendixPage({ node }: { node: Extract<PageNode, { kind: 'appendix' }> }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <p className="text-[10px] tracking-[0.2em] uppercase" style={{ color: 'rgba(255,255,255,0.45)' }}>
        Appendix · 技术附录
      </p>
      <span style={{ height: 1, background: 'rgba(255,255,255,0.14)' }} />
      <p className="text-[11px] leading-relaxed" style={{ color: 'rgba(255,255,255,0.5)' }}>
        按图版顺序列出每张照片的标题与拍摄参数。这里只是预览，正式文件请用「导出成书」生成。
      </p>
      <div className="m-scroll grid gap-1.5">
        {node.rows.map((row) => (
          <div key={row.index} className="flex items-baseline gap-2 text-[11px]" style={{ color: 'rgba(255,255,255,0.72)' }}>
            <span className="m-num w-11 shrink-0" style={{ color: 'rgba(255,255,255,0.4)' }}>
              图 {pad2(row.index)}
            </span>
            <span className="min-w-0 flex-1 truncate">{row.title}</span>
            <span className="shrink-0" style={{ color: 'rgba(255,255,255,0.46)' }}>
              {row.param}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
