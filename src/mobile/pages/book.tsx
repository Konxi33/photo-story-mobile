// 编排成书（手机版）。
//
// 电脑版这一页是「左栏章节 + 右栏待编排照片」两列同屏，手机上一次只放得下一列，
// 所以把「加照片」从右栏挪进抽屉：先选目标章节，再多选照片一次追加。
// 章节排序在电脑上是拖拽，手指在长列表里拖很容易变成误滚动，改成「长按 → 上移/下移」。
// 自动保存沿用电脑版的防抖思路，间隔放宽到 600ms，并在底栏常显保存状态——
// 手机上没人会去别处确认「存过没有」。返回键先 flush 再退，避免改完立刻按返回丢改动。

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useNavigate } from 'react-router-dom';
import { App } from '@capacitor/app';

import { ROUTES } from '@/core/config/app';
import {
  autoChapters,
  cleanChapters,
  createChapter,
  estimatePages,
  flattenChapters,
  readBook,
  writeBook,
  type BookChapter,
} from '@/core/lib/book/store';
import { createDebouncedSaver, type DebouncedSaver } from '@/core/lib/debounced-save';
import { PhotoRepository, ProjectRepository } from '@/core/lib/db';
import type { Photo, ProjectSummary } from '@/core/types/domain';
import { ListRow, SectionTitle } from '@/mobile/components/common';
import { registerBackHandler } from '@/mobile/platform/native';
import { MobileHeader, PageBottom } from '@/mobile/shell/app-frame';
import { useAssetUrls } from '@/mobile/support/asset-url';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  IconButton,
  SelectSheet,
  Sheet,
  Spinner,
  TextField,
  useLongPress,
  useToast,
} from '@/mobile/ui';
import { Icon } from '@/mobile/ui/icons';

/** 上次选的项目：换设备/重开应用后还停在同一个人身上 */
const PROJECT_KEY = 'ps:book:project';

type SaveState = 'idle' | 'saving' | 'saved';

interface PhotoTarget {
  chapterId: string;
  photoId: string;
}

