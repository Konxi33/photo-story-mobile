// 照片：把「找得到」和「看得清」放进同一屏。
//
// 电脑版的照片墙是可自由拖动的无限画布，网格靠悬停才显示标题，相册按天分节。
// 手机上没有悬停，拖动画布又和系统手势返回打架，所以重做成三档视图：
//   照片墙 = CSS columns 瀑布流（砖高按原图比例，列数可调）；
//   网格   = 等高方块，3/4/5 列可调，用来快速扫一遍；
//   相册   = 按项目分组、每组一行横向滑动，换项目看时不丢上下文。
// 多选靠长按进入（桌面版靠悬停出现的勾选框），选中后底部浮出操作条；
// 这一页的写操作有两个：改选片状态 updateMany(ids, { selected })、
// 批量删到回收站 softDelete(ids)（8 秒内可撤销，之后还能在「回收站」里找回）。
// 大图预览只读：桌面版预览也没有编辑，两端保持同一口径。

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { PhotoRepository, ProjectRepository } from '@/core/lib/db';
import type { Photo } from '@/core/types/domain';
import { MobileHeader, PageBottom } from '@/mobile/shell/app-frame';
import { Button, EmptyState, IconButton, Segmented, Sheet, Spinner, useDebounced, useLongPress, useToast } from '@/mobile/ui';
import { Icon } from '@/mobile/ui/icons';
import { PhotoTile } from '@/mobile/components/common';
import { registerBackHandler, tapFeedback } from '@/mobile/platform/native';
import { useAssetUrl } from '@/mobile/support/asset-url';

/* ------------------------------------------------------------------ 类型 */

type GalleryView = 'wall' | 'grid' | 'album';
type SortKey = 'added' | 'taken';

const VIEW_KEY = 'ps:gallery-view';
const PAGE_SIZE = 60;

const VIEW_LABEL: Record<GalleryView, string> = {
  wall: '照片墙',
  grid: '网格',
  album: '相册',
};

const SORT_LABEL: Record<SortKey, string> = {
  added: '添加时间',
  taken: '拍摄时间',
};

interface Item {
  photo: Photo;
  projectName: string;
  /** 搜索用的合并串，全部小写 */
  haystack: string;
  /** 排序用的时间戳：拍摄时间优先，读不到回落到添加时间 */
  when: number;
}

/* ------------------------------------------------------------------ 工具 */

/** 字序子序列 + 连续命中加权；-1 表示不匹配（与桌面版同一套打分） */
function fuzzyScore(haystack: string, needle: string): number {
  if (!needle) return 0;
  const direct = haystack.indexOf(needle);
  if (direct >= 0) return 100 + needle.length * 2;

  let score = 0;
  let cursor = 0;
  let streak = 0;
  for (const ch of needle) {
    const found = haystack.indexOf(ch, cursor);
    if (found < 0) return -1;
    streak = found === cursor ? streak + 1 : 0;
    score += 1 + streak * 2;
    cursor = found + 1;
  }
  return score;
}

function readView(): GalleryView {
  try {
    const saved = window.localStorage.getItem(VIEW_KEY);
    if (saved === 'wall' || saved === 'grid' || saved === 'album') return saved;
  } catch {
    // 隐私模式拿不到 localStorage，用默认视图
  }
  return 'wall';
}

/** 瀑布流砖高按原图比例走，但夹在 0.62–1.5 之间，避免极端长条把一列拉垮 */
function tileAspect(photo: Photo): string {
  if (photo.width > 0 && photo.height > 0) {
    const ratio = Math.min(1.5, Math.max(0.62, photo.width / photo.height));
    return `1 / ${ratio.toFixed(3)}`;
  }
  return '3 / 4';
}

