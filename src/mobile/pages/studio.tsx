// 排版台（手机版）。
//
// 电脑版是「12×24 网格画布 + 344px 右栏 + 指针拖拽 + 快捷键」的桌面工作台，
// 手机屏幕塞不下三栏，直接缩小会让格子和手柄小到点不中。所以这里保留功能、
// 换掉操作方式：画布按屏幕宽度等比缩放（scale 只做显示，坐标仍是 12×24 整数格），
// 拖拽只做「整格吸附的粗调」，精确微调用属性面板里的 上移 / 下移 / 宽高 +−，
// 双指缩放和右下角 resize 手柄在触屏上误触率高，这里不提供，改成按钮。
// Ctrl+Z / Delete / 方向键这三个键位分别变成顶栏撤销、属性面板删除、面板方向按钮。
// 三种格式（PDF / Word / PPT）各自存一份版面：Word 没单独存过时跟 PDF 走
// （见 core/lib/export/edition.ts 的 resolveEdition），一旦在 Word 里改过就独立存。
// 改动 600ms 防抖落盘到 project.exportSettings.editions[format]，退出前强制 flush。

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';

import { ROUTES } from '@/core/config/app';
import { readBook, type BookChapter } from '@/core/lib/book/store';
import { createDebouncedSaver, type DebouncedSaver } from '@/core/lib/debounced-save';
import { PhotoRepository, ProjectRepository } from '@/core/lib/db';
import { BLOCKS, BLOCK_MAP, type PhotoBlockId } from '@/core/lib/export/blocks';
import {
  EDITION_PRESETS,
  SLIDE_LAYOUTS,
  applyEdition,
  applyEditionPreset,
  editionContentCm,
  resolveEdition,
  type BookEdition,
  type EditionFormat,
  type EditionId,
} from '@/core/lib/export/edition';
import {
  DEFAULT_BOX,
  LAYOUT_PRESETS,
  MIN_BOX,
  clampItem,
  normalizeLayout,
  overlaps,
  toolboxBlocks,
  type LayoutItem,
  type PageLayout,
} from '@/core/lib/export/layout';
import {
  listLayouts,
  removeLayout,
  saveLayout,
  suggestLayoutName,
  type SavedLayout,
} from '@/core/lib/export/layout-store';
import type { ExportSettings, Photo, PhotoAnalysis } from '@/core/types/domain';
import { MobileHeader, PageBottom } from '@/mobile/shell/app-frame';
import { goBack } from '@/mobile/shell/navigation';
import { useMobileBack } from '@/mobile/shell/use-mobile-back';
import { useAssetUrl } from '@/mobile/support/asset-url';
import {
  Button,
  Chip,
  ConfirmDialog,
  EmptyState,
  IconButton,
  Segmented,
  SelectSheet,
  Sheet,
  Slider,
  Spinner,
  TextField,
  Toggle,
  useToast,
} from '@/mobile/ui';
import { Icon } from '@/mobile/ui/icons';

/* --------------------------------------------------------------- 常量与工具 */

/** 画布的基准像素宽度：所有字号、内边距按这个宽度定，再用 scale 缩到屏幕上 */
const BASE_WIDTH = 360;
/** undo 栈只留最近 20 步，手机上没人会一路撤回到十分钟前 */
const HISTORY_LIMIT = 20;
/** 自动保存的静默间隔：比电脑版（450ms）宽一点，触屏输入本身就慢 */
const SAVE_DELAY = 600;

type SaveState = 'idle' | 'saving' | 'saved';

const FORMAT_LABEL: Record<EditionFormat, string> = { pdf: 'PDF', word: 'Word', ppt: 'PPT' };

interface PageSlot {
  key: 'cover' | 'overview' | 'chapter' | 'photo';
  label: string;
  hint: string;
}

/** 版式指纹：只比「谁、在哪、多大」，用来判断当前画布对应哪一套模板 */
function layoutSignature(layout: PageLayout): string {
  return layout.items
    .map((item) => `${item.id}:${item.col},${item.row},${item.colSpan},${item.rowSpan}`)
    .sort()
    .join('|');
}

const pad2 = (value: number): string => String(value).padStart(2, '0');

/** 把别处（别的格式、方案库）的版式压进当前画布尺寸：越界夹回，压住就丢掉 */
function fitLayout(source: PageLayout, cols: number, rows: number): PageLayout {
  const target: PageLayout = { cols, rows, items: [] };
  const items: LayoutItem[] = [];
  for (const raw of source.items) {
    const item = clampItem(raw, target);
    if (items.some((other) => overlaps(item, other))) continue;
    items.push(item);
  }
  return items.length > 0 ? { cols, rows, items } : target;
}

/* ------------------------------------------------------------------- 画布 */

interface CanvasProps {
  layout: PageLayout;
  /** 版心宽高比（宽 / 高），决定纸是竖的还是 16:9 */
  aspect: number;
  /** 渲染宽度（CSS 像素） */
  width: number;
  analysis?: PhotoAnalysis;
  imageUrl: string | null;
  /** 这张样张在项目里的序号（图注、序号积木用） */
  index?: number;
  selected: PhotoBlockId | null;
  interactive: boolean;
  onPick?: (id: PhotoBlockId | null) => void;
  /** 一次拖拽里的第一次真实移动，用来只压一次历史 */
  onDragStart?: () => void;
  /** 拖到第几列第几行（未夹取，由外面判断能不能放） */
  onDragItem?: (id: PhotoBlockId, col: number, row: number) => void;
}

function BlockBody({
  id,
  analysis,
  imageUrl,
  index,
}: {
  id: PhotoBlockId;
  analysis?: PhotoAnalysis;
  imageUrl: string | null;
  index: number;
}): ReactNode {
  const params = analysis?.params;
  const score = analysis?.score;

  if (id === 'image') {
    return imageUrl ? (
      <img
        src={imageUrl}
        alt=""
        draggable={false}
        style={{ width: '100%', height: '100%', objectFit: 'contain' }}
      />
    ) : (
      <div
        className="flex h-full w-full items-center justify-center"
        style={{ background: 'var(--m-surface-2)', color: 'var(--m-ink-3)', fontSize: 8 }}
      >
        照片
      </div>
    );
  }

  if (id === 'index') {
    return <div style={{ fontSize: 13, fontWeight: 600 }}>{pad2(index)}</div>;
  }

  if (id === 'title') {
    return (
      <div
        className="text-center"
        style={{ fontSize: 12, fontWeight: 600, lineHeight: 1.25, color: 'var(--m-ink)' }}
      >
        {analysis?.title || '（标题）'}
      </div>
    );
  }

  if (id === 'caption') {
    return (
      <div className="text-center" style={{ fontSize: 7.5, color: 'var(--m-ink-3)' }}>
        {`图 ${pad2(index)} · ${analysis?.title ?? '标题'}`}
      </div>
    );
  }

  if (id === 'story') {
    return (
      <div style={{ fontSize: 7.5, lineHeight: 1.55, color: 'var(--m-ink-2)' }}>
        {analysis?.story || '（正文）'}
      </div>
    );
  }

  if (id === 'technique') {
    const rows: Array<[string, string | undefined]> = [
      ['构图', analysis?.technique?.composition],
      ['光线', analysis?.technique?.lighting],
      ['色彩', analysis?.technique?.color],
      ['镜头', analysis?.technique?.lens],
      ['后期', analysis?.technique?.post],
    ];
    return (
      <div style={{ fontSize: 7, lineHeight: 1.5, color: 'var(--m-ink-2)' }}>
        {rows.map(([label, value]) => (
          <div key={label}>
            {label} · {value || '—'}
          </div>
        ))}
      </div>
    );
  }

  if (id === 'score') {
    return (
      <div>
        <div style={{ fontSize: 12, fontWeight: 600 }}>
          {score ? score.overall.toFixed(1) : '—'} 分
        </div>
        <div style={{ fontSize: 6.5, color: 'var(--m-ink-3)' }}>
          构图 {score?.breakdown.composition ?? '—'} · 光线 {score?.breakdown.lighting ?? '—'}
        </div>
      </div>
    );
  }

  if (id === 'advice') {
    const columns: Array<[string, string[] | undefined]> = [
      ['为什么好', analysis?.whyGood],
      ['可以更好', analysis?.improve],
      ['下次这样拍', analysis?.imitate],
    ];
    return (
      <div className="grid h-full grid-cols-3" style={{ gap: 2 }}>
        {columns.map(([label, list]) => (
          <div key={label} style={{ fontSize: 6.5, lineHeight: 1.45, color: 'var(--m-ink-2)' }}>
            <div style={{ fontWeight: 600, marginBottom: 1 }}>{label}</div>
            {list && list.length > 0 ? list[0] : '……'}
          </div>
        ))}
      </div>
    );
  }

  if (id === 'tags') {
    const tags = analysis?.tags ?? [];
    return (
      <div style={{ fontSize: 7, lineHeight: 1.5, color: 'var(--m-ink-3)' }}>
        {tags.length > 0 ? tags.map((tag) => `#${tag}`).join('  ') : '#标签'}
      </div>
    );
  }

  if (id === 'params') {
    const rows: Array<[string, string]> = [
      ['焦段', params?.focalLength || '—'],
      ['光圈', params?.aperture || '—'],
      ['快门', params?.shutter || '—'],
      ['ISO', params?.iso || '—'],
    ];
    return (
      <div className="grid grid-cols-2" style={{ gap: '1px 4px', fontSize: 6.5, color: 'var(--m-ink-2)' }}>
        {rows.map(([label, value]) => (
          <div key={label}>
            {label} {value}
          </div>
        ))}
      </div>
    );
  }

  if (id === 'mood') {
    return <div style={{ fontSize: 7.5, color: 'var(--m-ink-2)' }}>{analysis?.mood || '（氛围）'}</div>;
  }

  if (id === 'alt') {
    return <div style={{ fontSize: 7.5, color: 'var(--m-ink-3)' }}>{analysis?.alt || '（无障碍描述）'}</div>;
  }

  if (id === 'category') {
    return (
      <div style={{ fontSize: 8, color: 'var(--m-ink-2)' }}>类别：{analysis?.tags?.[0] ?? '—'}</div>
    );
  }

  if (id === 'exif') {
    return <div style={{ fontSize: 7, color: 'var(--m-ink-3)' }}>机身 · 镜头 · 拍摄时间</div>;
  }

  // 14 种积木在上面全部分支过了，走到这里说明数据里有没见过的 id
  return null;
}