export function BookPage() {
  const navigate = useNavigate();
  const toast = useToast();

  const [loading, setLoading] = useState(true);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [projectId, setProjectId] = useState('');
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [chapters, setChapters] = useState<BookChapter[]>([]);
  const [saveState, setSaveState] = useState<SaveState>('idle');

  const [projectSheet, setProjectSheet] = useState(false);
  const [menuChapter, setMenuChapter] = useState<BookChapter | null>(null);
  const [renameTarget, setRenameTarget] = useState<BookChapter | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [noteTarget, setNoteTarget] = useState<BookChapter | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<BookChapter | null>(null);
  const [photoTarget, setPhotoTarget] = useState<PhotoTarget | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [addTargetId, setAddTargetId] = useState('');
  const [addPicked, setAddPicked] = useState<string[]>([]);

  const loadedFor = useRef('');
  const savedOnce = useRef(false);

  // 防抖保存寄存器：内容进这里，600ms 后才落库；返回键/切项目/卸载时显式 flush。
  const saverRef = useRef<DebouncedSaver<{ projectId: string; chapters: BookChapter[] }> | null>(null);
  if (!saverRef.current) {
    saverRef.current = createDebouncedSaver({
      delayMs: 600,
      save: async (job) => {
        await writeBook({ projectId: job.projectId, chapters: job.chapters, updatedAt: Date.now() });
        savedOnce.current = true;
      },
      onPendingChange: (pending) => {
        if (pending) {
          setSaveState('saving');
          return;
        }
        if (savedOnce.current) setSaveState('saved');
      },
      onError: () => toast('保存失败', '本地存储写入异常，改动可能丢失', 'bad'),
    });
  }

  const flushPending = useCallback((): void => {
    saverRef.current?.flush();
  }, []);

  // 项目列表：沿用上次选的那个
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const list = await ProjectRepository.list();
        if (cancelled) return;
        setProjects(list);
        const remembered = window.localStorage.getItem(PROJECT_KEY);
        const hit = list.find((item) => item.id === remembered);
        setProjectId((current) => current || hit?.id || list[0]?.id || '');
      } catch (error) {
        if (!cancelled) toast('读取项目失败', (error as Error).message, 'bad');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [toast]);

  useEffect(() => {
    if (!projectId) return;
    try {
      window.localStorage.setItem(PROJECT_KEY, projectId);
    } catch {
      /* 隐私模式下写不进去，只是下次不记得，不影响编排 */
    }
  }, [projectId]);

  // 选中项目 → 照片 + 已存编排
  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    setLoading(true);

    void (async () => {
      try {
        const photoList = await PhotoRepository.listByProject(projectId);
        if (cancelled) return;
        setPhotos(photoList);

        const saved = await readBook(projectId);
        if (cancelled) return;

        // 只认「入选」的照片；一张都没入选时退化成全部，否则章节全是空的
        const picked = photoList.filter((photo) => photo.selected);
        const valid = new Set((picked.length > 0 ? picked : photoList).map((photo) => photo.id));
        setChapters(saved ? cleanChapters(saved.chapters, valid) : []);
        loadedFor.current = projectId;
      } catch (error) {
        if (!cancelled) toast('读取编排失败', (error as Error).message, 'bad');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      // 切项目前把上一个项目没落盘的章节写掉
      flushPending();
    };
  }, [projectId, flushPending, toast]);

  // 安卓返回键：先 flush，再让系统照常退一页。
  // 注意监听可能先于 flush 完成就退出应用，所以这里只是尽力而为；
  // 真正保底的是下面 600ms 的定时落盘。
  useEffect(() => {
    const onUnload = (): void => flushPending();
    window.addEventListener('beforeunload', onUnload);
    const handle = App.addListener('backButton', () => flushPending());
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      void handle.then((listener) => {
        void listener.remove();
      });
      flushPending();
    };
  }, [flushPending]);

  // 抽屉开着时，返回键先关抽屉（由 AppFrame 转发到 runBackHandlers）
  const sheetsOpen =
    projectSheet ||
    menuChapter !== null ||
    renameTarget !== null ||
    noteTarget !== null ||
    deleteTarget !== null ||
    photoTarget !== null ||
    addOpen;

  useEffect(() => {
    if (!sheetsOpen) return;
    return registerBackHandler(() => {
      setProjectSheet(false);
      setMenuChapter(null);
      setRenameTarget(null);
      setNoteTarget(null);
      setDeleteTarget(null);
      setPhotoTarget(null);
      setAddOpen(false);
      return true;
    });
  }, [sheetsOpen]);

  const byId = useMemo(() => new Map(photos.map((photo) => [photo.id, photo])), [photos]);
  const usedIds = useMemo(() => new Set(flattenChapters(chapters)), [chapters]);
  const pool = useMemo(() => photos.filter((photo) => !usedIds.has(photo.id)), [photos, usedIds]);
  const totalInBook = usedIds.size;
  const pageCount = estimatePages(chapters, totalInBook);
  const activeProject = projects.find((item) => item.id === projectId) ?? null;

  const persist = useCallback(
    (next: BookChapter[]) => {
      if (!projectId || loadedFor.current !== projectId) return;
      saverRef.current?.schedule({ projectId, chapters: next });
    },
    [projectId],
  );

  const update = useCallback(
    (next: BookChapter[]) => {
      setChapters(next);
      persist(next);
    },
    [persist],
  );

  const replaceChapter = useCallback(
    (chapterId: string, patch: Partial<BookChapter>) => {
      update(chapters.map((chapter) => (chapter.id === chapterId ? { ...chapter, ...patch } : chapter)));
    },
    [chapters, update],
  );

  const handleAuto = (): void => {
    const picked = photos.filter((photo) => photo.selected);
    const source = picked.length >= 3 ? picked : photos;
    if (source.length === 0) {
      toast('这个项目还没有照片', '先在项目里导入照片，再回来分章', 'bad');
      return;
    }
    const next = autoChapters(source);
    update(next);
    toast(`已按拍摄日期分成 ${next.length} 章`, '每章都能改名字、写一句题记', 'good');
  };

  // 清理空章：先剔掉已删除/重复的照片，再丢掉「没照片也没题记」的章节。
  // 标题为空、只留一句题记的那种是呼吸页，要保住。
  const handleClean = (): void => {
    const valid = new Set(photos.map((photo) => photo.id));
    const cleaned = cleanChapters(chapters, valid).filter(
      (chapter) => chapter.photoIds.length > 0 || chapter.note.trim().length > 0,
    );
    const removed = chapters.length - cleaned.length;
    if (removed === 0) {
      toast('没有可清理的章节', '每一章要么有照片，要么有题记', 'info');
      return;
    }
    update(cleaned);
    toast(`清理了 ${removed} 章`, '空章节和失效照片已移出', 'good');
  };

  const handleAddChapter = (): void => {
    const next = [...chapters, createChapter(`第 ${chapters.length + 1} 章`)];
    update(next);
  };

  const moveChapter = (chapterId: string, dir: -1 | 1): void => {
    const index = chapters.findIndex((chapter) => chapter.id === chapterId);
    const target = index + dir;
    if (index < 0 || target < 0 || target >= chapters.length) return;
    const next = [...chapters];
    const [moved] = next.splice(index, 1);
    if (!moved) return;
    next.splice(target, 0, moved);
    update(next);
  };

  const handleDeleteChapter = (): void => {
    if (!deleteTarget) return;
    update(chapters.filter((chapter) => chapter.id !== deleteTarget.id));
    setDeleteTarget(null);
    toast('已删除这一章', undefined, 'good');
  };

  const removePhoto = (chapterId: string, photoId: string): void => {
    update(
      chapters.map((chapter) =>
        chapter.id === chapterId
          ? { ...chapter, photoIds: chapter.photoIds.filter((id) => id !== photoId) }
          : chapter,
      ),
    );
    setPhotoTarget(null);
  };

  const openAdd = (chapterId: string): void => {
    setAddTargetId(chapterId || chapters[0]?.id || '');
    setAddPicked([]);
    setAddOpen(true);
  };

  const submitAdd = (): void => {
    const target = chapters.find((chapter) => chapter.id === addTargetId);
    if (!target || addPicked.length === 0) {
      setAddOpen(false);
      return;
    }
    update(
      chapters.map((chapter) =>
        chapter.id === target.id
          ? { ...chapter, photoIds: [...chapter.photoIds, ...addPicked.filter((id) => !usedIds.has(id))] }
          : chapter,
      ),
    );
    setAddOpen(false);
    toast(`已加入「${target.title || '未命名章节'}」`, `${addPicked.length} 张`, 'good');
  };

  const handleSave = (): void => {
    flushPending();
    toast('已保存', '章节顺序就是成书顺序', 'good');
  };

  const empty =
    !loading && projects.length === 0 ? 'no-projects' : !loading && photos.length === 0 ? 'no-photos' : null;

  return (
    <>
      <MobileHeader
        large
        back
        title="编排成书"
        subtitle={
          activeProject
            ? `${chapters.length} 章 · 收录 ${totalInBook} 张 · 约 ${pageCount} 页`
            : '把入选照片分进章节，排好先后'
        }
        actions={
          <IconButton
            label="翻页预览"
            disabled={!projectId}
            onClick={() => projectId && navigate(`/flip/${projectId}`)}
          >
            <Icon.eye size={21} />
          </IconButton>
        }
      />

      <main className="m-page-in">
        {loading ? (
          <div className="flex justify-center py-16">
            <Spinner size={22} />
          </div>
        ) : empty === 'no-projects' ? (
          <EmptyState
            icon={<Icon.folder size={36} />}
            title="还没有项目"
            description="先建一个项目、导入一批照片，再回来决定它们怎么分章。"
            action={
              <Button variant="primary" onClick={() => navigate(ROUTES.projects)}>
                去建项目
              </Button>
            }
          />
        ) : empty === 'no-photos' ? (
          <EmptyState
            icon={<Icon.image size={36} />}
            title="这个项目还没有照片"
            description="先往项目里放照片，并让它们写完文案，这里才有东西可分。"
            action={
              <Button variant="primary" onClick={() => navigate(ROUTES.project(projectId))}>
                去添加照片
              </Button>
            }
          />
        ) : (
          <>
            {/* 项目切换：手机上一行就够，点开是抽屉 */}
            <div className="px-4 pt-1">
              <button
                type="button"
                onClick={() => setProjectSheet(true)}
                className="m-press flex w-full items-center gap-3 px-3.5 py-3 text-left"
                style={{
                  background: 'var(--m-surface)',
                  border: '1px solid var(--m-line)',
                  borderRadius: 'var(--m-r-md)',
                }}
              >
                <span style={{ color: 'var(--m-copper)' }}>
                  <Icon.folder size={19} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold" style={{ color: 'var(--m-ink)' }}>
                    {activeProject?.name ?? '选择项目'}
                  </span>
                  <span className="mt-0.5 block text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
                    {activeProject
                      ? `${activeProject.photoCount} 张 · 已写 ${activeProject.successCount} · 待编排 ${pool.length}`
                      : '还没有项目'}
                  </span>
                </span>
                <span style={{ color: 'var(--m-ink-3)' }}>
                  <Icon.chevronDown size={18} />
                </span>
              </button>
            </div>

            {/* 三个动作用一行按钮，不做浮动按钮：这里的主线是逐章改，不是「新建」 */}
            <div className="mt-3 flex items-center gap-2 px-4">
              <Button
                size="sm"
                variant="primary"
                icon={<Icon.sparkles size={15} color="#fff" />}
                onClick={handleAuto}
              >
                自动分章
              </Button>
              <Button size="sm" variant="secondary" onClick={handleAddChapter}>
                加一章
              </Button>
              <Button size="sm" variant="ghost" onClick={handleClean}>
                清理空章
              </Button>
            </div>

            <div className="mt-5">
              <SectionTitle
                title="章节"
                hint={`${chapters.length} 段 · ${totalInBook} 张 · 长按章节可排序`}
                action={
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pool.length === 0}
                    onClick={() => openAdd(chapters[0]?.id ?? '')}
                  >
                    待编排 {pool.length}
                  </Button>
                }
              />
            </div>

            {chapters.length === 0 ? (
              <div className="px-4">
                <div
                  className="px-4 py-6"
                  style={{
                    background: 'var(--m-surface)',
                    border: '1px dashed var(--m-line-strong)',
                    borderRadius: 'var(--m-r-md)',
                  }}
                >
                  <div className="text-[14.5px] font-medium">还没有章节</div>
                  <p className="mt-1.5 text-[12.5px] leading-relaxed" style={{ color: 'var(--m-ink-2)' }}>
                    自动分章按拍摄日期切：同一天的照片归到一章，章名先取日期，之后随便改。
                  </p>
                  <div className="mt-4">
                    <Button block variant="primary" icon={<Icon.sparkles size={17} color="#fff" />} onClick={handleAuto}>
                      按日期自动分章
                    </Button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="grid gap-2.5 px-4">
                {chapters.map((chapter, index) => (
                  <ChapterCard
                    key={chapter.id}
                    chapter={chapter}
                    index={index}
                    byId={byId}
                    onMenu={() => setMenuChapter(chapter)}
                    onPhoto={(photoId) => setPhotoTarget({ chapterId: chapter.id, photoId })}
                    onAddPhoto={() => openAdd(chapter.id)}
                  />
                ))}
              </div>
            )}

            <PageBottom extra={76} />
          </>
        )}
      </main>

      {/* 底部固定条：左边体量，右边保存。手机上「存了吗」必须一直看得见 */}
      {!loading && projects.length > 0 && photos.length > 0 && (
        <div
          className="m-glass fixed inset-x-0 z-30 px-4 pb-2 pt-2"
          style={{
            bottom: 'calc(var(--m-tabbar-h) + var(--m-safe-bottom))',
            background: 'var(--m-bg-a92)',
            borderTop: '1px solid var(--m-line)',
          }}
        >
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <div className="m-num text-[14px] font-semibold" style={{ color: 'var(--m-ink)' }}>
                约 {pageCount} 页
              </div>
              <div className="mt-0.5 truncate text-[11px]" style={{ color: 'var(--m-ink-3)' }}>
                {saveState === 'saving'
                  ? '正在保存…'
                  : saveState === 'saved'
                    ? '已保存'
                    : chapters.length > 0
                      ? '改动会在停手后自动保存'
                      : '还没有章节'}
              </div>
            </div>
            <Button size="md" variant="primary" onClick={handleSave} disabled={chapters.length === 0}>
              保存
            </Button>
          </div>
        </div>
      )}

      {/* 选项目 */}
      <SelectSheet
        open={projectSheet}
        title="选择项目"
        value={projectId}
        options={projects.map((project) => ({
          value: project.id,
          label: project.name,
          hint: `${project.photoCount} 张 · 已写 ${project.successCount}`,
        }))}
        onSelect={setProjectId}
        onClose={() => setProjectSheet(false)}
      />

      {/* 章节菜单（长按章节或点标题右边的 ⋯） */}
      <Sheet
        open={menuChapter !== null}
        onClose={() => setMenuChapter(null)}
        title={menuChapter?.title || '未命名章节'}
        subtitle={menuChapter ? `${menuChapter.photoIds.length} 张照片` : undefined}
      >
        <div className="-mx-5 pb-4">
          <ListRow
            icon={<Icon.edit size={19} />}
            title="重命名"
            onClick={() => {
              const target = menuChapter;
              setMenuChapter(null);
              if (target) {
                setRenameTarget(target);
                setRenameDraft(target.title);
              }
            }}
          />
          <ListRow
            icon={<Icon.list size={19} />}
            title="编辑说明"
            subtitle="一句话题记，印在章节页上"
            onClick={() => {
              const target = menuChapter;
              setMenuChapter(null);
              if (target) {
                setNoteTarget(target);
                setNoteDraft(target.note);
              }
            }}
          />
          <ListRow
            icon={<Icon.plus size={19} />}
            title="加入未编排的照片"
            subtitle={`待编排 ${pool.length} 张`}
            onClick={() => {
              const target = menuChapter;
              setMenuChapter(null);
              if (target) openAdd(target.id);
            }}
          />
          <ListRow
            icon={
              <span style={{ display: 'inline-block', transform: 'rotate(180deg)' }}>
                <Icon.chevronDown size={19} />
              </span>
            }
            title="上移一章"
            onClick={() => {
              const target = menuChapter;
              setMenuChapter(null);
              if (target) moveChapter(target.id, -1);
            }}
          />
          <ListRow
            icon={<Icon.chevronDown size={19} />}
            title="下移一章"
            onClick={() => {
              const target = menuChapter;
              setMenuChapter(null);
              if (target) moveChapter(target.id, 1);
            }}
          />
          <ListRow
            icon={<Icon.trash size={19} />}
            title="删除这一章"
            subtitle="只删章节，照片还在项目里"
            danger
            last
            onClick={() => {
              const target = menuChapter;
              setMenuChapter(null);
              setDeleteTarget(target);
            }}
          />
        </div>
      </Sheet>

      {/* 重命名 */}
      <Sheet
        open={renameTarget !== null}
        onClose={() => setRenameTarget(null)}
        title="重命名章节"
        footer={
          <Button
            block
            size="lg"
            variant="primary"
            onClick={() => {
              if (renameTarget) replaceChapter(renameTarget.id, { title: renameDraft.trim() });
              setRenameTarget(null);
            }}
          >
            保存
          </Button>
        }
      >
        <div className="pt-1 pb-2">
          <TextField
            value={renameDraft}
            onChange={setRenameDraft}
            label="章节名"
            placeholder="例如：山里的两场雨"
            maxLength={40}
            autoFocus
          />
        </div>
      </Sheet>

      {/* 编辑说明 */}
      <Sheet
        open={noteTarget !== null}
        onClose={() => setNoteTarget(null)}
        title="章节说明"
        subtitle="一句话就够。留空时这一章只有标题。"
        footer={
          <Button
            block
            size="lg"
            variant="primary"
            onClick={() => {
              if (noteTarget) replaceChapter(noteTarget.id, { note: noteDraft.trim() });
              setNoteTarget(null);
            }}
          >
            保存
          </Button>
        }
      >
        <div className="pt-1 pb-2">
          <TextField
            value={noteDraft}
            onChange={setNoteDraft}
            label="题记"
            placeholder="例如：雨停之前，我们谁也没说话"
            multiline
            rows={3}
            maxLength={80}
            autoFocus
          />
        </div>
      </Sheet>

      {/* 章节内照片：点开只做一件事——移出本章 */}
      <Sheet
        open={photoTarget !== null}
        onClose={() => setPhotoTarget(null)}
        title="这张照片"
        subtitle={
          photoTarget
            ? byId.get(photoTarget.photoId)?.analysis?.title ||
              byId.get(photoTarget.photoId)?.fileName ||
              '未命名'
            : undefined
        }
      >
        <div className="-mx-5 pb-4">
          <ListRow
            icon={<Icon.close size={19} />}
            title="移出本章"
            subtitle="回到「待编排」，还能加进别的章"
            danger
            last
            onClick={() => photoTarget && removePhoto(photoTarget.chapterId, photoTarget.photoId)}
          />
        </div>
      </Sheet>

      {/* 多选待编排照片追加到某章 */}
      <Sheet
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="加入未编排的照片"
        subtitle={`已选 ${addPicked.length} 张`}
        footer={
          <Button
            block
            size="lg"
            variant="primary"
            disabled={addPicked.length === 0 || !addTargetId}
            onClick={submitAdd}
          >
            加入这一章
          </Button>
        }
      >
        <div className="pb-3">
          <div className="m-eyebrow">加到哪一章</div>
          <div className="m-scroll-x -mx-1 mt-2 flex gap-2 px-1 pb-1">
            {chapters.map((chapter) => (
              <button
                key={chapter.id}
                type="button"
                onClick={() => setAddTargetId(chapter.id)}
                className="m-press shrink-0 px-3 text-[12.5px]"
                style={{
                  height: 34,
                  borderRadius: 'var(--m-r-full)',
                  background: addTargetId === chapter.id ? 'var(--m-ink)' : 'var(--m-surface-2)',
                  color: addTargetId === chapter.id ? 'var(--m-bg)' : 'var(--m-ink-2)',
                }}
              >
                {chapter.title || '未命名'}
              </button>
            ))}
          </div>

          <div className="m-eyebrow mt-4">待编排 {pool.length} 张</div>
          <div className="mt-2">
            <PoolPicker
              ids={pool.map((photo) => photo.id)}
              picked={addPicked}
              onToggle={(id) =>
                setAddPicked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
              }
              emptyHint="没有待编排的照片了：这个项目的照片都已进章节。"
            />
          </div>
        </div>
      </Sheet>

      <ConfirmDialog
        open={deleteTarget !== null}
        title="删除这一章？"
        description={
          deleteTarget
            ? `「${deleteTarget.title || '未命名章节'}」里的 ${deleteTarget.photoIds.length} 张照片会回到待编排，照片本身不会被删。`
            : undefined
        }
        confirmLabel="删除"
        danger
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDeleteChapter}
      />
    </>
  );
}