/** EXIF 压成一行：焦段 · 光圈 · 快门 · 感光度，缺哪项就少哪项 */
function exifLine(photo: Photo): string {
  const exif = photo.exif;
  const parts: string[] = [];
  const focal = exif?.focal35 ?? exif?.focal;
  if (typeof focal === 'number' && focal > 0) parts.push(`${Math.round(focal)}mm`);
  if (typeof exif?.aperture === 'number' && exif.aperture > 0) {
    parts.push(`f/${exif.aperture.toFixed(1).replace(/\.0$/, '')}`);
  }
  if (typeof exif?.shutter === 'number' && exif.shutter > 0) {
    parts.push(exif.shutter >= 1 ? `${exif.shutter.toFixed(1)}s` : `1/${Math.round(1 / exif.shutter)}s`);
  }
  if (typeof exif?.iso === 'number' && exif.iso > 0) parts.push(`ISO ${exif.iso}`);
  if (parts.length === 0) {
    const body = [exif?.make, exif?.model].filter(Boolean).join(' ');
    if (body.trim()) parts.push(body.trim());
  }
  return parts.join(' · ');
}

/* ------------------------------------------------------------------ 页面 */

export function GalleryPage() {
  const toast = useToast();

  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<Item[]>([]);
  const [view, setView] = useState<GalleryView>(readView);
  const [gridColumns, setGridColumns] = useState<3 | 4 | 5>(3);
  const [wallColumns, setWallColumns] = useState<2 | 3>(2);
  const [sortKey, setSortKey] = useState<SortKey>('added');
  const [desc, setDesc] = useState(true);

  const [searchOpen, setSearchOpen] = useState(false);
  const [keyword, setKeyword] = useState('');
  const debouncedKeyword = useDebounced(keyword, 200);

  const [sheetOpen, setSheetOpen] = useState(false);

  const [selectMode, setSelectMode] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [saving, setSaving] = useState(false);
  const [undo, setUndo] = useState<{ ids: string[]; label: string } | null>(null);
  const undoIdsRef = useRef<string[]>([]);

  const [viewerIndex, setViewerIndex] = useState<number | null>(null);

  const [limit, setLimit] = useState(PAGE_SIZE);
  const sentinelRef = useRef<HTMLButtonElement | null>(null);
  /** 长按刚触发时，浏览器随后还会补一个 click：用时间戳吞掉它，避免又反选一次 */
  const suppressClickUntil = useRef(0);

  const load = useCallback(async () => {
    try {
      const [photos, projects] = await Promise.all([PhotoRepository.listAll(), ProjectRepository.list()]);
      const nameById = new Map(projects.map((project) => [project.id, project.name]));
      const rows: Item[] = photos
        .filter((photo) => !photo.deletedAt)
        .map((photo) => {
          const analysis = photo.analysis;
          const projectName = nameById.get(photo.projectId) ?? '';
          const haystack = [
            analysis?.title ?? '',
            photo.fileName,
            projectName,
            ...(analysis?.tags ?? []),
            analysis?.mood ?? '',
          ]
            .join(' ')
            .toLowerCase();
          return { photo, projectName, haystack, when: photo.takenAt ?? photo.createdAt };
        });
      setItems(rows);
    } catch (error) {
      toast('读取照片失败', (error as Error).message, 'bad');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
    const listener = (): void => void load();
    window.addEventListener('ps:photos-changed', listener);
    return () => window.removeEventListener('ps:photos-changed', listener);
  }, [load]);

  const changeView = useCallback((next: GalleryView) => {
    setView(next);
    try {
      window.localStorage.setItem(VIEW_KEY, next);
    } catch {
      // 存不上不影响本次浏览
    }
  }, []);

  /* ---------------------------------------------------------------- 过滤排序 */

  const visible = useMemo(() => {
    const terms = debouncedKeyword.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const list = terms.length === 0
      ? items
      : items.filter((item) => terms.every((term) => fuzzyScore(item.haystack, term) > 0));

    const sorted = [...list].sort((a, b) =>
      sortKey === 'taken' ? a.when - b.when : a.photo.createdAt - b.photo.createdAt,
    );
    return desc ? sorted.reverse() : sorted;
  }, [items, debouncedKeyword, sortKey, desc]);

  // 搜索/排序一变就从第一页重新看起
  useEffect(() => {
    setLimit(PAGE_SIZE);
  }, [debouncedKeyword, sortKey, desc]);

  const shown = useMemo(() => visible.slice(0, limit), [visible, limit]);
  const remains = visible.length - shown.length;

  // 触底自动加一页；按钮同时是哨兵，手指点它也能加
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || remains <= 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setLimit((prev) => prev + PAGE_SIZE);
        }
      },
      { rootMargin: '240px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [remains]);

  const projectCount = useMemo(
    () => new Set(items.map((item) => item.photo.projectId)).size,
    [items],
  );

  const albumGroups = useMemo(() => {
    const groups: Array<{ id: string; name: string; count: number; items: Item[] }> = [];
    const seat = new Map<string, number>();
    for (const item of visible) {
      const key = item.photo.projectId;
      const found = seat.get(key);
      if (found === undefined) {
        seat.set(key, groups.length);
        groups.push({
          id: key,
          name: item.projectName || '未命名项目',
          count: 1,
          items: [item],
        });
      } else {
        const group = groups[found];
        if (group) {
          group.items.push(item);
          group.count += 1;
        }
      }
    }
    return groups;
  }, [visible]);

  /* ---------------------------------------------------------------- 多选 */

  const enterSelect = useCallback((photoId: string) => {
    suppressClickUntil.current = Date.now() + 700;
    setSelectMode(true);
    setPicked(new Set([photoId]));
    void tapFeedback();
  }, []);

  const exitSelect = useCallback(() => {
    setSelectMode(false);
    setPicked(new Set());
  }, []);

  const togglePicked = useCallback((photoId: string) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(photoId)) next.delete(photoId);
      else next.add(photoId);
      return next;
    });
  }, []);

  const pickedPhotos = useMemo(
    () => visible.filter((item) => picked.has(item.photo.id)).map((item) => item.photo),
    [visible, picked],
  );
  const allPickedSelected = pickedPhotos.length > 0 && pickedPhotos.every((photo) => photo.selected);

  const applySelection = useCallback(
    async (selected: boolean) => {
      if (saving) return;
      const ids = pickedPhotos.map((photo) => photo.id);
      if (ids.length === 0) {
        exitSelect();
        return;
      }
      setSaving(true);
      try {
        await PhotoRepository.updateMany(ids, { selected });
        setItems((prev) =>
          prev.map((item) =>
            picked.has(item.photo.id) ? { ...item, photo: { ...item.photo, selected } } : item,
          ),
        );
        toast(selected ? `已加入选片 ${ids.length} 张` : `已取消选片 ${ids.length} 张`, undefined, 'good');
        exitSelect();
      } catch (error) {
        toast('保存选片状态失败', (error as Error).message, 'bad');
      } finally {
        setSaving(false);
      }
    },
    [saving, pickedPhotos, picked, toast, exitSelect],
  );

  /* -------------------------------------------------------------- 批量删除 */

  // 删除和电脑版同一口径：先进回收站（软删），8 秒内可撤销，之后也能在「回收站」找回。
  // 不弹确认框 —— 能撤销的操作用确认框拦反而更烦；真正不可逆的（清空回收站）才确认。
  const deletePicked = useCallback(async () => {
    if (saving) return;
    const ids = pickedPhotos.map((photo) => photo.id);
    if (ids.length === 0) {
      exitSelect();
      return;
    }
    setSaving(true);
    try {
      await PhotoRepository.softDelete(ids);
      const set = new Set(ids);
      setItems((prev) => prev.filter((item) => !set.has(item.photo.id)));
      setUndo({ ids, label: `已把 ${ids.length} 张移到回收站` });
      exitSelect();
    } catch (error) {
      toast('删除失败', (error as Error).message, 'bad');
    } finally {
      setSaving(false);
    }
  }, [saving, pickedPhotos, toast, exitSelect]);

  const undoDelete = useCallback(async () => {
    const ids = undoIdsRef.current;
    setUndo(null);
    undoIdsRef.current = [];
    if (ids.length === 0) return;
    try {
      await PhotoRepository.restore(ids);
      await load();
      toast('已恢复', `找回 ${ids.length} 张`);
    } catch (error) {
      toast('恢复失败', (error as Error).message, 'bad');
    }
  }, [load, toast]);

  // 撤销条 8 秒后自己消失（和项目内工作台一致，手机上没有悬停，必须给明确时限）
  useEffect(() => {
    if (!undo) return;
    undoIdsRef.current = undo.ids;
    const timer = window.setTimeout(() => {
      setUndo(null);
      undoIdsRef.current = [];
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [undo]);

  // 安卓返回键：先退多选，再退预览
  useEffect(() => {
    if (!selectMode) return;
    return registerBackHandler(() => {
      exitSelect();
      return true;
    });
  }, [selectMode, exitSelect]);

  useEffect(() => {
    if (viewerIndex === null) return;
    return registerBackHandler(() => {
      setViewerIndex(null);
      return true;
    });
  }, [viewerIndex]);

  // 搜索框和筛选面板也是「一层」：开着的时候返回键先关它们。
  // （多选和预览的处理器在上面先注册，栈是后进先出，所以它们仍然优先。）
  useEffect(() => {
    if (!searchOpen && !sheetOpen) return;
    return registerBackHandler(() => {
      if (sheetOpen) {
        setSheetOpen(false);
        return true;
      }
      setSearchOpen(false);
      return true;
    });
  }, [searchOpen, sheetOpen]);

  /* ---------------------------------------------------------------- 渲染 */

  const openViewer = useCallback(
    (photoId: string) => {
      if (Date.now() < suppressClickUntil.current) return;
      const index = visible.findIndex((item) => item.photo.id === photoId);
      if (index >= 0) setViewerIndex(index);
    },
    [visible],
  );

  const tile = (item: Item, size: number | 'auto', aspect: string) => (
    <GalleryTile
      key={item.photo.id}
      photo={item.photo}
      size={size}
      aspect={aspect}
      selected={picked.has(item.photo.id)}
      selectMode={selectMode}
      onOpen={() => openViewer(item.photo.id)}
      onToggle={() => {
        if (Date.now() < suppressClickUntil.current) return;
        togglePicked(item.photo.id);
      }}
      onLongPress={() => enterSelect(item.photo.id)}
    />
  );

  return (
    <>
      <MobileHeader
        large
        title="照片"
        subtitle={loading ? '读取中…' : `共 ${items.length} 张 · 来自 ${projectCount} 个项目`}
        actions={
          <>
            <IconButton label="搜索照片" active={searchOpen} onClick={() => setSearchOpen((prev) => !prev)}>
              <Icon.search size={21} />
            </IconButton>
            <IconButton label="视图与排序" active={sheetOpen} onClick={() => setSheetOpen(true)}>
              {view === 'wall' ? <Icon.grid size={21} /> : view === 'grid' ? <Icon.layout size={21} /> : <Icon.image size={21} />}
            </IconButton>
          </>
        }
      />

      {searchOpen && (
        <div className="px-4 pb-2 pt-1">
          <div
            className="flex items-center gap-2 px-3"
            style={{
              height: 44,
              background: 'var(--m-surface)',
              border: '1px solid var(--m-line-strong)',
              borderRadius: 'var(--m-r-sm)',
            }}
          >
            <Icon.search size={17} color="var(--m-ink-3)" />
            <input
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder="标题、文件名、项目名、标签"
              className="w-full bg-transparent text-[15px] outline-none"
              style={{ color: 'var(--m-ink)' }}
              autoFocus
            />
            {keyword && (
              <button type="button" aria-label="清空" onClick={() => setKeyword('')} className="m-press">
                <Icon.close size={16} color="var(--m-ink-3)" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* 工具条：手机上不藏手势，三件事都摆成能点的胶囊 */}
      <div className="m-scroll-x flex items-center gap-2 px-4 py-2">
        <ToolChip
          icon={<Icon.sort size={15} />}
          label={`${SORT_LABEL[sortKey]}${desc ? ' ↓' : ' ↑'}`}
          onClick={() => setSheetOpen(true)}
        />
        <ToolChip
          icon={<Icon.layout size={15} />}
          label={VIEW_LABEL[view]}
          onClick={() => setSheetOpen(true)}
        />
        <ToolChip
          icon={selectMode ? <Icon.check size={15} /> : <Icon.list size={15} />}
          label={selectMode ? '完成' : '选择'}
          active={selectMode}
          onClick={() => (selectMode ? exitSelect() : setSelectMode(true))}
        />
        {debouncedKeyword.trim() && (
          <span className="shrink-0 text-[12px]" style={{ color: 'var(--m-ink-3)' }}>
            {visible.length} 张匹配
          </span>
        )}
      </div>

      <main className="m-page-in">
        {loading ? (
          <div className="flex justify-center py-16">
            <Spinner size={22} />
          </div>
        ) : visible.length === 0 ? (
          <EmptyState
            icon={<Icon.image size={36} />}
            title={debouncedKeyword.trim() ? '没有匹配的照片' : '相册还是空的'}
            description={
              debouncedKeyword.trim()
                ? '换个词试试，或者清空搜索。'
                : '去项目里放一批照片，这里会把所有项目的照片摊在一起看。'
            }
            action={
              debouncedKeyword.trim() ? (
                <Button onClick={() => setKeyword('')}>清空搜索</Button>
              ) : undefined
            }
          />
        ) : view === 'wall' ? (
          <div
            className="px-3"
            style={{ columnCount: wallColumns, columnGap: 8 }}
          >
            {shown.map((item) => (
              <div key={item.photo.id} style={{ breakInside: 'avoid', marginBottom: 8, display: 'block' }}>
                {tile(item, 'auto', tileAspect(item.photo))}
              </div>
            ))}
          </div>
        ) : view === 'grid' ? (
          <div
            className="grid gap-1.5 px-2"
            style={{ gridTemplateColumns: `repeat(${gridColumns}, minmax(0, 1fr))` }}
          >
            {shown.map((item) => tile(item, 'auto', '1 / 1'))}
          </div>
        ) : (
          <div>
            {albumGroups.map((group) => (
              <section key={group.id} className="mb-5">
                <div className="mb-2 flex items-baseline justify-between px-4">
                  <h2 className="m-title truncate text-[15px]" style={{ color: 'var(--m-ink)' }}>
                    {group.name}
                  </h2>
                  <span className="m-num shrink-0 text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
                    {group.count} 张
                  </span>
                </div>
                <div className="m-scroll-x flex gap-2 px-4">
                  {group.items.map((item) => (
                    <div key={item.photo.id} style={{ width: 108, flex: '0 0 auto' }}>
                      {tile(item, 108, '3 / 4')}
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}

        {remains > 0 && (
          <div className="px-4 pt-3">
            <button
              ref={sentinelRef}
              type="button"
              onClick={() => setLimit((prev) => prev + PAGE_SIZE)}
              className="m-press w-full py-3 text-[13px]"
              style={{
                background: 'var(--m-surface)',
                border: '1px solid var(--m-line)',
                borderRadius: 'var(--m-r-sm)',
                color: 'var(--m-ink-2)',
              }}
            >
              还有 {remains} 张，继续加载
            </button>
          </div>
        )}

        <PageBottom extra={selectMode ? 74 : 8} />
      </main>

      {/* 多选操作条：贴在底栏上方，跟着手指的位置走 */}
      {selectMode && (
        <div
          className="fixed inset-x-0 z-40 flex items-center gap-2 px-4 py-2.5"
          style={{
            bottom: 'calc(var(--m-tabbar-h) + var(--m-safe-bottom))',
            background: 'var(--m-surface)',
            borderTop: '1px solid var(--m-line)',
            boxShadow: 'var(--m-shadow-2)',
            animation: 'm-fade-in 160ms var(--m-ease) both',
          }}
        >
          <span className="m-num min-w-0 flex-1 truncate text-[13px]" style={{ color: 'var(--m-ink-2)' }}>
            已选 {picked.size} 张
          </span>
          <Button size="sm" variant="ghost" onClick={exitSelect}>
            取消
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={picked.size === 0}
            onClick={() => void deletePicked()}
          >
            <span style={{ color: 'var(--m-bad)' }}>删除</span>
          </Button>
          <Button
            size="sm"
            variant={allPickedSelected ? 'secondary' : 'primary'}
            loading={saving}
            disabled={picked.size === 0}
            onClick={() => void applySelection(!allPickedSelected)}
          >
            {allPickedSelected ? '取消选片' : '加入选片'}
          </Button>
        </div>
      )}

      {/* 撤销条：删完 8 秒内给一次后悔的机会，和项目内工作台一致 */}
      {undo && !selectMode && (
        <div
          className="fixed inset-x-0 z-40 flex items-center gap-2 px-4 py-2.5"
          style={{
            bottom: 'calc(var(--m-tabbar-h) + var(--m-safe-bottom))',
            background: 'var(--m-ink)',
            animation: 'm-fade-in 160ms var(--m-ease) both',
          }}
        >
          <span className="min-w-0 flex-1 truncate text-[13px]" style={{ color: 'var(--m-surface)' }}>
            {undo.label}
          </span>
          <Button size="sm" variant="ghost" onClick={() => void undoDelete()}>
            <span style={{ color: 'var(--m-copper-soft)' }}>撤销</span>
          </Button>
        </div>
      )}

      {/* 视图与排序 */}
      <Sheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="视图与排序"
        subtitle="视图只影响怎么看，不改照片本身。"
      >
        <div className="space-y-5 pb-4 pt-1">
          <div>
            <div className="mb-2 text-[12.5px]" style={{ color: 'var(--m-ink-3)' }}>
              视图
            </div>
            <Segmented
              value={view}
              options={[
                { value: 'wall', label: '照片墙' },
                { value: 'grid', label: '网格' },
                { value: 'album', label: '相册' },
              ]}
              onChange={(next) => changeView(next)}
            />
            <p className="mt-2 text-[12px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
              {view === 'wall'
                ? '瀑布流，砖块高度按原图比例，一屏能看更多。'
                : view === 'grid'
                  ? '等高方块，适合快速扫一遍构图。'
                  : '按项目分组，每组一行横向滑动。'}
            </p>
          </div>

          {view !== 'album' && (
            <div>
              <div className="mb-2 text-[12.5px]" style={{ color: 'var(--m-ink-3)' }}>
                {view === 'wall' ? '列数' : '每行几张'}
              </div>
              {view === 'wall' ? (
                <Segmented
                  value={String(wallColumns) as '2' | '3'}
                  options={[
                    { value: '2', label: '两列' },
                    { value: '3', label: '三列' },
                  ]}
                  onChange={(next) => setWallColumns(next === '3' ? 3 : 2)}
                />
              ) : (
                <Segmented
                  value={String(gridColumns) as '3' | '4' | '5'}
                  options={[
                    { value: '3', label: '3 列' },
                    { value: '4', label: '4 列' },
                    { value: '5', label: '5 列' },
                  ]}
                  onChange={(next) => setGridColumns(next === '5' ? 5 : next === '4' ? 4 : 3)}
                />
              )}
            </div>
          )}

          <div>
            <div className="mb-2 text-[12.5px]" style={{ color: 'var(--m-ink-3)' }}>
              排序
            </div>
            <Segmented
              value={sortKey}
              options={[
                { value: 'added', label: '添加时间' },
                { value: 'taken', label: '拍摄时间' },
              ]}
              onChange={(next) => setSortKey(next)}
            />
            <div className="mt-2">
              <Segmented
                value={desc ? 'desc' : 'asc'}
                options={[
                  { value: 'desc', label: '新在前' },
                  { value: 'asc', label: '旧在前' },
                ]}
                onChange={(next) => setDesc(next === 'desc')}
              />
            </div>
          </div>

          <Button block size="lg" variant="primary" onClick={() => setSheetOpen(false)}>
            好了
          </Button>
        </div>
      </Sheet>

      {viewerIndex !== null && visible[viewerIndex] && (
        <PhotoViewer
          photos={visible.map((item) => item.photo)}
          names={visible.map((item) => item.projectName)}
          index={viewerIndex}
          onIndex={setViewerIndex}
          onClose={() => setViewerIndex(null)}
        />
      )}
    </>
  );
}

/* ------------------------------------------------------------------ 小件 */

function ToolChip({
  icon,
  label,
  active,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="m-press flex shrink-0 items-center gap-1.5 px-3 text-[12.5px]"
      style={{
        height: 34,
        borderRadius: 'var(--m-r-full)',
        background: active ? 'var(--m-copper-soft)' : 'var(--m-surface)',
        border: '1px solid ' + (active ? 'var(--m-copper)' : 'var(--m-line)'),
        color: active ? 'var(--m-copper-ink)' : 'var(--m-ink-2)',
      }}
    >
      <span style={{ color: active ? 'var(--m-copper)' : 'var(--m-ink-3)' }}>{icon}</span>
      {label}
    </button>
  );
}

/**
 * 单块照片。长按交给 useLongPress（420ms），点按仍走 PhotoTile 自己的按钮，
 * 长按之后浏览器补发的那个 click 由父级的 suppressClickUntil 吞掉。
 */
function GalleryTile({
  photo,
  size,
  aspect,
  selected,
  selectMode,
  onOpen,
  onToggle,
  onLongPress,
}: {
  photo: Photo;
  size: number | 'auto';
  aspect: string;
  selected: boolean;
  selectMode: boolean;
  onOpen: () => void;
  onToggle: () => void;
  onLongPress: () => void;
}) {
  const longPress = useLongPress(onLongPress, 420);
  return (
    <div className="m-no-select" {...longPress}>
      <PhotoTile
        photo={photo}
        size={size}
        aspect={aspect}
        selected={selected}
        selectMode={selectMode}
        onOpen={onOpen}
        onToggle={onToggle}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ 全屏预览 */

/**
 * 全屏看图。桌面版是居中灯箱 + 左右按钮；手机改成：
 *   · 黑底铺满，图片 contain，不裁切；
 *   · 左右滑换张、下滑关闭（拇指最自然的两个动作）；
 *   · 底部一行放标题 / 分数 / EXIF，右上角关闭；只读，没有编辑入口。
 */
function PhotoViewer({
  photos,
  names,
  index,
  onIndex,
  onClose,
}: {
  photos: Photo[];
  names: string[];
  index: number;
  onIndex: (next: number) => void;
  onClose: () => void;
}) {
  const photo = photos[index];
  const projectName = names[index] ?? '';
  const url = useAssetUrl(photo?.id, 'original');

  const drag = useRef<{ x: number; y: number } | null>(null);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);

  // 桌面浏览器调试时也能用方向键翻页、Esc 关闭
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
      else if (event.key === 'ArrowRight' && index < photos.length - 1) onIndex(index + 1);
      else if (event.key === 'ArrowLeft' && index > 0) onIndex(index - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, photos.length, onClose, onIndex]);

  // 换张后把手势偏移归零，否则新图会带着上一张的位移进场
  useEffect(() => {
    setOffset({ x: 0, y: 0 });
  }, [index]);

  if (!photo) return null;

  const finish = (): void => {
    const { x, y } = offset;
    setDragging(false);
    if (y > 96 && Math.abs(y) > Math.abs(x)) {
      onClose();
      return;
    }
    if (x < -64 && index < photos.length - 1) {
      setOffset({ x: 0, y: 0 });
      onIndex(index + 1);
      return;
    }
    if (x > 64 && index > 0) {
      setOffset({ x: 0, y: 0 });
      onIndex(index - 1);
      return;
    }
    setOffset({ x: 0, y: 0 });
  };

  const exif = exifLine(photo);
  const score = photo.analysis?.score?.overall;
  const title = photo.analysis?.title || photo.fileName;

  return (
    <div
      className="fixed inset-0 z-[70] flex flex-col"
      style={{ background: '#0c0b0a', animation: 'm-fade-in 160ms var(--m-ease) both' }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="flex items-center justify-between px-2"
        style={{ paddingTop: 'var(--m-safe-top)', minHeight: 52, color: 'rgba(255,255,255,0.9)' }}
      >
        <span className="m-num pl-3 text-[12.5px]" style={{ color: 'rgba(255,255,255,0.66)' }}>
          {index + 1} / {photos.length}
        </span>
        <button
          type="button"
          aria-label="关闭"
          onClick={onClose}
          className="m-press flex h-11 w-11 items-center justify-center rounded-full"
          style={{ color: '#fff' }}
        >
          <Icon.close size={22} color="#fff" />
        </button>
      </div>

      <div
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden"
        style={{ touchAction: 'none' }}
        onPointerDown={(event) => {
          drag.current = { x: event.clientX, y: event.clientY };
          setDragging(true);
        }}
        onPointerMove={(event) => {
          if (!drag.current) return;
          const dx = event.clientX - drag.current.x;
          const dy = event.clientY - drag.current.y;
          // 只跟主方向，横滑时不要上下抖
          if (Math.abs(dx) >= Math.abs(dy)) setOffset({ x: dx, y: 0 });
          else setOffset({ x: 0, y: Math.max(0, dy) });
        }}
        onPointerUp={finish}
        onPointerCancel={finish}
        onPointerLeave={() => {
          if (drag.current) finish();
        }}
      >
        {url ? (
          <img
            src={url}
            alt={title}
            draggable={false}
            style={{
              maxWidth: '100%',
              maxHeight: '100%',
              objectFit: 'contain',
              transform: `translate3d(${offset.x}px, ${offset.y}px, 0)`,
              transition: dragging ? 'none' : 'transform var(--m-dur-2) var(--m-ease)',
              opacity: 1 - Math.min(0.6, Math.abs(offset.y) / 320),
            }}
          />
        ) : (
          <Spinner size={26} tone="light" />
        )}
        {/* 下滑时给一句提示：光有位移，用户不知道手放掉会发生什么 */}
        {offset.y > 40 && (
          <span
            className="pointer-events-none absolute bottom-6 text-[12px]"
            style={{ color: 'rgba(255,255,255,0.7)' }}
          >
            松手关闭
          </span>
        )}
      </div>

      <div
        className="px-4 pb-3 pt-3"
        style={{
          paddingBottom: 'calc(var(--m-safe-bottom) + 14px)',
          background: 'linear-gradient(to top, rgba(0,0,0,0.72), transparent)',
        }}
      >
        <div className="truncate text-[14px] font-medium" style={{ color: '#fff' }}>
          {title}
        </div>
        <div className="mt-1 flex items-center gap-2 text-[11.5px]" style={{ color: 'rgba(255,255,255,0.66)' }}>
          {typeof score === 'number' && (
            <span className="m-num" style={{ color: '#ffd9a8' }}>
              {score.toFixed(1)} 分
            </span>
          )}
          {projectName && <span className="truncate">{projectName}</span>}
          {photo.selected && <span style={{ color: 'rgba(255,255,255,0.86)' }}>· 已入选</span>}
        </div>
        {exif && (
          <div className="m-num mt-0.5 truncate text-[11px]" style={{ color: 'rgba(255,255,255,0.48)' }}>
            {exif}
          </div>
        )}
      </div>
    </div>
  );
}