function StudioCanvas({
  layout,
  aspect,
  width,
  analysis,
  imageUrl,
  index = 1,
  selected,
  interactive,
  onPick,
  onDragStart,
  onDragItem,
}: CanvasProps) {
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    id: PhotoBlockId;
    pointerId: number;
    startX: number;
    startY: number;
    origin: LayoutItem;
    cellW: number;
    cellH: number;
    moved: boolean;
  } | null>(null);

  const scale = width / BASE_WIDTH;
  const baseHeight = BASE_WIDTH / aspect;

  const handleDown = (event: ReactPointerEvent<HTMLDivElement>, item: LayoutItem): void => {
    if (!interactive) return;
    event.preventDefault();
    event.stopPropagation();
    onPick?.(item.id);
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    dragRef.current = {
      id: item.id,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      origin: item,
      // rect 已经是缩放后的屏幕像素，格宽直接除，拖拽手感才对
      cellW: rect.width / layout.cols,
      cellH: rect.height / layout.rows,
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handleMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dCol = Math.round((event.clientX - drag.startX) / drag.cellW);
    const dRow = Math.round((event.clientY - drag.startY) / drag.cellH);
    if (dCol === 0 && dRow === 0) return;
    if (!drag.moved) {
      drag.moved = true;
      onDragStart?.();
    }
    onDragItem?.(drag.id, drag.origin.col + dCol, drag.origin.row + dRow);
  };

  const handleUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  return (
    <div
      style={{
        width,
        height: baseHeight * scale,
        position: 'relative',
        borderRadius: 'var(--m-r-xs)',
        overflow: 'hidden',
        background: 'var(--m-surface)',
        border: '1px solid var(--m-line-strong)',
        boxShadow: 'var(--m-shadow-1)',
      }}
    >
      <div
        ref={canvasRef}
        onPointerDown={() => onPick?.(null)}
        style={{
          width: BASE_WIDTH,
          height: baseHeight,
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
          position: 'absolute',
          top: 0,
          left: 0,
          background:
            'repeating-linear-gradient(to right, var(--m-line) 0, var(--m-line) 1px, transparent 1px, transparent ' +
            `${100 / layout.cols}%), repeating-linear-gradient(to bottom, var(--m-line) 0, var(--m-line) 1px, transparent 1px, transparent ${100 / layout.rows}%)`,
        }}
      >
        {layout.items.map((item) => {
          const active = selected === item.id;
          return (
            <div
              key={item.id}
              data-block={item.id}
              onPointerDown={(event) => handleDown(event, item)}
              onPointerMove={handleMove}
              onPointerUp={handleUp}
              onPointerCancel={handleUp}
              className="m-no-select"
              style={{
                position: 'absolute',
                left: `${(item.col / layout.cols) * 100}%`,
                top: `${(item.row / layout.rows) * 100}%`,
                width: `${(item.colSpan / layout.cols) * 100}%`,
                height: `${(item.rowSpan / layout.rows) * 100}%`,
                padding: 3,
                overflow: 'hidden',
                borderRadius: 2,
                touchAction: 'none',
                cursor: interactive ? 'grab' : 'default',
                background: active ? 'var(--m-copper-soft)' : 'transparent',
                boxShadow: active
                  ? 'inset 0 0 0 1.5px var(--m-copper)'
                  : 'inset 0 0 0 1px var(--m-line)',
                transition: 'background-color var(--m-dur-1) var(--m-ease)',
              }}
            >
              <BlockBody id={item.id} analysis={analysis} imageUrl={imageUrl} index={index} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- 静态预览 */

function CoverPreview({
  edition,
  title,
  imageUrl,
  aspect,
  width,
}: {
  edition: BookEdition;
  title: string;
  imageUrl: string | null;
  aspect: number;
  width: number;
}) {
  const height = width / aspect;
  const { style, titleAlign, showMeta } = edition.cover;
  const isFull = style === 'full';
  const isText = style === 'text';
  return (
    <div
      style={{
        width,
        height,
        position: 'relative',
        overflow: 'hidden',
        borderRadius: 'var(--m-r-xs)',
        border: '1px solid var(--m-line-strong)',
        background: isText ? 'var(--m-surface-2)' : 'var(--m-surface)',
        boxShadow: 'var(--m-shadow-1)',
        display: 'flex',
        alignItems: isFull ? 'flex-end' : 'center',
        justifyContent: 'center',
        padding: style === 'framed' ? '12%' : isFull ? 0 : '16%',
        flexDirection: 'column',
      }}
    >
      {!isText && imageUrl && (
        <img
          src={imageUrl}
          alt=""
          style={{
            position: isFull ? 'absolute' : 'static',
            inset: 0,
            width: isFull ? '100%' : '78%',
            height: isFull ? '100%' : '58%',
            objectFit: 'cover',
            borderRadius: style === 'framed' ? 2 : 0,
          }}
        />
      )}
      <div
        style={{
          position: isFull ? 'relative' : 'static',
          zIndex: 1,
          width: '100%',
          padding: isFull ? '10px 12px' : '8px 0 0',
          background: isFull ? 'var(--m-ink-a62)' : 'transparent',
          textAlign: titleAlign === 'center' ? 'center' : 'left',
        }}
      >
        <div
          style={{
            fontSize: 13,
            fontWeight: 600,
            color: isFull ? 'var(--m-bg)' : 'var(--m-ink)',
            lineHeight: 1.3,
          }}
        >
          {title}
        </div>
        {showMeta && (
          <div
            style={{
              marginTop: 3,
              fontSize: 7.5,
              color: isFull ? 'var(--m-bg-a78)' : 'var(--m-ink-3)',
            }}
          >
            摄影集 · {edition.edition === 'photobook' ? '画册' : '作品集'}
          </div>
        )}
      </div>
    </div>
  );
}

function OverviewPreview({
  edition,
  count,
  width,
  aspect,
}: {
  edition: BookEdition;
  count: number;
  width: number;
  aspect: number;
}) {
  const height = width / aspect;
  const columns = edition.overview.columns;
  const heading =
    edition.overview.heading === 'none' ? '' : edition.overview.heading === 'index' ? '图片索引' : '目录';
  const cells = Math.max(1, Math.min(columns * 4, count || columns * 2));
  return (
    <div
      style={{
        width,
        height,
        padding: 14,
        borderRadius: 'var(--m-r-xs)',
        border: '1px solid var(--m-line-strong)',
        background: 'var(--m-surface)',
        boxShadow: 'var(--m-shadow-1)',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      {heading && (
        <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--m-ink)' }}>{heading}</div>
      )}
      <div
        style={{
          flex: 1,
          display: 'grid',
          gridTemplateColumns: `repeat(${columns}, 1fr)`,
          gap: 5,
          alignContent: 'start',
        }}
      >
        {Array.from({ length: cells }, (_, index) => (
          <div
            key={index}
            style={{
              aspectRatio: '1 / 1',
              // 老 WebView 不认 aspect-ratio，给个最小高度免得页码方块塌掉
              minHeight: 14,
              borderRadius: 2,
              background: 'var(--m-surface-2)',
              border: '1px solid var(--m-line)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 7,
              color: 'var(--m-ink-3)',
            }}
          >
            {pad2(index + 1)}
          </div>
        ))}
      </div>
    </div>
  );
}

function ChapterPreview({
  chapters,
  width,
  aspect,
}: {
  chapters: BookChapter[];
  width: number;
  aspect: number;
}) {
  const height = width / aspect;
  return (
    <div
      style={{
        width,
        height,
        padding: 16,
        borderRadius: 'var(--m-r-xs)',
        border: '1px solid var(--m-line-strong)',
        background: 'var(--m-surface)',
        boxShadow: 'var(--m-shadow-1)',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      <div style={{ fontSize: 8, letterSpacing: '0.12em', color: 'var(--m-ink-3)' }}>CHAPTER</div>
      {chapters.length === 0 ? (
        <div style={{ fontSize: 9, color: 'var(--m-ink-3)', lineHeight: 1.6 }}>
          还没有章节。到「编排成书」里分好章节，这里就会按章节出页。
        </div>
      ) : (
        chapters.slice(0, 6).map((chapter, index) => (
          <div key={chapter.id} style={{ display: 'flex', gap: 6, alignItems: 'baseline' }}>
            <span style={{ fontSize: 9, fontWeight: 600, color: 'var(--m-copper)' }}>
              {pad2(index + 1)}
            </span>
            <span style={{ fontSize: 9.5, color: 'var(--m-ink)' }}>{chapter.title || '未命名章节'}</span>
            <span style={{ marginLeft: 'auto', fontSize: 7.5, color: 'var(--m-ink-3)' }}>
              {chapter.photoIds.length} 张
            </span>
          </div>
        ))
      )}
    </div>
  );
}

/* --------------------------------------------------------------- 小控件 */

function BarButton({
  icon,
  label,
  onClick,
  active,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="m-press flex flex-1 flex-col items-center justify-center gap-1"
      style={{
        height: 52,
        borderRadius: 'var(--m-r-sm)',
        background: active ? 'var(--m-copper-soft)' : 'transparent',
        color: active ? 'var(--m-copper-ink)' : 'var(--m-ink-2)',
        fontSize: 11,
      }}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

function Counter({
  label,
  value,
  unit,
  onDelta,
}: {
  label: string;
  value: number;
  unit: string;
  onDelta: (delta: number) => void;
}) {
  return (
    <div className="flex items-center justify-between py-1">
      <span className="text-[13.5px]" style={{ color: 'var(--m-ink-2)' }}>
        {label}
      </span>
      <div className="flex items-center gap-1">
        <IconButton label={`${label}减`} size={44} onClick={() => onDelta(-1)}>
          <span style={{ fontSize: 20, lineHeight: 1 }}>−</span>
        </IconButton>
        <span
          className="m-num text-center text-[13.5px]"
          style={{ minWidth: 62, color: 'var(--m-ink)' }}
        >
          {value} {unit}
        </span>
        <IconButton label={`${label}加`} size={44} onClick={() => onDelta(1)}>
          <span style={{ fontSize: 20, lineHeight: 1 }}>+</span>
        </IconButton>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------- 页面 */

interface SaveJob {
  projectId: string;
  settings: ExportSettings;
}

export function StudioPage() {
  const { projectId = '' } = useParams<{ projectId: string }>();
  const navigate = useNavigate();
  const toast = useToast();

  const [loading, setLoading] = useState(true);
  const [projectName, setProjectName] = useState('');
  /** 整份 exportSettings 的镜像：滑块、开关要跟着 state 重渲染，只存 ref 不会更新界面 */
  const [settings, setSettings] = useState<ExportSettings | null>(null);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [chapters, setChapters] = useState<BookChapter[]>([]);
  const [loadedAt, setLoadedAt] = useState(0);
  const [paper, setPaper] = useState<'a4' | 'a5'>('a4');
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window === 'undefined' ? 390 : window.innerWidth,
  );

  const [format, setFormat] = useState<EditionFormat>('pdf');
  const [edition, setEdition] = useState<BookEdition | null>(null);
  const [selected, setSelected] = useState<PhotoBlockId | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [historyDepth, setHistoryDepth] = useState(0);
  const [pageKey, setPageKey] = useState<PageSlot['key']>('photo');

  const [presetSheet, setPresetSheet] = useState(false);
  const [toolboxSheet, setToolboxSheet] = useState(false);
  const [pageSheet, setPageSheet] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [editionSelect, setEditionSelect] = useState(false);
  const [copySheet, setCopySheet] = useState(false);
  const [layouts, setLayouts] = useState<SavedLayout[]>([]);
  const [planName, setPlanName] = useState('');
  const [planToDelete, setPlanToDelete] = useState<SavedLayout | null>(null);
  const [busyPlan, setBusyPlan] = useState(false);

  const settingsRef = useRef<ExportSettings | null>(null);
  const editionRef = useRef<BookEdition | null>(null);
  const formatRef = useRef<EditionFormat>('pdf');
  const historyRef = useRef<BookEdition[]>([]);
  const savedOnce = useRef(false);
  const saverRef = useRef<DebouncedSaver<SaveJob> | null>(null);
  const loadedFor = useRef('');

  formatRef.current = format;
  editionRef.current = edition;

  /* ------------------------------------------------------------- 防抖落盘 */

  if (!saverRef.current) {
    saverRef.current = createDebouncedSaver<SaveJob>({
      delayMs: SAVE_DELAY,
      save: async (job) => {
        const next = await ProjectRepository.update(job.projectId, {
          exportSettings: job.settings,
        });
        if (next) setProjectName(next.name);
        savedOnce.current = true;
        window.dispatchEvent(new Event('ps:projects-changed'));
      },
      onPendingChange: (pending) => {
        if (pending) {
          setSaveState('saving');
          return;
        }
        if (savedOnce.current) setSaveState('saved');
      },
      onError: () => {
        toast('保存失败', '排版改动还没写进项目，再动一下或者按顶栏的保存', 'bad');
      },
    });
  }

  const flushPending = useCallback((): void => {
    saverRef.current?.flush();
  }, []);

  /** 把整份 exportSettings 排进保存队列（复制到别的格式时用） */
  const persist = useCallback(
    (next: ExportSettings) => {
      if (!settingsRef.current) return;
      settingsRef.current = next;
      setSettings(next);
      saverRef.current?.schedule({ projectId: projectId, settings: next });
    },
    [projectId],
  );

  const pushHistory = useCallback((snapshot: BookEdition) => {
    const next = [...historyRef.current.slice(-(HISTORY_LIMIT - 1)), snapshot];
    historyRef.current = next;
    setHistoryDepth(next.length);
  }, []);

  /** 写一处版面：push=true 时先压历史（拖拽的那次由 onDragStart 单独压） */
  const commitEdition = useCallback(
    (next: BookEdition, push = true) => {
      const current = editionRef.current;
      if (!current) return;
      const base = settingsRef.current;
      if (!base) return;
      if (push) pushHistory(current);
      editionRef.current = next;
      setEdition(next);
      persist(applyEdition(base, formatRef.current, next));
    },
    [persist, pushHistory],
  );

  const undo = useCallback(() => {
    const previous = historyRef.current.pop();
    setHistoryDepth(historyRef.current.length);
    if (!previous) return;
    const base = settingsRef.current;
    if (!base) return;
    editionRef.current = previous;
    setEdition(previous);
    setSelected(null);
    persist(applyEdition(base, formatRef.current, previous));
  }, [persist]);

  /* ----------------------------------------------------------------- 载入 */

  useEffect(() => {
    if (!projectId) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const [project, list, book] = await Promise.all([
          ProjectRepository.get(projectId),
          PhotoRepository.listByProject(projectId),
          readBook(projectId),
        ]);
        if (cancelled) return;
        if (!project) {
          toast('项目不存在', '可能已经被删除了', 'bad');
          navigate(ROUTES.projects, { replace: true });
          return;
        }
        settingsRef.current = project.exportSettings;
        setSettings(project.exportSettings);
        setProjectName(project.name);
        setPaper(project.exportSettings.paperSize ?? 'a4');
        setPhotos(list);
        setChapters(book?.chapters ?? []);
        loadedFor.current = projectId;
        setLoadedAt((value) => value + 1);
      } catch (error) {
        if (!cancelled) toast('打开排版台失败', (error as Error).message, 'bad');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      // 切项目/退出前把上一份没落盘的改动写掉
      flushPending();
    };
  }, [projectId, navigate, toast, flushPending]);

  // 格式（或项目）变了就把这一种格式自己的版面装进画布
  useEffect(() => {
    if (loadedAt === 0) return;
    const settings = settingsRef.current;
    if (!settings) return;
    const resolved = resolveEdition(settings, format);
    const withLayout: BookEdition = { ...resolved, layout: normalizeLayout(resolved.layout) };
    editionRef.current = withLayout;
    setEdition(withLayout);
    historyRef.current = [];
    setHistoryDepth(0);
    setSelected(null);
    setSaveState(savedOnce.current ? 'saved' : 'idle');
  }, [format, loadedAt]);

  useEffect(() => {
    let raf = 0;
    const onResize = (): void => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setViewportWidth(window.innerWidth));
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      cancelAnimationFrame(raf);
    };
  }, []);

  // 页面被关掉 / 应用切后台前，把 600ms 里攒的改动立刻写掉
  useEffect(() => {
    const onUnload = (): void => flushPending();
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      flushPending();
    };
  }, [flushPending]);

  const refreshLayouts = useCallback(async () => {
    try {
      setLayouts(await listLayouts());
    } catch (error) {
      toast('读取方案库失败', (error as Error).message, 'bad');
    }
  }, [toast]);

  useEffect(() => {
    void refreshLayouts();
  }, [refreshLayouts]);

  /* ------------------------------------------------------------ 派生数据 */

  /** 画布上的样张：优先拿有解读的第一张，没有就退到第一张照片 */
  const sample = useMemo(
    () => photos.find((photo) => photo.analysis) ?? photos[0],
    [photos],
  );
  const sampleIndex = useMemo(
    () => (sample ? Math.max(0, photos.findIndex((photo) => photo.id === sample.id)) + 1 : 1),
    [photos, sample],
  );
  const imageUrl = useAssetUrl(sample?.id, 'preview');

  const pages = useMemo<PageSlot[]>(() => {
    const list: PageSlot[] = [
      { key: 'cover', label: '封面', hint: '满版照片或纯文字，标题压在上面' },
      { key: 'overview', label: '总览', hint: '所有照片的小图索引，导出时自动排' },
    ];
    if (chapters.length > 0) {
      list.push({ key: 'chapter', label: '章节页', hint: '每章一页，标题 + 题记 + 张数' });
    }
    list.push({ key: 'photo', label: '照片页', hint: '一张照片一页，积木就摆在这上面' });
    return list;
  }, [chapters.length]);

  const pageIndex = Math.max(
    0,
    pages.findIndex((page) => page.key === pageKey),
  );
  const activePage = pages[pageIndex] ?? pages[pages.length - 1];

  const content = useMemo(
    () => (edition ? editionContentCm(edition, format, paper) : { w: 16.6, h: 25.3 }),
    [edition, format, paper],
  );
  const aspect = content.w / content.h;

  const presets = useMemo(
    () =>
      format === 'ppt'
        ? SLIDE_LAYOUTS.map((item) => ({ id: item.id, name: item.name, hint: item.hint, layout: item.layout }))
        : LAYOUT_PRESETS.map((item) => ({
            id: item.id,
            name: item.name,
            hint: item.hint,
            layout: item.layout,
          })),
    [format],
  );

  const activePreset = useMemo(() => {
    if (!edition) return null;
    const signature = layoutSignature(edition.layout);
    return presets.find((preset) => layoutSignature(preset.layout) === signature) ?? null;
  }, [edition, presets]);

  const activeSaved = useMemo(() => {
    if (!edition) return null;
    const signature = layoutSignature(edition.layout);
    return layouts.find((row) => layoutSignature(row.layout) === signature) ?? null;
  }, [edition, layouts]);

  const layoutName = activeSaved?.name ?? activePreset?.name ?? '自己摆的版式';
  const activeItem = edition?.layout.items.find((item) => item.id === selected) ?? null;
  const canvasWidth = Math.min(viewportWidth - 32, 400);
  const previewWidth = Math.min(viewportWidth - 48, 460);

  /* ----------------------------------------------------------------- 操作 */

  const applyPreset = useCallback(
    (id: string) => {
      const current = editionRef.current;
      if (!current) return;
      const preset = presets.find((item) => item.id === id);
      if (!preset) return;
      const next = { ...current, layout: fitLayout(preset.layout, current.layout.cols, current.layout.rows) };
      commitEdition(next);
      toast('已套用「' + preset.name + '」', preset.hint, 'good');
      setPresetSheet(false);
    },
    [commitEdition, presets, toast],
  );

  const applySavedPlan = useCallback(
    (row: SavedLayout) => {
      const current = editionRef.current;
      if (!current) return;
      commitEdition({
        ...current,
        layout: fitLayout(row.layout, current.layout.cols, current.layout.rows),
      });
      toast('已套用「' + row.name + '」', '不满意可以按顶栏撤销', 'good');
      setPresetSheet(false);
    },
    [commitEdition, toast],
  );

  const handleSavePlan = useCallback(async () => {
    const current = editionRef.current;
    if (!current) return;
    setBusyPlan(true);
    try {
      const name = planName.trim() || suggestLayoutName(current.layout);
      const next = await saveLayout(name, current.layout, projectId);
      setLayouts(next);
      setPlanName('');
      toast('已存进方案库', '换项目、换册子都能一键套用', 'good');
    } catch (error) {
      toast('存方案失败', (error as Error).message, 'bad');
    } finally {
      setBusyPlan(false);
    }
  }, [planName, projectId, toast]);

  const handleRemovePlan = useCallback(async () => {
    if (!planToDelete) return;
    try {
      const next = await removeLayout(planToDelete.id);
      setLayouts(next);
      toast('已从方案库删除');
    } catch (error) {
      toast('删除失败', (error as Error).message, 'bad');
    } finally {
      setPlanToDelete(null);
    }
  }, [planToDelete, toast]);

  const addBlock = useCallback(
    (id: PhotoBlockId) => {
      const current = editionRef.current;
      if (!current) return;
      if (current.layout.items.some((item) => item.id === id)) {
        setSelected(id);
        setToolboxSheet(false);
        return;
      }
      const cols = current.layout.cols;
      const rows = current.layout.rows;
      const width = Math.max(DEFAULT_BOX[id].colSpan, MIN_BOX[id].colSpan);
      const height = Math.max(DEFAULT_BOX[id].rowSpan, MIN_BOX[id].rowSpan);
      for (let row = 0; row + height <= rows; row += 1) {
        for (let col = 0; col + width <= cols; col += 1) {
          const candidate: LayoutItem = { id, col, row, colSpan: width, rowSpan: height };
          if (current.layout.items.some((item) => overlaps(item, candidate))) continue;
          commitEdition({
            ...current,
            layout: { ...current.layout, items: [...current.layout.items, candidate] },
          });
          setSelected(id);
          setToolboxSheet(false);
          toast('已放上「' + BLOCK_MAP[id].label + '」', '拖动可以换位置，面板里能微调', 'good');
          return;
        }
      }
      toast('纸面上没有这么大的空位了', '先挪一挪或者删掉一块再放', 'bad');
    },
    [commitEdition, toast],
  );

  /** 只改几何：位置/尺寸都走这里，天然保证坐标合法（12×24 内、按最小块兜底） */
  const patchItem = useCallback(
    (id: PhotoBlockId, patch: Partial<Pick<LayoutItem, 'col' | 'row' | 'colSpan' | 'rowSpan'>>) => {
      const current = editionRef.current;
      if (!current) return;
      const base = current.layout.items.find((item) => item.id === id);
      if (!base) return;
      const next = clampItem({ ...base, ...patch }, current.layout);
      if (next.col === base.col && next.row === base.row && next.colSpan === base.colSpan && next.rowSpan === base.rowSpan) {
        return;
      }
      if (current.layout.items.some((other) => other.id !== id && overlaps(other, next))) {
        toast('这一格被别的积木占了', '先把挡着的挪开，或者缩小尺寸', 'bad');
        return;
      }
      commitEdition({
        ...current,
        layout: {
          ...current.layout,
          items: current.layout.items.map((item) => (item.id === id ? next : item)),
        },
      });
    },
    [commitEdition, toast],
  );

  const removeBlock = useCallback(
    (id: PhotoBlockId) => {
      const current = editionRef.current;
      if (!current) return;
      if (current.layout.items.length <= 1) {
        toast('至少留一块', '整页空着导出也没有意义', 'bad');
        return;
      }
      commitEdition({
        ...current,
        layout: {
          ...current.layout,
          items: current.layout.items.filter((item) => item.id !== id),
        },
      });
      setSelected(null);
      toast('已移除「' + BLOCK_MAP[id].label + '」');
    },
    [commitEdition, toast],
  );

  /** 拖拽落点：夹进画布、撞到别的积木就不动（不弹提示，拖动时频繁弹很吵） */
  const handleDragItem = useCallback(
    (id: PhotoBlockId, col: number, row: number) => {
      const current = editionRef.current;
      if (!current) return;
      const base = current.layout.items.find((item) => item.id === id);
      if (!base) return;
      const next = clampItem({ ...base, col, row }, current.layout);
      if (next.col === base.col && next.row === base.row) return;
      if (current.layout.items.some((other) => other.id !== id && overlaps(other, next))) return;
      commitEdition(
        {
          ...current,
          layout: {
            ...current.layout,
            items: current.layout.items.map((item) => (item.id === id ? next : item)),
          },
        },
        false,
      );
    },
    [commitEdition],
  );

  const handleDragStart = useCallback(() => {
    const current = editionRef.current;
    if (current) pushHistory(current);
  }, [pushHistory]);

  /** 复制：每类积木一页只放一块，复制一块没有意义，所以复制的是整页版式到另一种格式 */
  const copyLayoutTo = useCallback(
    (target: EditionFormat) => {
      const current = editionRef.current;
      const settings = settingsRef.current;
      if (!current || !settings) return;
      const targetEdition: BookEdition = {
        ...resolveEdition(settings, target),
        layout: { ...current.layout, items: current.layout.items.map((item) => ({ ...item })) },
      };
      persist(applyEdition(settings, target, targetEdition));
      setCopySheet(false);
      toast(
        '已复制到 ' + FORMAT_LABEL[target],
        target === 'word' ? 'Word 之前跟的是 PDF 那份，现在起有自己的版面了' : '切过去就是这套摆法',
        'good',
      );
    },
    [persist, toast],
  );

  const patchPageSettings = useCallback(
    (patch: Partial<ExportSettings>) => {
      const base = settingsRef.current;
      const current = editionRef.current;
      if (!base || !current) return;
      persist(applyEdition({ ...base, ...patch }, formatRef.current, { ...current }));
    },
    [persist],
  );

  const applyEditionId = useCallback(
    (id: EditionId) => {
      const current = editionRef.current;
      if (!current) return;
      const next = applyEditionPreset(current, id, true, formatRef.current);
      commitEdition(next);
      setEditionSelect(false);
      toast('版式气质换成「' + next.edition + '」', '只改字号、留白和照片占比，块的摆法不动', 'good');
    },
    [commitEdition, toast],
  );

  const goPage = useCallback(
    (delta: number) => {
      const nextIndex = Math.min(pages.length - 1, Math.max(0, pageIndex + delta));
      setPageKey(pages[nextIndex].key);
      setSelected(null);
    },
    [pageIndex, pages],
  );

  // 返回键先关最上层：弹层开着的时候不要退页面（原来按返回会直接把排版台关掉，
  // 编辑到一半的版面还没保存，这就是「不知道该怎么返回」的一部分）。
  // 必须放在下面两个提前 return 之前，否则 loading/空态与正常态之间 hook 数量不一致。
  useMobileBack(
    () => {
      if (planToDelete) {
        setPlanToDelete(null);
        return true;
      }
      if (copySheet) {
        setCopySheet(false);
        return true;
      }
      if (editionSelect) {
        setEditionSelect(false);
        return true;
      }
      if (previewOpen) {
        setPreviewOpen(false);
        return true;
      }
      if (pageSheet) {
        setPageSheet(false);
        return true;
      }
      if (toolboxSheet) {
        setToolboxSheet(false);
        return true;
      }
      if (presetSheet) {
        setPresetSheet(false);
        return true;
      }
      if (selected) {
        setSelected(null);
        return true;
      }
      return false;
    },
    Boolean(planToDelete || copySheet || editionSelect || previewOpen || pageSheet || toolboxSheet || presetSheet || selected),
  );

  /* ------------------------------------------------------------------ 视图 */

  if (loading) {
    return (
      <div className="m-app-frame flex items-center justify-center">
        <Spinner />
      </div>
    );
  }

  if (!edition || !settings) {
    return (
      <div className="m-app-frame flex flex-col">
        <MobileHeader back title="排版台" />
        <EmptyState
          icon={<Icon.layout size={30} />}
          title="打不开这一页"
          description="项目可能已删除，或者本地数据还没准备好。"
          action={
            <Button variant="primary" onClick={() => navigate(ROUTES.projects)}>
              回到项目
            </Button>
          }
        />
      </div>
    );
  }

  const saveText =
    saveState === 'saving' ? '保存中…' : saveState === 'saved' ? '已自动保存' : '改动会存进项目';

  return (
    <div className="m-app-frame flex flex-col">
      <MobileHeader
        back={() => {
          flushPending();
          goBack(navigate, `/studio/${projectId}`);
        }}
        title="排版台"
        subtitle={projectName ? `${projectName} · ${layoutName}` : layoutName}
        actions={
          <>
            <IconButton
              label="撤销"
              onClick={undo}
              disabled={historyDepth === 0}
              tone={historyDepth > 0 ? 'copper' : 'muted'}
            >
              <Icon.restore size={20} />
            </IconButton>
            <IconButton
              label="预览"
              onClick={() => setPreviewOpen(true)}
              tone={pageKey === 'photo' ? 'ink' : 'muted'}
            >
              <Icon.eye size={20} />
            </IconButton>
          </>
        }
      />

      <main className="m-page-in flex-1 px-4 pb-2">
        {/* 格式：三套版面各自独立保存 */}
        <div className="pt-3">
          <Segmented<EditionFormat>
            value={format}
            options={[
              { value: 'pdf', label: 'PDF' },
              { value: 'word', label: 'Word' },
              { value: 'ppt', label: 'PPT' },
            ]}
            onChange={(next) => {
              if (next === format) return;
              setFormat(next);
              setPageKey('photo');
            }}
          />
        </div>

        {/* 版式预设：横向 chip，点一下即套用 */}
        <div className="m-scroll-x mt-2.5 flex gap-1.5 overflow-x-auto pb-1">
          {presets.map((preset) => (
            <Chip
              key={preset.id}
              active={activePreset?.id === preset.id}
              tone={activePreset?.id === preset.id ? 'copper' : 'neutral'}
              onClick={() => applyPreset(preset.id)}
            >
              {preset.name}
            </Chip>
          ))}
        </div>

        {/* 页码切换：封面 / 总览 / 章节页 / 照片页 */}
        <div
          className="mt-2 flex items-center gap-1 rounded-[var(--m-r-sm)] px-1"
          style={{ background: 'var(--m-surface-2)' }}
        >
          <button
            type="button"
            aria-label="上一页"
            onClick={() => goPage(-1)}
            disabled={pageIndex === 0}
            className="m-press flex h-11 w-11 items-center justify-center"
            style={{ color: pageIndex === 0 ? 'var(--m-ink-3)' : 'var(--m-ink)' }}
          >
            <span style={{ display: 'inline-block', transform: 'rotate(180deg)' }}>
              <Icon.chevronRight size={18} />
            </span>
          </button>
          <div className="min-w-0 flex-1 text-center">
            <div className="truncate text-[13px] font-medium" style={{ color: 'var(--m-ink)' }}>
              {activePage.label}
              <span className="m-num ml-1.5 text-[11px]" style={{ color: 'var(--m-ink-3)' }}>
                {pageIndex + 1}/{pages.length}
              </span>
            </div>
            <div className="truncate text-[10.5px]" style={{ color: 'var(--m-ink-3)' }}>
              {activePage.hint}
            </div>
          </div>
          <button
            type="button"
            aria-label="下一页"
            onClick={() => goPage(1)}
            disabled={pageIndex >= pages.length - 1}
            className="m-press flex h-11 w-11 items-center justify-center"
            style={{ color: pageIndex >= pages.length - 1 ? 'var(--m-ink-3)' : 'var(--m-ink)' }}
          >
            <Icon.chevronRight size={18} />
          </button>
        </div>

        {/* 画布 / 静态页 */}
        <div className="mt-3 flex justify-center">
          {pageKey === 'photo' ? (
            <StudioCanvas
              layout={edition.layout}
              aspect={aspect}
              width={canvasWidth}
              analysis={sample?.analysis}
              imageUrl={imageUrl}
              index={sampleIndex}
              selected={selected}
              interactive
              onPick={setSelected}
              onDragStart={handleDragStart}
              onDragItem={handleDragItem}
            />
          ) : pageKey === 'cover' ? (
            <CoverPreview
              edition={edition}
              title={sample?.analysis?.title || projectName || '未命名项目'}
              imageUrl={imageUrl}
              aspect={aspect}
              width={canvasWidth}
            />
          ) : pageKey === 'overview' ? (
            <OverviewPreview
              edition={edition}
              count={photos.length}
              width={canvasWidth}
              aspect={aspect}
            />
          ) : (
            <ChapterPreview chapters={chapters} width={canvasWidth} aspect={aspect} />
          )}
        </div>

        {/* 状态条：尺寸、格数、保存状态 */}
        <div className="mt-2 flex items-center justify-center gap-x-3 gap-y-1 text-center text-[11px]">
          <span className="m-num" style={{ color: 'var(--m-ink-3)' }}>
            {content.w.toFixed(1)} × {content.h.toFixed(1)} cm · {edition.layout.cols}×
            {edition.layout.rows} 格
          </span>
          <span style={{ color: saveState === 'saved' ? 'var(--m-good)' : 'var(--m-ink-3)' }}>
            {saveText}
          </span>
        </div>

        {/* 选中积木的坐标提示：桌面版这个角标挂在块上，手机上会糊，挪到画布下面 */}
        <div className="mt-1 text-center text-[11px]" style={{ color: 'var(--m-ink-3)' }}>
          {pageKey !== 'photo'
            ? '这一页由版式和书本数据自动生成，改的是「这一页」里的设置'
            : activeItem
              ? `选中「${BLOCK_MAP[activeItem.id].label}」· 第 ${activeItem.col + 1} 列 · 第 ${activeItem.row + 1} 行 · ${activeItem.colSpan}×${activeItem.rowSpan}`
              : '点积木选中，拖动可粗调位置；点空白取消选中'}
        </div>
      </main>

      {/* 底部操作条：三个入口，替代桌面右栏 */}
      <div
        className="m-glass sticky bottom-0 z-20 mt-2 flex items-center gap-1 px-3"
        style={{
          background: 'var(--m-bg-a92)',
          borderTop: '1px solid var(--m-line)',
          paddingBottom: 6,
          paddingTop: 6,
        }}
      >
        <BarButton
          icon={<Icon.layout size={20} />}
          label="版式"
          active={presetSheet}
          onClick={() => setPresetSheet(true)}
        />
        <BarButton
          icon={<Icon.grid size={20} />}
          label="积木"
          active={toolboxSheet}
          onClick={() => setToolboxSheet(true)}
        />
        <BarButton
          icon={<Icon.settings size={20} />}
          label="这一页"
          active={pageSheet}
          onClick={() => setPageSheet(true)}
        />
      </div>
      <PageBottom extra={4} />

      {/* ---------------------------------------------------------- 版式与方案库 */}
      <Sheet
        open={presetSheet}
        onClose={() => setPresetSheet(false)}
        title="版式与方案库"
        subtitle={
          format === 'ppt'
            ? 'PPT 用 16:9 的横版版式；点一下即刻套到当前页'
            : '点一下即刻套到当前页，再按「存为方案」可以跨项目复用'
        }
      >
        <div className="pb-4">
          <div className="m-eyebrow mb-1.5">内置模板</div>
          <div className="flex flex-col gap-1.5">
            {presets.map((preset) => {
              const active = activePreset?.id === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset.id)}
                  className="m-press flex items-start gap-2 p-2.5 text-left"
                  style={{
                    borderRadius: 'var(--m-r-sm)',
                    border: `1px solid ${active ? 'var(--m-copper)' : 'var(--m-line)'}`,
                    background: active ? 'var(--m-copper-soft)' : 'var(--m-surface)',
                  }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[14px] font-medium" style={{ color: 'var(--m-ink)' }}>
                        {preset.name}
                      </span>
                      <span className="m-num text-[10.5px]" style={{ color: 'var(--m-ink-3)' }}>
                        {preset.layout.items.length} 块
                      </span>
                      {active && <Icon.check size={14} color="var(--m-copper)" />}
                    </div>
                    <div
                      className="mt-0.5 text-[11.5px] leading-snug"
                      style={{ color: 'var(--m-ink-3)' }}
                    >
                      {preset.hint}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="m-eyebrow mb-1.5 mt-4 flex items-center justify-between">
            <span>我存的</span>
            <span className="m-num" style={{ color: 'var(--m-ink-3)' }}>
              {layouts.length}/30
            </span>
          </div>
          {layouts.length === 0 ? (
            <div
              className="px-3 py-3 text-[11.5px] leading-relaxed"
              style={{
                borderRadius: 'var(--m-r-sm)',
                border: '1px dashed var(--m-line-strong)',
                color: 'var(--m-ink-3)',
              }}
            >
              摆好一套，下面起个名字存起来 —— 换项目、换册子都能一键套用
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              {layouts.map((row) => {
                const active = activeSaved?.id === row.id;
                return (
                  <div
                    key={row.id}
                    className="flex items-center gap-1 p-1.5"
                    style={{
                      borderRadius: 'var(--m-r-sm)',
                      border: `1px solid ${active ? 'var(--m-copper)' : 'var(--m-line)'}`,
                      background: active ? 'var(--m-copper-soft)' : 'var(--m-surface)',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => applySavedPlan(row)}
                      className="m-press min-w-0 flex-1 px-1.5 py-1 text-left"
                    >
                      <div className="truncate text-[13.5px]" style={{ color: 'var(--m-ink)' }}>
                        {row.name}
                      </div>
                      <div className="m-num text-[10.5px]" style={{ color: 'var(--m-ink-3)' }}>
                        {row.layout.items.length} 块 · {row.layout.cols}×{row.layout.rows}
                      </div>
                    </button>
                    <IconButton label="删除方案" size={44} tone="muted" onClick={() => setPlanToDelete(row)}>
                      <Icon.trash size={18} />
                    </IconButton>
                  </div>
                );
              })}
            </div>
          )}

          <div className="mt-3">
            <TextField
              value={planName}
              onChange={setPlanName}
              placeholder={suggestLayoutName(edition.layout)}
              label="方案名字"
              maxLength={24}
            />
            <div className="mt-2 flex gap-2">
              <Button variant="primary" block loading={busyPlan} onClick={() => void handleSavePlan()}>
                存为方案
              </Button>
              <Button variant="secondary" onClick={() => setCopySheet(true)}>
                复制到其它格式
              </Button>
            </div>
          </div>
        </div>
      </Sheet>

      {/* ------------------------------------------------------------- 积木工具箱 */}
      <Sheet
        open={toolboxSheet}
        onClose={() => setToolboxSheet(false)}
        title="积木"
        subtitle={`${edition.layout.items.length}/${BLOCKS.length} 块在纸上 · 点已有的一下就能选中`}
      >
        <div className="pb-4">
          {toolboxBlocks().map((group) => (
            <div key={group.group} className="mb-3">
              <div className="m-eyebrow mb-1.5">{group.group}</div>
              <div className="flex flex-col gap-1">
                {group.items.map((block) => {
                  const onPage = edition.layout.items.some((item) => item.id === block.id);
                  return (
                    <button
                      key={block.id}
                      type="button"
                      onClick={() => addBlock(block.id)}
                      className="m-press flex items-center gap-2 p-2.5 text-left"
                      style={{
                        borderRadius: 'var(--m-r-sm)',
                        border: `1px solid ${onPage ? 'var(--m-copper)' : 'var(--m-line)'}`,
                        background: onPage ? 'var(--m-copper-soft)' : 'var(--m-surface)',
                      }}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-[13.5px] font-medium" style={{ color: 'var(--m-ink)' }}>
                          {block.label}
                        </div>
                        <div className="text-[11px] leading-snug" style={{ color: 'var(--m-ink-3)' }}>
                          {block.hint}
                        </div>
                      </div>
                      <span className="m-num shrink-0 text-[11px]" style={{ color: onPage ? 'var(--m-copper-ink)' : 'var(--m-ink-3)' }}>
                        {onPage ? '在纸上' : '+ 放上'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          {photos.length === 0 && (
            <div className="text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
              这个项目还没有照片：版式可以先摆，导出时按第一张照片的位置取图。
            </div>
          )}
        </div>
      </Sheet>

      {/* ------------------------------------------------------- 选中积木的属性 */}
      <Sheet
        open={activeItem !== null}
        onClose={() => setSelected(null)}
        title={activeItem ? BLOCK_MAP[activeItem.id].label : '积木'}
        subtitle={
          activeItem
            ? `${BLOCK_MAP[activeItem.id].hint} · 第 ${activeItem.col + 1} 列 · 第 ${activeItem.row + 1} 行`
            : undefined
        }
        footer={
          activeItem ? (
            // 四个按钮在 390px 里排一行会被挤成两个字的宽度，拆成两行更好点
            <div className="grid grid-cols-2 gap-2">
              <Button variant="secondary" block onClick={() => patchItem(activeItem.id, { row: activeItem.row - 1 })}>
                上移一格
              </Button>
              <Button variant="secondary" block onClick={() => patchItem(activeItem.id, { row: activeItem.row + 1 })}>
                下移一格
              </Button>
              <Button
                variant="secondary"
                block
                onClick={() => {
                  setSelected(null);
                  setCopySheet(true);
                }}
              >
                复制到其它格式
              </Button>
              <Button variant="danger" block onClick={() => removeBlock(activeItem.id)}>
                删除这块
              </Button>
            </div>
          ) : undefined
        }
      >
        {activeItem && (
          <div className="pb-2">
            <div className="m-eyebrow mb-1">位置（吸附到整格）</div>
            <Counter
              label="列"
              value={activeItem.col + 1}
              unit={`/ ${edition.layout.cols}`}
              onDelta={(delta) => patchItem(activeItem.id, { col: activeItem.col + delta })}
            />
            <Counter
              label="行"
              value={activeItem.row + 1}
              unit={`/ ${edition.layout.rows}`}
              onDelta={(delta) => patchItem(activeItem.id, { row: activeItem.row + delta })}
            />

            <div className="m-eyebrow mb-1 mt-3">尺寸</div>
            <Counter
              label="宽"
              value={activeItem.colSpan}
              unit="格"
              onDelta={(delta) => patchItem(activeItem.id, { colSpan: activeItem.colSpan + delta })}
            />
            <Counter
              label="高"
              value={activeItem.rowSpan}
              unit="格"
              onDelta={(delta) => patchItem(activeItem.id, { rowSpan: activeItem.rowSpan + delta })}
            />

            <div className="mt-3 text-[11.5px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
              触屏拖拽只能做整格粗调，所以精确到「正好第 3 列」用这里的 + −；
              双指缩放和右下角手柄在手机上很容易误触，改尺寸也走这里。
              字号、行距、对齐这些整页共用的设置，在底部「这一页」里。
            </div>
          </div>
        )}
      </Sheet>

      {/* ------------------------------------------------------------- 这一页设置 */}
      <Sheet
        open={pageSheet}
        onClose={() => setPageSheet(false)}
        title={`这一页 · ${activePage.label}`}
        subtitle="这里的设置按格式各自保存，换格式会跟着换"
      >
        <div className="pb-4">
          {pageKey === 'photo' && (
            <>
              <div
                className="flex items-center justify-between px-0.5 py-2"
                style={{ borderBottom: '1px solid var(--m-line)' }}
              >
                <div>
                  <div className="text-[14px]" style={{ color: 'var(--m-ink)' }}>
                    版式气质
                  </div>
                  <div className="text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
                    只改字号、留白、照片占比，不动块的摆法
                  </div>
                </div>
                <Button size="sm" variant="quiet" onClick={() => setEditionSelect(true)}>
                  {EDITION_PRESETS.find((preset) => preset.id === edition.edition)?.name ?? '画册'}
                </Button>
              </div>

              <div className="pt-2">
                <Slider
                  label="页边距"
                  min={1.2}
                  max={3.2}
                  step={0.1}
                  value={edition.marginCm}
                  format={(value) => `${value.toFixed(1)} cm`}
                  onChange={(next) => commitEdition({ ...edition, marginCm: next }, false)}
                />
              </div>

              <div
                className="mt-1 flex items-center justify-between py-2.5"
                style={{ borderTop: '1px solid var(--m-line)' }}
              >
                <span className="text-[13.5px]" style={{ color: 'var(--m-ink-2)' }}>
                  正文对齐
                </span>
                <div style={{ width: 140 }}>
                  <Segmented<'left' | 'center'>
                    size="sm"
                    value={edition.align}
                    options={[
                      { value: 'left', label: '左对齐' },
                      { value: 'center', label: '居中' },
                    ]}
                    onChange={(next) => commitEdition({ ...edition, align: next }, false)}
                  />
                </div>
              </div>

              <div className="py-2" style={{ borderTop: '1px solid var(--m-line)' }}>
                <Slider
                  label="正文字号"
                  min={0.85}
                  max={1.15}
                  step={0.05}
                  value={edition.scale}
                  format={(value) => `${Math.round(value * 100)}%`}
                  onChange={(next) => commitEdition({ ...edition, scale: next }, false)}
                />
              </div>

              <div
                className="flex items-center justify-between py-2.5"
                style={{ borderTop: '1px solid var(--m-line)' }}
              >
                <span className="text-[13.5px]" style={{ color: 'var(--m-ink-2)' }}>
                  行距
                </span>
                <div style={{ width: 168 }}>
                  <Segmented<'1.4' | '1.6' | '1.8'>
                    size="sm"
                    value={String(settings.lineSpacing ?? 1.6) as '1.4' | '1.6' | '1.8'}
                    options={[
                      { value: '1.4', label: '1.4' },
                      { value: '1.6', label: '1.6' },
                      { value: '1.8', label: '1.8' },
                    ]}
                    onChange={(next) =>
                      patchPageSettings({ lineSpacing: Number(next) as 1.4 | 1.6 | 1.8 })
                    }
                  />
                </div>
              </div>

              <div className="py-2" style={{ borderTop: '1px solid var(--m-line)' }}>
                <Slider
                  label="图片圆角"
                  min={0}
                  max={12}
                  step={1}
                  value={settings.photoRadius ?? 4}
                  format={(value) => `${value} px`}
                  onChange={(next) => patchPageSettings({ photoRadius: next })}
                />
              </div>

              <div
                className="flex items-center justify-between py-2.5"
                style={{ borderTop: '1px solid var(--m-line)' }}
              >
                <div>
                  <div className="text-[13.5px]" style={{ color: 'var(--m-ink-2)' }}>
                    页码
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--m-ink-3)' }}>
                    页脚印小号页码
                  </div>
                </div>
                <Toggle
                  label="页码"
                  checked={edition.folio}
                  onChange={(next) => commitEdition({ ...edition, folio: next }, false)}
                />
              </div>

              <div
                className="flex items-center justify-between py-2.5"
                style={{ borderTop: '1px solid var(--m-line)' }}
              >
                <div>
                  <div className="text-[13.5px]" style={{ color: 'var(--m-ink-2)' }}>
                    页码编号方式
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--m-ink-3)' }}>
                    画册从封面起算，取消则从第一页起算
                  </div>
                </div>
                <div style={{ width: 140 }}>
                  <Segmented<'book' | 'none'>
                    size="sm"
                    value={edition.numbering}
                    options={[
                      { value: 'book', label: '整本' },
                      { value: 'none', label: '不编号' },
                    ]}
                    onChange={(next) => commitEdition({ ...edition, numbering: next }, false)}
                  />
                </div>
              </div>

              <div className="mt-3 flex gap-2">
                <Button variant="secondary" block onClick={() => setToolboxSheet(true)}>
                  加 / 删积木
                </Button>
                <Button variant="secondary" block onClick={() => setCopySheet(true)}>
                  复制到其它格式
                </Button>
              </div>
            </>
          )}

          {pageKey === 'cover' && (
            <>
              <div className="m-eyebrow mb-1.5">封面样式</div>
              <Segmented<'full' | 'framed' | 'text'>
                value={edition.cover.style}
                options={[
                  { value: 'full', label: '满版' },
                  { value: 'framed', label: '留白' },
                  { value: 'text', label: '纯文字' },
                ]}
                onChange={(next) => commitEdition({ ...edition, cover: { ...edition.cover, style: next } }, false)}
              />
              <div className="mt-3">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[13.5px]" style={{ color: 'var(--m-ink-2)' }}>
                    标题对齐
                  </span>
                  <div style={{ width: 150 }}>
                    <Segmented<'left' | 'center'>
                      size="sm"
                      value={edition.cover.titleAlign}
                      options={[
                        { value: 'left', label: '左' },
                        { value: 'center', label: '居中' },
                      ]}
                      onChange={(next) =>
                        commitEdition(
                          { ...edition, cover: { ...edition.cover, titleAlign: next } },
                          false,
                        )
                      }
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between py-2">
                  <div>
                    <div className="text-[13.5px]" style={{ color: 'var(--m-ink-2)' }}>
                      显示项目信息
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--m-ink-3)' }}>
                      标题下面那行小字
                    </div>
                  </div>
                  <Toggle
                    label="显示项目信息"
                    checked={edition.cover.showMeta}
                    onChange={(next) =>
                      commitEdition(
                        { ...edition, cover: { ...edition.cover, showMeta: next } },
                        false,
                      )
                    }
                  />
                </div>
              </div>
              <div className="mt-2 text-[11.5px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
                封面不带积木网格：标题取自项目名和第一张照片的分析结果，导出时按纸张重排。
              </div>
            </>
          )}

          {pageKey === 'overview' && (
            <>
              <div className="flex items-center justify-between py-2">
                <span className="text-[13.5px]" style={{ color: 'var(--m-ink-2)' }}>
                  每行几张
                </span>
                <div style={{ width: 180 }}>
                  <Segmented<'2' | '3' | '4' | '5'>
                    size="sm"
                    value={String(edition.overview.columns) as '2' | '3' | '4' | '5'}
                    options={[
                      { value: '2', label: '2' },
                      { value: '3', label: '3' },
                      { value: '4', label: '4' },
                      { value: '5', label: '5' },
                    ]}
                    onChange={(next) =>
                      commitEdition(
                        {
                          ...edition,
                          overview: {
                            ...edition.overview,
                            columns: Number(next) as 2 | 3 | 4 | 5,
                          },
                        },
                        false,
                      )
                    }
                  />
                </div>
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="text-[13.5px]" style={{ color: 'var(--m-ink-2)' }}>
                  小图裁切填满
                </span>
                <Toggle
                  label="小图裁切填满"
                  checked={edition.overview.crop}
                  onChange={(next) =>
                    commitEdition(
                      { ...edition, overview: { ...edition.overview, crop: next } },
                      false,
                    )
                  }
                />
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="text-[13.5px]" style={{ color: 'var(--m-ink-2)' }}>
                  页首标题
                </span>
                <div style={{ width: 190 }}>
                  <Segmented<'contents' | 'index' | 'none'>
                    size="sm"
                    value={edition.overview.heading}
                    options={[
                      { value: 'contents', label: '目录' },
                      { value: 'index', label: '索引' },
                      { value: 'none', label: '不要' },
                    ]}
                    onChange={(next) =>
                      commitEdition(
                        { ...edition, overview: { ...edition.overview, heading: next } },
                        false,
                      )
                    }
                  />
                </div>
              </div>
            </>
          )}

          {pageKey === 'chapter' && (
            <div className="text-[12.5px] leading-relaxed" style={{ color: 'var(--m-ink-2)' }}>
              章节页的标题和题记来自「编排成书」里分的章节，这里不重复放一份输入框。
              目前共 {chapters.length} 章、{photos.length} 张照片，
              导出时会自动排成 1 页封面 + 1 页总览 + {chapters.length} 页章节 + 照片页。
              <div className="mt-2">
                <Button variant="secondary" block onClick={() => navigate(ROUTES.book)}>
                  去编排成书
                </Button>
              </div>
            </div>
          )}
        </div>
      </Sheet>

      {/* --------------------------------------------------------------- 预览 */}
      <Sheet
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        title="预览"
        subtitle={`${FORMAT_LABEL[format]} · ${content.w.toFixed(1)} × ${content.h.toFixed(1)} cm`}
        full
      >
        <div className="flex h-full flex-col items-center justify-start gap-3 pb-4">
          <div className="flex gap-1.5">
            {pages.map((page) => (
              <Chip
                key={page.key}
                active={page.key === pageKey}
                tone={page.key === pageKey ? 'copper' : 'neutral'}
                onClick={() => setPageKey(page.key)}
              >
                {page.label}
              </Chip>
            ))}
          </div>
          {pageKey === 'photo' ? (
            <StudioCanvas
              layout={edition.layout}
              aspect={aspect}
              width={previewWidth}
              analysis={sample?.analysis}
              imageUrl={imageUrl}
              index={sampleIndex}
              selected={null}
              interactive={false}
            />
          ) : pageKey === 'cover' ? (
            <CoverPreview
              edition={edition}
              title={sample?.analysis?.title || projectName || '未命名项目'}
              imageUrl={imageUrl}
              aspect={aspect}
              width={previewWidth}
            />
          ) : pageKey === 'overview' ? (
            <OverviewPreview edition={edition} count={photos.length} width={previewWidth} aspect={aspect} />
          ) : (
            <ChapterPreview chapters={chapters} width={previewWidth} aspect={aspect} />
          )}
          <div className="px-4 text-center text-[11.5px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
            这是按屏幕放大的样子，导出时按纸面厘米重排，字会比这里清楚。
          </div>
          <Button variant="secondary" onClick={() => setPreviewOpen(false)}>
            回到画布
          </Button>
        </div>
      </Sheet>

      {/* --------------------------------------------------------- 版式气质选择 */}
      <SelectSheet<EditionId>
        open={editionSelect}
        title="版式气质"
        value={edition.edition}
        options={EDITION_PRESETS.map((preset) => ({
          value: preset.id,
          label: preset.name,
          hint: preset.hint,
        }))}
        onSelect={applyEditionId}
        onClose={() => setEditionSelect(false)}
      />

      {/* ------------------------------------------------------ 复制到其它格式 */}
      <Sheet
        open={copySheet}
        onClose={() => setCopySheet(false)}
        title="复制到其它格式"
        subtitle="三种格式的版面各自保存，这一下把当前这页的摆法推过去"
      >
        <div className="flex flex-col gap-2 pb-4">
          {(['pdf', 'word', 'ppt'] as const)
            .filter((item) => item !== format)
            .map((item) => (
              <Button key={item} variant="secondary" block onClick={() => copyLayoutTo(item)}>
                复制到 {FORMAT_LABEL[item]}
              </Button>
            ))}
          <div className="mt-1 text-[11.5px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
            Word 在没单独存过版面时跟 PDF 走；复制过去之后它就有自己的一份了，
            之后改 Word 不会再影响 PDF。
          </div>
        </div>
      </Sheet>

      <ConfirmDialog
        open={planToDelete !== null}
        title="删除这套方案？"
        description={planToDelete ? `「${planToDelete.name}」会从方案库里消失，项目里的版面不受影响。` : undefined}
        confirmLabel="删除"
        danger
        onConfirm={() => void handleRemovePlan()}
        onCancel={() => setPlanToDelete(null)}
      />
    </div>
  );
}