/* ------------------------------------------------------------------ 章节卡 */

function ChapterCard({
  chapter,
  index,
  byId,
  onMenu,
  onPhoto,
  onAddPhoto,
}: {
  chapter: BookChapter;
  index: number;
  byId: Map<string, Photo>;
  onMenu: () => void;
  onPhoto: (photoId: string) => void;
  onAddPhoto: () => void;
}) {
  const urls = useAssetUrls(chapter.photoIds, 'preview');
  const longPress = useLongPress(onMenu);
  const isBreath = !chapter.title.trim() && chapter.note.trim().length > 0;

  return (
    <section
      {...longPress}
      className="m-no-select overflow-hidden"
      style={{
        background: 'var(--m-surface)',
        border: '1px solid var(--m-line)',
        borderRadius: 'var(--m-r-md)',
      }}
    >
      <div className="flex items-center gap-2 px-3 pt-2.5">
        <span
          className="m-num flex h-6 w-7 shrink-0 items-center justify-center text-[11px]"
          style={{
            background: 'var(--m-surface-2)',
            borderRadius: 'var(--m-r-xs)',
            color: 'var(--m-ink-3)',
          }}
        >
          {String(index + 1).padStart(2, '0')}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14.5px] font-semibold" style={{ color: 'var(--m-ink)' }}>
            {chapter.title.trim() || (isBreath ? '呼吸页' : '未命名章节')}
          </div>
          <div className="mt-0.5 truncate text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
            {chapter.note.trim() || (isBreath ? '留白的一页' : '还没有题记')}
          </div>
        </div>
        <span className="m-num shrink-0 text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
          {chapter.photoIds.length} 张
        </span>
        <IconButton label={`「${chapter.title || '未命名章节'}」的更多操作`} size={36} tone="muted" onClick={onMenu}>
          <Icon.more size={18} />
        </IconButton>
      </div>

      {chapter.photoIds.length > 0 ? (
        <div className="m-scroll-x mt-2.5 flex gap-1.5 px-3 pb-3">
          {chapter.photoIds.map((id, i) => {
            const photo = byId.get(id);
            const src = urls[id];
            return (
              <button
                key={id}
                type="button"
                // 长按是章节菜单，缩略图上要长按出「移出本章」，所以别让事件冒到卡片上
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => onPhoto(id)}
                className="m-press relative shrink-0 overflow-hidden"
                style={{
                  width: 64,
                  height: 64,
                  borderRadius: 'var(--m-r-sm)',
                  background: 'var(--m-surface-2)',
                }}
                aria-label={`第 ${i + 1} 张：${photo?.analysis?.title || photo?.fileName || ''}`}
              >
                {src ? <img src={src} alt="" className="m-photo" loading="lazy" decoding="async" /> : null}
                <span
                  className="m-num pointer-events-none absolute bottom-0 left-0 px-1 text-[9px]"
                  style={{ background: 'rgba(0,0,0,0.5)', color: '#fff', borderTopRightRadius: 4 }}
                >
                  {String(i + 1).padStart(2, '0')}
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="flex items-center gap-2 px-3 pb-3 pt-2">
          <p className="min-w-0 flex-1 text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
            {isBreath ? '这一页只有题记，导出时是一整页留白。' : '这一章还是空的。'}
          </p>
          <Button size="sm" variant="quiet" icon={<Icon.plus size={14} />} onClick={onAddPhoto}>
            加照片
          </Button>
        </div>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ 待编排照片网格 */

function PoolPicker({  ids,
  picked,
  onToggle,
  emptyHint,
}: {
  ids: string[];
  picked: string[];
  onToggle: (id: string) => void;
  emptyHint: string;
}) {
  const urls = useAssetUrls(ids, 'preview');

  if (ids.length === 0) {
    return (
      <p className="py-6 text-center text-[12.5px]" style={{ color: 'var(--m-ink-3)' }}>
        {emptyHint}
      </p>
    );
  }

  return (
    <div className="grid grid-cols-3 gap-1.5">
      {ids.map((id) => {
        const active = picked.includes(id);
        return (
          <button
            key={id}
            type="button"
            onClick={() => onToggle(id)}
            aria-pressed={active}
            className="m-press m-arbox relative overflow-hidden"
            style={{
              ['--m-ar' as string]: '100%',
              borderRadius: 'var(--m-r-sm)',
              background: 'var(--m-surface-2)',
              border: active ? '2px solid var(--m-copper)' : '1px solid var(--m-line)',
            } as CSSProperties}
          >
            {urls[id] ? <img src={urls[id]} alt="" className="m-photo" loading="lazy" decoding="async" /> : null}
            <span
              aria-hidden
              className="pointer-events-none absolute left-1.5 top-1.5 flex items-center justify-center rounded-full"
              style={{
                width: 21,
                height: 21,
                background: active ? 'var(--m-copper)' : 'rgba(255,255,255,0.84)',
                border: '1.5px solid ' + (active ? 'var(--m-copper)' : 'rgba(0,0,0,0.16)'),
              }}
            >
              {active && <Icon.check size={12} color="#fff" />}
            </span>
          </button>
        );
      })}
    </div>
  );
}
