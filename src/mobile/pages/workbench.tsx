/**
 * 工作台：一个项目里的照片流水线 —— 上传、生成、评分、编辑、筛选、编排。
 *
 * 逻辑与桌面版逐条对齐；形态按手机重做：
 * 长按进入多选、吸底工具条、底部 Sheet 承载所有二级操作、两列网格。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';

import {
  DEFAULT_NARRATIVE_STYLE,
  DEFAULT_STORY_LENGTH,
  DEFAULT_TITLE_RANGE,
  DEFAULT_TITLE_STYLE,
  clampTitleRange,
  getStoryLength,
} from '@/core/config/styles';
import { PHOTO_ERROR_LABELS, ROUTES, STORAGE_KEY_LAST_PROJECT } from '@/core/config/app';
import { analyzePhotoLocally, analyzePhotoWithDescription, runBatchAnalysis } from '@/core/lib/ai';
import { loadAnalyzeStyle } from '@/core/lib/ai/analyze-style';
import { deriveSceneTitle, isPropLabelTitle } from '@/core/lib/ai/polish';
import { createChapter, readBook, writeBook, type BookChapter } from '@/core/lib/book/store';
import { AssetRepository, PhotoRepository, ProjectRepository } from '@/core/lib/db';
import { isRegenerable, repairStuckPhotos } from '@/core/lib/db/repair';
import { recallProject, rememberProject } from '@/core/lib/db/session-cache';
import { pageHint } from '@/core/lib/export/blocks';
import { formatAperture, formatShutter } from '@/core/lib/image/exif';
import { scorePhoto } from '@/core/lib/score/dispatch';
import { uploadOnePhoto } from '@/core/lib/upload';
import {
  assignPhotos,
  chapterLabel,
  chapterMap,
  createChapterWithPhotos,
  describeMove,
  pruneChapters,
  removePhotos,
  summarizeChapters,
} from '@/core/lib/workbench/chapter-ops';
import {
  EDITOR_AUTOSAVE_DELAY_MS,
  createEditorDraftSaver,
  draftFromAnalysis,
  draftToAnalysis,
  type EditorDraft,
  type EditorDraftSaver,
  type EditorSaveState,
} from '@/core/lib/workbench/editor-draft';
import {
  describeRegenerateConfirm,
  planRegenerateAll,
  planRetryFailed,
  planSelectedRegenerate,
  type RegeneratePlan,
} from '@/core/lib/workbench/batch-select';
import {
  DEFAULT_SORT_ID,
  EMPTY_FILTER,
  SCORE_CRITERIA,
  SORT_OPTIONS,
  STATUS_CRITERIA,
  UNASSIGNED_CHAPTER,
  countActiveFilters,
  filterPhotos,
  findSortOption,
  formatFilterCount,
  collectTags,
  loadView,
  saveView,
  sortPhotos,
  type ScoreCriterion,
  type StatusCriterion,
  type WorkbenchFilter,
} from '@/core/lib/workbench/photo-filter';
import {
  TITLE_ISSUE_LABELS,
  buildAdoption,
  describeClinicResult,
  diagnoseTitles,
  quickTitleWarnings,
  type TitleClinicResult,
} from '@/core/lib/workbench/title-clinic';
import type {
  AppSettings,
  NarrativeStyle,
  Photo,
  PhotoAnalysis,
  PhotoError,
  StoryLength,
  TitleRange,
  TitleStyle,
  UploadStage,
} from '@/core/types/domain';

import { ExportDialog } from '@/mobile/components/export-dialog';
import { ListRow, PhotoTile, SectionTitle, StatCell } from '@/mobile/components/common';
import { MobileHeader, PageBottom } from '@/mobile/shell/app-frame';
import { useMobileBack } from '@/mobile/shell/use-mobile-back';
import { successFeedback, tapFeedback } from '@/mobile/platform/native';
import { readAdvice } from '@/mobile/support/advice';
import { loadSettings } from '@/mobile/support/app-settings';
import { Icon } from '@/mobile/ui/icons';
import {
  Button,
  Chip,
  ConfirmDialog,
  EmptyState,
  IconButton,
  Progress,
  Segmented,
  SelectSheet,
  Sheet,
  Skeleton,
  Spinner,
  TextField,
  Toggle,
  useDebounced,
  useLongPress,
  useToast,
} from '@/mobile/ui';

/* ------------------------------------------------------------------ 常量 */

interface GenSettings {
  concurrency: number;
  timeoutMs: number;
  maxRetries: number;
  titleStyle: TitleStyle;
  titleRange: TitleRange;
  narrativeStyle: NarrativeStyle;
  storyLength: StoryLength;
}

const FALLBACK_GEN_SETTINGS: GenSettings = {
  concurrency: 3,
  timeoutMs: 90000,
  maxRetries: 2,
  titleStyle: DEFAULT_TITLE_STYLE,
  titleRange: DEFAULT_TITLE_RANGE,
  narrativeStyle: DEFAULT_NARRATIVE_STYLE,
  storyLength: DEFAULT_STORY_LENGTH,
};

const UPLOAD_STAGE_LABELS: Record<UploadStage, string> = {
  decoding: '读取中',
  deriving: '生成预览',
  persisting: '写入本地',
  done: '完成',
  failed: '失败',
};

const SCORE_PRESETS = [80, 70, 60];
const SMART_PRESETS = [6, 9, 12, 18];
/** 工作台一屏先摆多少张卡；滚到底部再续一屏 */
const GRID_PAGE = 24;

interface UploadItem {
  id: string;
  fileName: string;
  stage: UploadStage;
  progress: number;
  error: string | null;
  file: File;
}

interface UndoState {
  ids: string[];
  label: string;
}

interface PhotoJobProgress {
  kind: 'batch' | 'regen' | null;
  done: number;
  total: number;
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error) return error;
  return fallback;
}

function errorLabel(error: unknown, fallback: string): string {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'string') {
    const label = PHOTO_ERROR_LABELS[code as keyof typeof PHOTO_ERROR_LABELS];
    if (label) return label;
  }
  return errorMessage(error, fallback);
}

function buildAnalysisPatch(photo: Photo, analysis: PhotoAnalysis): Partial<Photo> {
  const stamp = Date.now();
  if (photo.status !== 'success') {
    return {
      analysis,
      isEdited: true,
      status: 'success',
      meta: {
        model: photo.meta?.model ?? '',
        promptVersion: photo.meta?.promptVersion ?? '',
        temperature: photo.meta?.temperature ?? 0.7,
        source: 'manual-edit',
        createdAt: photo.meta?.createdAt ?? stamp,
        updatedAt: stamp,
      },
      error: undefined,
    };
  }
  return {
    analysis,
    isEdited: true,
    meta: photo.meta
      ? { ...photo.meta, source: 'manual-edit', updatedAt: stamp }
      : photo.meta,
  };
}

function formatSaveLabel(state: EditorSaveState): string {
  if (state.retrying) return `保存失败，正在重试（${state.attempt ?? 1}）…`;
  if (state.phase === 'pending' || state.phase === 'saving') return '正在保存…';
  if (state.phase === 'error') return '自动保存失败，改动还在';
  if (state.phase === 'saved' && state.savedAt) {
    const d = new Date(state.savedAt);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `已自动保存 · ${hh}:${mm}`;
  }
  return '';
}

/* ------------------------------------------------------------------ 编辑器 */

interface PhotoEditorSheetProps {
  photo: Photo;
  isCover: boolean;
  scoring: boolean;
  onClose: () => void;
  onSaved: (photo: Photo) => void;
  onRegenerateOne: (id: string) => void;
  onScoreOne: (id: string) => void;
  onSetCoverOne: (id: string) => void;
  onDeleteOne: (id: string) => void;
}

function PhotoEditorSheet({
  photo,
  isCover,
  scoring,
  onClose,
  onSaved,
  onRegenerateOne,
  onScoreOne,
  onSetCoverOne,
  onDeleteOne,
}: PhotoEditorSheetProps): React.ReactElement {
  const toast = useToast();
  const [draft, setDraft] = useState<EditorDraft>(() => draftFromAnalysis(photo.analysis));
  const [analysis, setAnalysis] = useState<PhotoAnalysis | undefined>(photo.analysis);
  const [saveState, setSaveState] = useState<EditorSaveState>({ phase: 'idle', savedAt: null });
  const [saving, setSaving] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [description, setDescription] = useState('');
  const [describing, setDescribing] = useState(false);
  const [titleNote, setTitleNote] = useState('');
  const [closeConfirm, setCloseConfirm] = useState(false);
  const [ranges, setRanges] = useState<{ title: TitleRange; storyMin: number; storyMax: number }>({
    title: DEFAULT_TITLE_RANGE,
    storyMin: getStoryLength(DEFAULT_STORY_LENGTH).min,
    storyMax: getStoryLength(DEFAULT_STORY_LENGTH).max,
  });

  const photoRef = useRef(photo);
  photoRef.current = photo;
  const baseRef = useRef<PhotoAnalysis | undefined>(photo.analysis);
  baseRef.current = analysis;
  const saverRef = useRef<EditorDraftSaver<Photo> | null>(null);

  useEffect(() => {
    let alive = true;
    void loadAnalyzeStyle()
      .then((style) => {
        if (!alive) return;
        const story = getStoryLength(style?.storyLength ?? DEFAULT_STORY_LENGTH);
        setRanges({ title: clampTitleRange(style?.titleRange), storyMin: story.min, storyMax: story.max });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const initial = draftToAnalysis(draftFromAnalysis(photoRef.current.analysis), photoRef.current.analysis);
    const saver = createEditorDraftSaver<Photo>({
      initial,
      delayMs: EDITOR_AUTOSAVE_DELAY_MS,
      save: (next) => PhotoRepository.update(photoRef.current.id, buildAnalysisPatch(photoRef.current, next)),
      onStateChange: setSaveState,
    });
    saverRef.current = saver;
    return () => {
      saver.dispose();
      saverRef.current = null;
    };
  }, []);

  useEffect(() => {
    saverRef.current?.schedule(draftToAnalysis(draft, baseRef.current));
  }, [draft]);

  const setField = useCallback(<K extends keyof EditorDraft>(key: K, value: EditorDraft[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  }, []);

  const handleSave = useCallback(async () => {
    const saver = saverRef.current;
    if (!saver) return;
    setSaving(true);
    try {
      const updated = await saver.persist(draftToAnalysis(draft, baseRef.current), { force: true });
      if (!updated) throw new Error('没有读到更新后的照片');
      onSaved(updated);
      toast('已保存');
      onClose();
    } catch (error) {
      toast('保存失败', errorMessage(error, '请再试一次'), 'bad');
    } finally {
      setSaving(false);
    }
  }, [draft, onClose, onSaved, toast]);

  const handleClose = useCallback(() => {
    const saver = saverRef.current;
    if (saver && (saver.hasPending() || saveState.phase === 'error')) {
      setCloseConfirm(true);
      return;
    }
    void saver?.flush();
    onClose();
  }, [onClose, saveState.phase]);

  const forceClose = useCallback(() => {
    setCloseConfirm(false);
    void saverRef.current?.flush();
    onClose();
  }, [onClose]);

  const applyGenerated = useCallback(
    async (next: PhotoAnalysis) => {
      setAnalysis(next);
      setDraft(draftFromAnalysis(next));
      try {
        await saverRef.current?.persist(next);
      } catch {
        toast('已生成，但写入失败', '可以点「保存」再试一次', 'bad');
      }
    },
    [toast],
  );

  const handleRegenerate = useCallback(async () => {
    setRegenerating(true);
    try {
      const asset = await AssetRepository.get(photo.id, 'ai');
      if (!asset) throw new Error('找不到这张照片的识别用图');
      const style = await loadAnalyzeStyle();
      const result = await analyzePhotoLocally(photo.id, asset.blob, asset.mime, undefined, style);
      if (!result.ok) {
        toast('重新生成失败', PHOTO_ERROR_LABELS[result.error.code] ?? result.error.message, 'bad');
        return;
      }
      await applyGenerated(result.analysis);
      successFeedback();
      toast('已生成新内容', '已自动保存，关掉也不会丢', 'good');
    } catch (error) {
      toast('重新生成失败', errorMessage(error, '请再试一次'), 'bad');
    } finally {
      setRegenerating(false);
    }
  }, [applyGenerated, photo.id, toast]);

  const handleDescribe = useCallback(async () => {
    const text = description.trim();
    if (text.length < 10) {
      toast('描述太短', '至少写 10 个字，说明画面里有什么');
      return;
    }
    setDescribing(true);
    try {
      const style = await loadAnalyzeStyle();
      const result = await analyzePhotoWithDescription(photo.id, text, undefined, style);
      if (!result.ok) {
        toast('生成失败', PHOTO_ERROR_LABELS[result.error.code] ?? result.error.message, 'bad');
        return;
      }
      await applyGenerated(result.analysis);
      successFeedback();
      toast('已按描述生成', '已自动保存', 'good');
    } catch (error) {
      toast('生成失败', errorMessage(error, '请再试一次'), 'bad');
    } finally {
      setDescribing(false);
    }
  }, [applyGenerated, description, photo.id, toast]);

  const handleTakeTitle = useCallback(() => {
    const next = deriveSceneTitle(draft.story, analysis?.title ? [analysis.title] : []);
    if (!next) {
      setTitleNote('这段故事里没找到像标题的短句，可以再改改故事，或者手写一个。');
      return;
    }
    setField('title', next);
    setTitleNote(`已从故事里取「${next}」，没花钱，也没再调模型。`);
  }, [analysis?.title, draft.story, setField]);

  const storyOverLimit = draft.story.length > ranges.storyMax;
  const score = analysis?.score;

  const exif = photo.exif;

  return (
    <Sheet
      open
      full
      title="编辑这张"
      subtitle={photo.fileName}
      onClose={handleClose}
      footer={
        <div className="flex items-center gap-2">
          <Button size="sm" icon={<Icon.refresh size={16} />} loading={regenerating} onClick={() => void handleRegenerate()}>
            重新生成
          </Button>
          <div className="min-w-0 flex-1 truncate text-center text-[11px]" style={{ color: 'var(--m-ink-3)' }}>
            {formatSaveLabel(saveState)}
          </div>
          <Button size="sm" variant="ghost" onClick={handleClose}>
            关闭
          </Button>
          <Button size="sm" variant="primary" loading={saving} onClick={() => void handleSave()}>
            保存
          </Button>
        </div>
      }
    >
      <div className="space-y-4 pb-2">
        <div className="rounded-[var(--m-r-md)] px-3 py-2.5" style={{ background: 'var(--m-surface-2)' }}>
          <p className="text-[12px] leading-relaxed" style={{ color: 'var(--m-ink-2)' }}>
            标题 {ranges.title.min}–{ranges.title.max} 字，故事 {ranges.storyMin}–{ranges.storyMax} 字，最接近获奖图注的读感。
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            icon={<Icon.sparkles size={16} />}
            loading={scoring}
            disabled={!analysis}
            onClick={() => onScoreOne(photo.id)}
          >
            {analysis?.score ? '重新评分' : '补评分'}
          </Button>
          <Button
            size="sm"
            icon={<Icon.star size={16} filled={isCover} />}
            disabled={isCover}
            onClick={() => onSetCoverOne(photo.id)}
          >
            {isCover ? '已是封面' : '设为封面'}
          </Button>
          <Button size="sm" icon={<Icon.refresh size={16} />} onClick={() => onRegenerateOne(photo.id)}>
            整张重做
          </Button>
          <Button size="sm" variant="ghost" icon={<Icon.trash size={16} />} onClick={() => onDeleteOne(photo.id)}>
            删除这张
          </Button>
        </div>

        {score ? (
          <div className="rounded-[var(--m-r-md)] px-3 py-2.5" style={{ background: 'var(--m-surface)', border: '1px solid var(--m-line)' }}>
            <div className="flex items-baseline gap-2">
              <span className="m-num text-[22px] font-bold" style={{ color: 'var(--m-ink)' }}>
                {score.overall.toFixed(1)}
              </span>
              <span className="text-[12px]" style={{ color: 'var(--m-ink-3)' }}>
                综合分
              </span>
            </div>
            <div className="mt-1.5 grid grid-cols-3 gap-x-3 gap-y-1">
              {(
                [
                  ['构图', score.breakdown.composition],
                  ['光线', score.breakdown.lighting],
                  ['色彩', score.breakdown.color],
                  ['主体', score.breakdown.subject],
                  ['时机', score.breakdown.timing],
                  ['技术', score.breakdown.technique],
                ] as Array<[string, number]>
              ).map(([label, value]) => (
                <div key={label} className="flex items-baseline justify-between gap-1">
                  <span className="text-[11px]" style={{ color: 'var(--m-ink-3)' }}>
                    {label}
                  </span>
                  <span className="m-num text-[12px] font-semibold" style={{ color: 'var(--m-ink-2)' }}>
                    {value.toFixed(1)}
                  </span>
                </div>
              ))}
            </div>
            {readAdvice(analysis?.scoreAdvice).length > 0 ? (
              <ul className="mt-2 space-y-1">
                {readAdvice(analysis?.scoreAdvice).map((line, index) => (
                  <li key={`${line}-${index}`} className="text-[12px] leading-relaxed" style={{ color: 'var(--m-ink-2)' }}>
                    · {line}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[13px] font-medium" style={{ color: 'var(--m-ink)' }}>
              标题
            </span>
            <span className="m-num text-[11px]" style={{ color: draft.title.length > ranges.title.max ? 'var(--m-bad)' : 'var(--m-ink-3)' }}>
              {draft.title.length}/{ranges.title.max}
            </span>
          </div>
          <TextField value={draft.title} onChange={(v) => setField('title', v)} maxLength={ranges.title.max} placeholder="例如：雨停之前" />
          <p className="mt-1.5 text-[11px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
            写这一帧在干什么、像什么，别写成里面有什么。
          </p>
          <div className="mt-2">
            <Button size="sm" variant="quiet" icon={<Icon.sparkles size={15} />} onClick={handleTakeTitle}>
              从故事里取一个
            </Button>
          </div>
          {titleNote ? (
            <p className="mt-1.5 text-[11px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
              {titleNote}
            </p>
          ) : null}
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[13px] font-medium" style={{ color: 'var(--m-ink)' }}>
              故事
            </span>
            <span className="m-num text-[11px]" style={{ color: storyOverLimit ? 'var(--m-bad)' : 'var(--m-ink-3)' }}>
              {draft.story.length}/{ranges.storyMax}
            </span>
          </div>
          <TextField
            value={draft.story}
            onChange={(v) => setField('story', v)}
            multiline
            rows={6}
            placeholder={`围绕照片写一段 ${ranges.storyMin}–${ranges.storyMax} 字的故事或画面叙事`}
          />
        </div>

        <div>
          <span className="mb-1.5 block text-[13px] font-medium" style={{ color: 'var(--m-ink)' }}>
            拍摄手法
          </span>
          <div className="space-y-2">
            <TextField label="构图" value={draft.composition} onChange={(v) => setField('composition', v)} placeholder="三分、对称、留白…" />
            <TextField label="光线" value={draft.lighting} onChange={(v) => setField('lighting', v)} placeholder="侧逆光、窗光、暮色…" />
            <TextField label="色彩" value={draft.color} onChange={(v) => setField('color', v)} placeholder="低饱和、青灰、暖橙…" />
            <TextField label="镜头" value={draft.lens} onChange={(v) => setField('lens', v)} placeholder="35mm 中景、长焦压缩…" />
            <TextField label="后期" value={draft.post} onChange={(v) => setField('post', v)} placeholder="提亮暗部、加轻微颗粒…" />
          </div>
        </div>

        <TextField
          label="标签（逗号分隔）"
          value={draft.tagsText}
          onChange={(v) => setField('tagsText', v)}
          placeholder="晨雾, 归途, 安静"
        />
        <TextField label="氛围" value={draft.mood} onChange={(v) => setField('mood', v)} placeholder="清冷 · 朦胧 · 克制" />
        <TextField label="无障碍描述" value={draft.alt} onChange={(v) => setField('alt', v)} placeholder="一句话客观描述照片内容" />

        {exif ? (
          <div className="rounded-[var(--m-r-md)] px-3 py-2.5" style={{ background: 'var(--m-surface-2)' }}>
            <p className="m-eyebrow mb-1.5">拍摄信息</p>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1">
              <ExifLine label="机身" value={[exif.make, exif.model].filter(Boolean).join(' ')} />
              <ExifLine label="镜头" value={exif.lens ?? ''} />
              <ExifLine label="曝光" value={[formatAperture(exif.aperture), formatShutter(exif.shutter)].filter(Boolean).join(' · ')} />
              <ExifLine label="焦距" value={exif.focal35 ? `${exif.focal35}mm` : exif.focal ? `${Math.round(exif.focal)}mm` : ''} />
            </div>
          </div>
        ) : null}

        {analysis && (analysis.whyGood?.length || analysis.improve?.length || analysis.imitate?.length) ? (
          <div className="space-y-2.5 rounded-[var(--m-r-md)] px-3 py-2.5" style={{ background: 'var(--m-surface-2)' }}>
            <ReadOnlyList title="为什么好" items={analysis.whyGood} />
            <ReadOnlyList title="可以更好" items={analysis.improve} />
            <ReadOnlyList title="可以借鉴" items={analysis.imitate} />
          </div>
        ) : null}

        <div className="rounded-[var(--m-r-md)] px-3 py-2.5" style={{ background: 'var(--m-surface-2)' }}>
          <p className="mb-1.5 text-[12px] font-medium" style={{ color: 'var(--m-ink-2)' }}>
            模型看不了图？用文字描述生成
          </p>
          <TextField
            value={description}
            onChange={setDescription}
            multiline
            rows={3}
            placeholder="例：清晨的村道，薄雾，一个人骑车经过，逆光，画面偏青灰"
          />
          <div className="mt-2">
            <Button size="sm" variant="secondary" loading={describing} onClick={() => void handleDescribe()}>
              用描述生成
            </Button>
          </div>
        </div>

      </div>

      <ConfirmDialog
        open={closeConfirm}
        title="还有改动没写完"
        description="这一版的改动还在自动保存队列里。现在关掉可能丢掉最后的几处修改，先等一下再关更稳。"
        confirmLabel="仍然关闭"
        cancelLabel="继续编辑"
        danger
        onCancel={() => setCloseConfirm(false)}
        onConfirm={forceClose}
      />
    </Sheet>
  );
}

function ExifLine({ label, value }: { label: string; value: string }): React.ReactElement | null {
  if (!value) return null;
  return (
    <div className="flex min-w-0 items-baseline gap-1.5">
      <span className="shrink-0 text-[11px]" style={{ color: 'var(--m-ink-3)' }}>
        {label}
      </span>
      <span className="truncate text-[12px]" style={{ color: 'var(--m-ink-2)' }}>
        {value}
      </span>
    </div>
  );
}

function ReadOnlyList({ title, items }: { title: string; items?: string[] }): React.ReactElement | null {
  if (!items || items.length === 0) return null;
  return (
    <div>
      <p className="mb-1 text-[11px]" style={{ color: 'var(--m-ink-3)' }}>
        {title}
      </p>
      <ul className="space-y-1">
        {items.map((item, index) => (
          <li key={`${item}-${index}`} className="text-[12px] leading-relaxed" style={{ color: 'var(--m-ink-2)' }}>
            · {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ 批量标签 */

const KEEP_MOOD = '__keep__';
const EXTRA_MOODS = ['安静', '热烈', '克制的怀旧', '潮湿的夜色', '轻快的日常'];

interface BatchTagsSheetProps {
  photos: Photo[];
  onClose: () => void;
  onDone: () => void;
}

function BatchTagsSheet({ photos, onClose, onDone }: BatchTagsSheetProps): React.ReactElement {
  const toast = useToast();
  const [addText, setAddText] = useState('');
  const [removing, setRemoving] = useState<Set<string>>(() => new Set());
  const [mood, setMood] = useState(KEEP_MOOD);
  const [busy, setBusy] = useState(false);

  const tagCounts = useMemo(() => {
    const counter = new Map<string, number>();
    for (const photo of photos) {
      for (const tag of photo.analysis?.tags ?? []) {
        const key = tag.trim();
        if (!key) continue;
        counter.set(key, (counter.get(key) ?? 0) + 1);
      }
    }
    return [...counter.entries()].sort((a, b) => b[1] - a[1]).slice(0, 24);
  }, [photos]);

  const moodCounts = useMemo(() => {
    const set = new Set<string>();
    for (const photo of photos) {
      const value = photo.analysis?.mood?.trim();
      if (value) set.add(value);
    }
    return [...set].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));
  }, [photos]);

  const parsed = useMemo(
    () =>
      addText
        .split(/[,，、\s]+/)
        .map((tag) => tag.trim().replace(/^#/, ''))
        .filter(Boolean)
        .slice(0, 8),
    [addText],
  );

  const editable = useMemo(() => photos.filter((photo) => photo.analysis), [photos]);
  const nothingToDo = parsed.length === 0 && removing.size === 0 && mood === KEEP_MOOD;

  const handleApply = useCallback(async () => {
    if (editable.length === 0) {
      toast('所选照片还没有文案', '先跑一次生成，再来改标签');
      return;
    }
    setBusy(true);
    try {
      for (const photo of editable) {
        const analysis = photo.analysis;
        if (!analysis) continue;
        const kept = (analysis.tags ?? []).filter((tag) => !removing.has(tag.trim()));
        const merged: string[] = [];
        for (const tag of [...kept, ...parsed]) {
          if (tag && !merged.includes(tag)) merged.push(tag);
        }
        await PhotoRepository.update(photo.id, {
          analysis: {
            ...analysis,
            tags: merged.slice(0, 10),
            mood: mood === KEEP_MOOD ? analysis.mood : mood,
          },
        });
      }
      successFeedback();
      toast(`已更新 ${editable.length} 张`, '标签与氛围已写进这些照片', 'good');
      onDone();
      onClose();
    } catch (error) {
      toast('批量更新失败', errorMessage(error, '请再试一次'), 'bad');
    } finally {
      setBusy(false);
    }
  }, [editable, mood, onClose, onDone, parsed, removing, toast]);

  return (
    <Sheet
      open
      onClose={onClose}
      title="批量标签"
      subtitle={`对选中的 ${photos.length} 张照片统一加词、去词、换氛围。`}
      footer={
        <div className="flex gap-2">
          <Button block size="lg" variant="secondary" onClick={onClose}>
            取消
          </Button>
          <Button block size="lg" variant="primary" loading={busy} disabled={nothingToDo} onClick={() => void handleApply()}>
            应用到 {editable.length} 张
          </Button>
        </div>
      }
    >
      <div className="space-y-5 pb-3">
        <div>
          <p className="mb-1.5 text-[13px] font-medium" style={{ color: 'var(--m-ink)' }}>
            加这些标签
          </p>
          <TextField value={addText} onChange={setAddText} placeholder="用逗号分隔，比如：夜景, 长曝光, 城市" />
          {parsed.length > 0 ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {parsed.map((tag) => (
                <span
                  key={tag}
                  className="rounded-full px-2 py-0.5 text-[11px]"
                  style={{ background: 'var(--m-copper-soft)', color: 'var(--m-copper-ink)' }}
                >
                  #{tag}
                </span>
              ))}
            </div>
          ) : null}
        </div>

        <div>
          <p className="mb-1.5 text-[13px] font-medium" style={{ color: 'var(--m-ink)' }}>
            点一下去掉这些标签
          </p>
          {tagCounts.length === 0 ? (
            <p className="text-[12px]" style={{ color: 'var(--m-ink-3)' }}>
              所选照片还没有标签。
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {tagCounts.map(([tag, count]) => {
                const active = removing.has(tag);
                return (
                  <div key={tag} className="min-h-[44px]">
                    <Chip
                      active={active}
                      onClick={() =>
                        setRemoving((prev) => {
                          const next = new Set(prev);
                          if (next.has(tag)) next.delete(tag);
                          else next.add(tag);
                          return next;
                        })
                      }
                    >
                      <span style={{ textDecoration: active ? 'line-through' : 'none' }}>#{tag}</span>
                      <span className="ml-1 opacity-60">{count}</span>
                    </Chip>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div>
          <p className="mb-1.5 text-[13px] font-medium" style={{ color: 'var(--m-ink)' }}>
            氛围
          </p>
          <div className="flex flex-wrap gap-1.5">
            {[KEEP_MOOD, ...moodCounts, ...EXTRA_MOODS].map((item) => (
              <div key={item} className="min-h-[44px]">
                <Chip active={mood === item} onClick={() => setMood(item)}>
                  {item === KEEP_MOOD ? '保持各自的氛围' : item}
                </Chip>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ 主页面 */

export function WorkbenchPage(): React.ReactElement {
  const { projectId: routeProjectId } = useParams<{ projectId: string }>();
  const projectId = routeProjectId ?? '';
  const navigate = useNavigate();
  const toast = useToast();

  const mountedRef = useRef(true);
  const stopRef = useRef(false);
  const busyRef = useRef<'batch' | 'regen' | 'score' | null>(null);
  const viewRestoredRef = useRef(false);
  const suppressClickRef = useRef(false);

  const [status, setStatus] = useState<'loading' | 'ready' | 'missing'>('loading');
  const [project, setProject] = useState<import('@/core/types/domain').Project | null>(null);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [photosPending, setPhotosPending] = useState(true);

  const [workFilter, setWorkFilter] = useState<WorkbenchFilter>({ ...EMPTY_FILTER });
  const [sortId, setSortId] = useState<string>(DEFAULT_SORT_ID);
  const [columns, setColumns] = useState<2 | 3>(2);
  const [keyword, setKeyword] = useState('');
  const debouncedKeyword = useDebounced(keyword, 220);

  const [selectMode, setSelectMode] = useState(false);
  const [anchorId, setAnchorId] = useState<string | null>(null);

  const [filterOpen, setFilterOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [batchTagsOpen, setBatchTagsOpen] = useState(false);
  const [chapterOpen, setChapterOpen] = useState(false);
  const [chapterCreateOpen, setChapterCreateOpen] = useState(false);
  const [chapterTitle, setChapterTitle] = useState('');
  const [clinicOpen, setClinicOpen] = useState(false);
  const [clinic, setClinic] = useState<TitleClinicResult | null>(null);
  const [clinicBusy, setClinicBusy] = useState(false);
  const [adopted, setAdopted] = useState<Set<string>>(() => new Set());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteMode, setDeleteMode] = useState<'selected' | 'all' | null>(null);
  const [regenConfirm, setRegenConfirm] = useState<RegeneratePlan | null>(null);

  const [chapters, setChapters] = useState<BookChapter[]>([]);
  const [genSettings, setGenSettings] = useState<GenSettings>(FALLBACK_GEN_SETTINGS);

  const [job, setJob] = useState<PhotoJobProgress>({ kind: null, done: 0, total: 0 });
  const [stopping, setStopping] = useState(false);
  const [scoring, setScoring] = useState(false);
  const [scoringDone, setScoringDone] = useState(0);
  const [scoringTotal, setScoringTotal] = useState(0);
  const [undo, setUndo] = useState<UndoState | null>(null);
  const [uploadItems, setUploadItems] = useState<UploadItem[]>([]);

  const uploadQueueRef = useRef<Array<{ itemId: string; file: File }>>([]);
  const uploadRunningRef = useRef(false);
  const uploadSeqRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const undoIdsRef = useRef<string[]>([]);

  const editingPhoto = useMemo(() => photos.find((photo) => photo.id === editingId) ?? null, [editingId, photos]);

  /* ---------------------------------------------------------- 统计 */

  const stats = useMemo(() => {
    let success = 0;
    let failed = 0;
    let processing = 0;
    let selected = 0;
    for (const photo of photos) {
      if (photo.status === 'success') success += 1;
      else if (photo.status === 'failed') failed += 1;
      else if (photo.status === 'processing') processing += 1;
      if (photo.selected) selected += 1;
    }
    return { total: photos.length, success, failed, processing, selected };
  }, [photos]);

  const doneRatio = stats.total === 0 ? 0 : stats.success / stats.total;

  const chapterOf = useMemo(() => chapterMap(chapters), [chapters]);
  const chapterSummaries = useMemo(() => summarizeChapters(chapters), [chapters]);

  const effectiveFilter = useMemo<WorkbenchFilter>(
    () => ({ ...workFilter, keyword: workFilter.keyword || debouncedKeyword }),
    [workFilter, debouncedKeyword],
  );

  const activeFilterCount = useMemo(() => countActiveFilters(effectiveFilter), [effectiveFilter]);

  const filteredPhotos = useMemo(
    () => sortPhotos(filterPhotos(photos, effectiveFilter, { chapterOf }), sortId),
    [photos, effectiveFilter, chapterOf, sortId],
  );

  // 照片多的时候不再一次把几十上百张卡全挂上去：
  // 每张卡都是一个 <img>＋若干内联样式，安卓 WebView 上 100 张就是几百个合成层，
  // 滚动时每一帧都要重新算布局，红米 8A 那种机器会掉到十几帧。
  // 先摆 24 张，滚到哨兵再续 —— 用户看到的顺序与张数都不变，只是晚一点生成。
  const [visibleCount, setVisibleCount] = useState(GRID_PAGE);
  const gridSentinelRef = useRef<HTMLDivElement | null>(null);
  const shownPhotos = useMemo(
    () => (filteredPhotos.length <= visibleCount ? filteredPhotos : filteredPhotos.slice(0, visibleCount)),
    [filteredPhotos, visibleCount],
  );
  const hasMorePhotos = filteredPhotos.length > shownPhotos.length;

  // 换筛选/排序/列数就从第一屏重新开始
  useEffect(() => {
    setVisibleCount(GRID_PAGE);
  }, [filteredPhotos]);

  useEffect(() => {
    const node = gridSentinelRef.current;
    if (!node || !hasMorePhotos) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((prev) => prev + GRID_PAGE);
        }
      },
      { rootMargin: '320px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMorePhotos, shownPhotos.length]);

  const visibleSelectedCount = useMemo(() => filteredPhotos.filter((photo) => photo.selected).length, [filteredPhotos]);
  const generatedSelectedCount = useMemo(
    () => photos.filter((photo) => photo.selected && Boolean(photo.analysis?.title || photo.analysis?.story)).length,
    [photos],
  );
  const unscoredCount = useMemo(
    () => photos.filter((photo) => photo.status === 'success' && photo.analysis && !photo.analysis.score).length,
    [photos],
  );
  const propTitleCount = useMemo(
    () => photos.filter((photo) => photo.analysis?.title && isPropLabelTitle(photo.analysis.title)).length,
    [photos],
  );
  const titleWarnings = useMemo(
    () => quickTitleWarnings(photos, genSettings.titleRange),
    [photos, genSettings.titleRange],
  );
  const projectTags = useMemo(() => collectTags(photos), [photos]);

  const running = job.kind !== null;
  const chapterTargets = useMemo(() => {
    const selected = photos.filter((photo) => photo.selected).map((photo) => photo.id);
    if (selected.length > 0) return selected;
    if (anchorId && photos.some((photo) => photo.id === anchorId)) return [anchorId];
    return [];
  }, [photos, anchorId]);

  /* ---------------------------------------------------------- 加载 */

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopRef.current = true;
    };
  }, []);

  const reloadPhotos = useCallback(async () => {
    try {
      const list = await PhotoRepository.listByProject(projectId);
      if (mountedRef.current) setPhotos(list);
    } catch {
      /* 保留本地状态，等下一次刷新 */
    }
  }, [projectId]);

  const reloadChapters = useCallback(async () => {
    try {
      const book = await readBook(projectId);
      if (mountedRef.current) setChapters(book?.chapters ?? []);
    } catch {
      if (mountedRef.current) setChapters([]);
    }
  }, [projectId]);

  const loadPhotos = useCallback(async () => {
    setPhotosPending(true);
    try {
      const list = await Promise.race([
        PhotoRepository.listByProject(projectId),
        new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 8000)),
      ]);
      if (!mountedRef.current) return;
      if (Array.isArray(list)) setPhotos(list);
    } catch (error) {
      if (mountedRef.current) toast('读取照片失败', errorMessage(error, '请下拉刷新'), 'bad');
    } finally {
      if (mountedRef.current) setPhotosPending(false);
    }
  }, [projectId, toast]);

  useEffect(() => {
    let alive = true;
    if (!projectId) {
      setStatus('missing');
      setPhotosPending(false);
      return () => {
        alive = false;
      };
    }
    void (async () => {
      try {
        window.localStorage.setItem(STORAGE_KEY_LAST_PROJECT, projectId);
      } catch {
        /* 忽略 */
      }
      const cached = recallProject(projectId);
      if (cached && alive) {
        setProject(cached);
        setStatus('ready');
      }
      try {
        const loaded = await ProjectRepository.get(projectId);
        if (!alive) return;
        if (!loaded) {
          setStatus('missing');
          setPhotosPending(false);
          return;
        }
        setProject(loaded);
        rememberProject(loaded);
        setStatus('ready');
      } catch (error) {
        if (alive) {
          setStatus('missing');
          toast('读取项目失败', errorMessage(error, '请返回列表重试'), 'bad');
        }
        setPhotosPending(false);
        return;
      }
      await loadPhotos();
      void loadSettings()
        .then((settings: AppSettings) => {
          if (!alive) return;
          setGenSettings({
            concurrency: settings.concurrency ?? FALLBACK_GEN_SETTINGS.concurrency,
            timeoutMs: settings.timeoutMs ?? FALLBACK_GEN_SETTINGS.timeoutMs,
            maxRetries: settings.maxRetries ?? FALLBACK_GEN_SETTINGS.maxRetries,
            titleStyle: settings.titleStyle ?? FALLBACK_GEN_SETTINGS.titleStyle,
            titleRange: clampTitleRange(settings.titleRange),
            narrativeStyle: settings.narrativeStyle ?? FALLBACK_GEN_SETTINGS.narrativeStyle,
            storyLength: settings.storyLength ?? FALLBACK_GEN_SETTINGS.storyLength,
          });
        })
        .catch(() => undefined);
      void reloadChapters();
      void repairStuckPhotos(projectId)
        .then(async (fixed) => {
          if (fixed > 0 && alive) {
            await reloadPhotos();
            toast(`恢复了 ${fixed} 张被中断的照片`, '可以直接重试', 'info');
          }
        })
        .catch(() => undefined);
    })();
    return () => {
      alive = false;
    };
  }, [projectId, loadPhotos, reloadChapters, reloadPhotos, toast]);

  useEffect(() => {
    if (!projectId || viewRestoredRef.current) return;
    viewRestoredRef.current = true;
    try {
      const stored = loadView(projectId);
      if (stored) {
        setWorkFilter({ ...EMPTY_FILTER, ...stored.filter });
        setSortId(stored.sortId || DEFAULT_SORT_ID);
        if (stored.columns === 3) setColumns(3);
      }
    } catch {
      /* 读不到就用默认视图 */
    }
  }, [projectId]);

  const skipFirstSaveRef = useRef(true);
  useEffect(() => {
    if (!projectId) return;
    if (skipFirstSaveRef.current) {
      skipFirstSaveRef.current = false;
      return;
    }
    try {
      saveView(projectId, { filter: workFilter, sortId, columns });
    } catch {
      /* 存不下不影响当前使用 */
    }
  }, [projectId, workFilter, sortId, columns]);

  useEffect(() => {
    if (!undo) return;
    undoIdsRef.current = undo.ids;
    const timer = window.setTimeout(() => {
      setUndo(null);
      undoIdsRef.current = [];
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [undo]);

  /* ---------------------------------------------------------- 章节 */

  const persistChapters = useCallback(
    async (next: BookChapter[]) => {
      const cleaned = pruneChapters(next, new Set(photos.map((photo) => photo.id)));
      setChapters(cleaned);
      try {
        await writeBook({ projectId, chapters: cleaned, updatedAt: Date.now() });
      } catch {
        toast('章节没存上，请再试一次', undefined, 'bad');
        await reloadChapters();
      }
    },
    [photos, projectId, reloadChapters, toast],
  );

  /* ---------------------------------------------------------- 上传 */

  const pumpUploads = useCallback(async () => {
    if (uploadRunningRef.current) return;
    uploadRunningRef.current = true;
    try {
      for (;;) {
        const next = uploadQueueRef.current.shift();
        if (!next) break;
        if (!mountedRef.current) break;
        setUploadItems((prev) =>
          prev.map((item) => (item.id === next.itemId ? { ...item, stage: 'decoding', progress: 0, error: null } : item)),
        );
        try {
          const photo = await uploadOnePhoto(next.file, projectId, (stage, progress) => {
            if (!mountedRef.current) return;
            setUploadItems((prev) => prev.map((item) => (item.id === next.itemId ? { ...item, stage, progress } : item)));
          });
          if (!mountedRef.current) return;
          setPhotos((prev) => [...prev, photo]);
          setUploadItems((prev) => prev.filter((item) => item.id !== next.itemId));
          successFeedback();
        } catch (error) {
          if (!mountedRef.current) return;
          const message = errorLabel(error, '这张照片没有上传成功');
          setUploadItems((prev) =>
            prev.map((item) => (item.id === next.itemId ? { ...item, stage: 'failed', progress: 0, error: message } : item)),
          );
        }
      }
    } finally {
      uploadRunningRef.current = false;
    }
  }, [projectId]);

  const enqueueFiles = useCallback(
    (files: File[]) => {
      if (files.length === 0) return;
      const items: UploadItem[] = files.map((file) => {
        uploadSeqRef.current += 1;
        return {
          id: `up-${Date.now()}-${uploadSeqRef.current}`,
          fileName: file.name,
          stage: 'decoding' as UploadStage,
          progress: 0,
          error: null,
          file,
        };
      });
      setUploadItems((prev) => [...prev, ...items]);
      for (const item of items) uploadQueueRef.current.push({ itemId: item.id, file: item.file });
      void pumpUploads();
    },
    [pumpUploads],
  );

  const retryUpload = useCallback(
    (itemId: string) => {
      const target = uploadItems.find((item) => item.id === itemId);
      if (!target) return;
      uploadQueueRef.current.push({ itemId, file: target.file });
      void pumpUploads();
    },
    [pumpUploads, uploadItems],
  );

  const dismissUpload = useCallback((itemId: string) => {
    setUploadItems((prev) => prev.filter((item) => item.id !== itemId));
  }, []);

  const openFilePicker = useCallback(() => {
    tapFeedback();
    fileInputRef.current?.click();
  }, []);

  /* ---------------------------------------------------------- 生成与评分 */

  const handleBatchGenerate = useCallback(async () => {
    if (busyRef.current) {
      toast('正在生成，先等这一批跑完', '同时跑两批会让请求翻倍，也更难停');
      return;
    }
    const targets = photos.filter((photo) => photo.selected && isRegenerable(photo));
    if (targets.length === 0) {
      toast('没有待处理的照片', '请先选择未处理或失败的照片');
      return;
    }
    busyRef.current = 'batch';
    stopRef.current = false;
    setStopping(false);
    setJob({ kind: 'batch', done: 0, total: targets.length });
    const startedAt = Date.now();
    try {
      const summary = await runBatchAnalysis({
        photos: targets,
        concurrency: genSettings.concurrency,
        maxRetries: genSettings.maxRetries,
        timeoutMs: genSettings.timeoutMs,
        style: {
          titleStyle: genSettings.titleStyle,
          titleRange: genSettings.titleRange,
          narrativeStyle: genSettings.narrativeStyle,
          storyLength: genSettings.storyLength,
          existingTitles: photos
            .map((photo) => photo.analysis?.title)
            .filter((title): title is string => Boolean(title)),
          pageHint: project ? pageHint(project.exportSettings) : undefined,
        },
        onPhotoStart: (id) => {
          if (!mountedRef.current) return;
          setPhotos((prev) => prev.map((photo) => (photo.id === id ? { ...photo, status: 'processing' } : photo)));
        },
        onPhotoSuccess: (id, _result, persisted) => {
          if (!mountedRef.current) return;
          if (persisted) setPhotos((prev) => prev.map((photo) => (photo.id === id ? persisted : photo)));
          else setPhotos((prev) => prev.map((photo) => (photo.id === id ? { ...photo, status: 'success' } : photo)));
          setJob((prev) => ({ ...prev, done: prev.done + 1 }));
        },
        onPhotoError: (id, _error, persisted) => {
          if (!mountedRef.current) return;
          if (persisted) setPhotos((prev) => prev.map((photo) => (photo.id === id ? persisted : photo)));
          else setPhotos((prev) => prev.map((photo) => (photo.id === id ? { ...photo, status: 'failed' } : photo)));
          setJob((prev) => ({ ...prev, done: prev.done + 1 }));
        },
        shouldStop: () => stopRef.current,
      });
      await reloadPhotos();
      const seconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
      if (summary.canceled > 0) {
        toast(`已停止：成功 ${summary.succeeded} / 失败 ${summary.failed}`, `${summary.canceled} 张未开始处理`);
      } else {
        toast(
          `生成完成：成功 ${summary.succeeded} / 失败 ${summary.failed}`,
          `耗时 ${seconds} 秒`,
          summary.failed > 0 ? 'info' : 'good',
        );
      }
      if (summary.succeeded > 0) successFeedback();
    } catch (error) {
      toast('批量生成中断', errorMessage(error, '已经写好的部分都保留着'), 'bad');
      await reloadPhotos();
    } finally {
      if (busyRef.current === 'batch') busyRef.current = null;
      if (mountedRef.current) {
        setJob({ kind: null, done: 0, total: 0 });
        setStopping(false);
      }
    }
  }, [genSettings, photos, project, reloadPhotos, toast]);

  const runRegenerate = useCallback(
    async (plan: RegeneratePlan) => {
      if (busyRef.current) {
        toast('正在生成，先等这一批跑完', '同时跑两批会让请求翻倍，也更难停');
        return;
      }
      busyRef.current = 'regen';
      stopRef.current = false;
      setStopping(false);
      setRegenConfirm(null);
      setJob({ kind: 'regen', done: 0, total: plan.targets.length });
      try {
        const summary = await runBatchAnalysis({
          photos: plan.targets,
          concurrency: genSettings.concurrency,
          maxRetries: genSettings.maxRetries,
          timeoutMs: genSettings.timeoutMs,
          style: {
            titleStyle: genSettings.titleStyle,
            titleRange: genSettings.titleRange,
            narrativeStyle: genSettings.narrativeStyle,
            storyLength: genSettings.storyLength,
            existingTitles: plan.existingTitles,
            pageHint: project ? pageHint(project.exportSettings) : undefined,
          },
          onPhotoStart: (id) => {
            if (!mountedRef.current) return;
            setPhotos((prev) => prev.map((photo) => (photo.id === id ? { ...photo, status: 'processing' } : photo)));
          },
          onPhotoSuccess: (id, _result, persisted) => {
            if (!mountedRef.current) return;
            if (persisted) setPhotos((prev) => prev.map((photo) => (photo.id === id ? persisted : photo)));
            else setPhotos((prev) => prev.map((photo) => (photo.id === id ? { ...photo, status: 'success' } : photo)));
            setJob((prev) => ({ ...prev, done: prev.done + 1 }));
          },
          onPhotoError: (id, _error, persisted) => {
            if (!mountedRef.current) return;
            if (persisted) setPhotos((prev) => prev.map((photo) => (photo.id === id ? persisted : photo)));
            else setPhotos((prev) => prev.map((photo) => (photo.id === id ? { ...photo, status: 'failed' } : photo)));
            setJob((prev) => ({ ...prev, done: prev.done + 1 }));
          },
          shouldStop: () => stopRef.current,
        });
        await reloadPhotos();
        if (summary.canceled > 0) {
          toast(`已停止：成功 ${summary.succeeded} / 失败 ${summary.failed}`, `${summary.canceled} 张未开始处理`);
        } else {
          toast(
            `重新生成完成：成功 ${summary.succeeded} / 失败 ${summary.failed}`,
            summary.failed > 0 ? '失败的可以单独重试' : '文字都是新写的',
            summary.failed > 0 ? 'info' : 'good',
          );
        }
        if (summary.succeeded > 0) successFeedback();
      } catch (error) {
        toast('重新生成中断', errorMessage(error, '已经写好的部分都保留着'), 'bad');
        await reloadPhotos();
      } finally {
        if (busyRef.current === 'regen') busyRef.current = null;
        if (mountedRef.current) {
          setJob({ kind: null, done: 0, total: 0 });
          setStopping(false);
        }
      }
    },
    [genSettings, project, reloadPhotos, toast],
  );

  const handleStop = useCallback(() => {
    if (!busyRef.current) return;
    stopRef.current = true;
    setStopping(true);
    toast('正在停止…', '已在处理的照片会完成本次请求');
  }, [toast]);

  const handleRegenerateSelected = useCallback(() => {
    const plan = planSelectedRegenerate(photos);
    if (plan.targets.length === 0) {
      toast('没有勾选照片', '先勾选要重新生成的照片');
      return;
    }
    if (running) {
      toast('还有任务在跑', '等它结束，或先停止');
      return;
    }
    const confirm = describeRegenerateConfirm(plan);
    if (confirm.needed) setRegenConfirm(plan);
    else void runRegenerate(plan);
  }, [photos, running, runRegenerate, toast]);

  const handleRegenerateAll = useCallback(() => {
    const plan = planRegenerateAll(photos);
    if (plan.targets.length === 0) {
      toast('没有可重生成的照片', '先批量生成，再用这里重跑');
      return;
    }
    if (running) {
      toast('还有任务在跑', '等它结束，或先停止');
      return;
    }
    void runRegenerate(plan);
  }, [photos, running, runRegenerate, toast]);

  const handleRetryFailed = useCallback(() => {
    const plan = planRetryFailed(photos);
    if (plan.targets.length === 0) {
      toast('没有失败的照片', '全部照片都处理完了');
      return;
    }
    if (running) {
      toast('还有任务在跑', '等它结束，或先停止');
      return;
    }
    const confirm = describeRegenerateConfirm(plan);
    if (confirm.needed) setRegenConfirm(plan);
    else void runRegenerate(plan);
  }, [photos, running, runRegenerate, toast]);

  const handleScore = useCallback(
    async (id: string): Promise<boolean> => {
      const target = photos.find((photo) => photo.id === id);
      if (!target?.analysis) {
        toast('这张照片还没有文字内容', '请先「重新生成」，再评分');
        return false;
      }
      try {
        const asset = await AssetRepository.get(id, 'ai');
        if (!asset) throw new Error('找不到这张照片的识别用图');
        const result = await scorePhoto(id, asset.blob, asset.mime);
        if (!result.ok) {
          toast('评分失败', PHOTO_ERROR_LABELS[result.error.code] ?? result.error.message, 'bad');
          return false;
        }
        // 串行评分期间用户可能已经改过这张；必须重读后合并，不能拿列表里的旧对象覆盖。
        const fresh = await PhotoRepository.get(id);
        const base = fresh?.analysis ?? target.analysis;
        const updated = await PhotoRepository.update(id, {
          analysis: { ...base, score: result.score, scoreAdvice: result.scoreAdvice },
        });
        if (mountedRef.current) {
          setPhotos((prev) => prev.map((photo) => (photo.id === id ? updated : photo)));
        }
        return true;
      } catch (error) {
        toast('评分失败', errorMessage(error, '请再试一次'), 'bad');
        return false;
      }
    },
    [photos, toast],
  );

  const handleBatchScore = useCallback(async () => {
    if (busyRef.current) {
      toast('正在生成，先等这一批跑完', '评分和生成同时跑会把请求挤爆');
      return;
    }
    const targets = photos.filter((photo) => photo.status === 'success' && photo.analysis && !photo.analysis.score);
    if (targets.length === 0) {
      toast('没有需要评分的照片', '已生成的照片都已有评分');
      return;
    }
    busyRef.current = 'score';
    stopRef.current = false;
    setScoring(true);
    setScoringDone(0);
    setScoringTotal(targets.length);
    let done = 0;
    let scored = 0;
    let stopped = false;
    try {
      for (const photo of targets) {
        if (stopRef.current || !mountedRef.current) {
          stopped = true;
          break;
        }
        const ok = await handleScore(photo.id);
        done += 1;
        if (mountedRef.current) setScoringDone(done);
        if (ok) {
          scored += 1;
          successFeedback();
          toast(`评分 ${done}/${targets.length}`, photo.fileName, 'good');
        }
      }
      if (stopped) toast('已停止评分', `已补 ${scored} 张，剩下的没动`);
      else toast('评分完成', `共处理 ${done} 张，成功 ${scored} 张`, 'good');
    } finally {
      if (busyRef.current === 'score') busyRef.current = null;
      if (mountedRef.current) {
        setScoring(false);
        setScoringDone(0);
        setScoringTotal(0);
      }
    }
  }, [handleScore, photos, toast]);

  /* ---------------------------------------------------------- 单张操作 */

  const handleRetryOne = useCallback(
    async (id: string) => {
      try {
        setPhotos((prev) => prev.map((photo) => (photo.id === id ? { ...photo, status: 'processing', error: undefined } : photo)));
        await PhotoRepository.update(id, { status: 'processing', error: undefined });
        const asset = await AssetRepository.get(id, 'ai');
        if (!asset) throw new Error('找不到这张照片的识别用图');
        const style = await loadAnalyzeStyle(
          photos.map((photo) => photo.analysis?.title).filter((title): title is string => Boolean(title)),
        );
        const result = await analyzePhotoLocally(id, asset.blob, asset.mime, undefined, style);
        if (!result.ok) {
          await PhotoRepository.update(id, { status: 'failed', error: result.error });
          toast('重新生成失败', PHOTO_ERROR_LABELS[result.error.code] ?? result.error.message, 'bad');
          await reloadPhotos();
          return;
        }
        const stamp = Date.now();
        const updated = await PhotoRepository.update(id, {
          status: 'success',
          analysis: result.analysis,
          error: undefined,
          isEdited: false,
          meta: {
            model: result.meta?.model ?? '',
            promptVersion: result.meta?.promptVersion ?? '',
            temperature: result.meta?.temperature ?? 0.7,
            source: 'vision',
            createdAt: stamp,
            updatedAt: stamp,
            warnings: result.meta?.warnings,
            usage: result.usage,
          },
        });
        if (mountedRef.current) setPhotos((prev) => prev.map((photo) => (photo.id === id ? updated : photo)));
        successFeedback();
        toast('已重新生成', updated.fileName, 'good');
      } catch (error) {
        const fallback: PhotoError = {
          code: 'UNKNOWN',
          message: errorMessage(error, '重新生成失败'),
          retryable: true,
          at: Date.now(),
        };
        await PhotoRepository.update(id, { status: 'failed', error: fallback }).catch(() => undefined);
        toast('重新生成失败', fallback.message, 'bad');
        await reloadPhotos();
      }
    },
    [photos, reloadPhotos, toast],
  );

  const handleToggleSelect = useCallback(
    async (id: string) => {
      const target = photos.find((photo) => photo.id === id);
      if (!target) return;
      tapFeedback();
      try {
        const updated = await PhotoRepository.update(id, { selected: !target.selected });
        if (mountedRef.current) setPhotos((prev) => prev.map((photo) => (photo.id === id ? updated : photo)));
      } catch (error) {
        toast('更新勾选失败', errorMessage(error, '请再试一次'), 'bad');
      }
    },
    [photos, toast],
  );

  const handleSelectAllVisible = useCallback(async () => {
    const ids = filteredPhotos.map((photo) => photo.id);
    if (ids.length === 0) {
      toast('当前没有可勾选的照片', '换一个筛选条件或清空搜索');
      return;
    }
    try {
      await PhotoRepository.updateMany(ids, { selected: true });
      const set = new Set(ids);
      setPhotos((prev) => prev.map((photo) => (set.has(photo.id) ? { ...photo, selected: true } : photo)));
      setSelectMode(true);
      tapFeedback();
      toast(`已勾选 ${ids.length} 张`, activeFilterCount > 0 ? '只含当前筛出来的照片' : undefined);
    } catch (error) {
      toast('全选失败', errorMessage(error, '请再试一次'), 'bad');
    }
  }, [activeFilterCount, filteredPhotos, toast]);

  const handleClearSelection = useCallback(async () => {
    try {
      await PhotoRepository.updateMany(photos.map((photo) => photo.id), { selected: false });
      setPhotos((prev) => prev.map((photo) => ({ ...photo, selected: false })));
      setSelectMode(false);
      setAnchorId(null);
    } catch (error) {
      toast('清空选择失败', errorMessage(error, '请再试一次'), 'bad');
    }
  }, [photos, toast]);

  const applySelection = useCallback(async (ids: string[]) => {
    await PhotoRepository.updateMany(photos.map((photo) => photo.id), { selected: false });
    await PhotoRepository.updateMany(ids, { selected: true });
    const set = new Set(ids);
    if (mountedRef.current) {
      setPhotos((prev) => prev.map((photo) => ({ ...photo, selected: set.has(photo.id) })));
      setSelectMode(ids.length > 0);
    }
  }, [photos]);

  const handleSelectByScore = useCallback(
    async (minScore: number) => {
      const hits = photos
        .filter((photo) => (photo.analysis?.score?.overall ?? -1) >= minScore)
        .map((photo) => photo.id);
      if (hits.length === 0) {
        toast(`没有 ${minScore} 分以上的照片`, '先去评分页补评分');
        return;
      }
      try {
        await applySelection(hits);
        tapFeedback();
        toast(`已选 ${hits.length} 张`, `评分 ≥ ${minScore} 的照片`);
      } catch (error) {
        toast('选择失败', errorMessage(error, '请再试一次'), 'bad');
      }
    },
    [applySelection, photos, toast],
  );

  const handleSmartSelect = useCallback(
    async (target: number) => {
      const pool = photos.filter((photo) => photo.status === 'success' && photo.analysis?.score);
      if (pool.length === 0) {
        toast('还没有可用于精选的评分', '先在评分页批量补分');
        return;
      }
      const sorted = [...pool].sort(
        (a, b) => (b.analysis?.score?.overall ?? 0) - (a.analysis?.score?.overall ?? 0),
      );
      const cap = Math.max(1, Math.ceil(target / 3));
      const used = new Map<string, number>();
      const picked: string[] = [];
      for (const photo of sorted) {
        if (picked.length >= target) break;
        const key = photo.analysis?.tags?.[0] ?? photo.analysis?.mood ?? '';
        const count = used.get(key) ?? 0;
        if (key && count >= cap && sorted.length > target) continue;
        used.set(key, count + 1);
        picked.push(photo.id);
      }
      if (picked.length < target) {
        for (const photo of sorted) {
          if (picked.length >= target) break;
          if (!picked.includes(photo.id)) picked.push(photo.id);
        }
      }
      try {
        await applySelection(picked);
        tapFeedback();
        toast(`已精选 ${picked.length} 张`, '按评分从高到低，同题材最多占三分之一');
      } catch (error) {
        toast('精选失败', errorMessage(error, '请再试一次'), 'bad');
      }
    },
    [applySelection, photos, toast],
  );

  const startSoftDelete = useCallback(
    async (ids: string[], label: string) => {
      if (ids.length === 0) {
        toast('没有可删除的照片', '先勾选照片，或改用「全部删除」');
        return;
      }
      try {
        await PhotoRepository.softDelete(ids);
        const set = new Set(ids);
        if (mountedRef.current) {
          setPhotos((prev) => prev.filter((photo) => !set.has(photo.id)));
          setUndo({ ids, label });
        }
        toast(label, '8 秒内可撤销，也可以在「回收站」里找回');
      } catch (error) {
        toast('删除失败', errorMessage(error, '请再试一次'), 'bad');
        await reloadPhotos();
      }
    },
    [reloadPhotos, toast],
  );

  const handleUndo = useCallback(async () => {
    const ids = undoIdsRef.current;
    setUndo(null);
    undoIdsRef.current = [];
    if (ids.length === 0) return;
    try {
      await PhotoRepository.restore(ids);
      await reloadPhotos();
      successFeedback();
      toast('已恢复', `找回 ${ids.length} 张`);
    } catch (error) {
      toast('恢复失败', errorMessage(error, '请到「回收站」里找回'), 'bad');
    }
  }, [reloadPhotos, toast]);

  const handleSetCover = useCallback(
    async (id: string) => {
      try {
        const updated = await ProjectRepository.update(projectId, { coverPhotoId: id });
        setProject(updated);
        rememberProject(updated);
        successFeedback();
        toast('已设为封面', undefined, 'good');
      } catch (error) {
        toast('设置封面失败', errorMessage(error, '请再试一次'), 'bad');
      }
    },
    [projectId, toast],
  );

  const handleRename = useCallback(async () => {
    const name = renameValue.trim();
    if (!name) {
      toast('名字不能为空');
      return;
    }
    try {
      const updated = await ProjectRepository.rename(projectId, name);
      setProject(updated);
      rememberProject(updated);
      setRenameOpen(false);
      toast('已改名', name, 'good');
    } catch (error) {
      toast('改名失败', errorMessage(error, '请再试一次'), 'bad');
    }
  }, [projectId, renameValue, toast]);

  /* ---------------------------------------------------------- 文案整理 */

  const handleCopyAllText = useCallback(async () => {
    const ready = photos.filter((photo) => photo.status === 'success' && photo.analysis);
    if (ready.length === 0) {
      toast('还没有可复制的文案', '先批量生成');
      return;
    }
    const text = ready
      .map((photo) => {
        const analysis = photo.analysis;
        if (!analysis) return '';
        const overall = analysis.score?.overall;
        const score = typeof overall === 'number' ? `（${overall.toFixed(1)} 分）` : '';
        return `${analysis.title || photo.fileName}${score}\n${analysis.story ?? ''}`;
      })
      .filter(Boolean)
      .join('\n\n———\n\n');
    try {
      await navigator.clipboard.writeText(text);
      successFeedback();
      toast(`已复制 ${ready.length} 段文案`, '标题 + 正文，可直接粘贴', 'good');
    } catch {
      toast('复制失败', '系统没给剪贴板权限，可以长按图片单独复制', 'bad');
    }
  }, [photos, toast]);

  const handleFixPropTitles = useCallback(async () => {
    const targets = photos.filter((photo) => photo.analysis?.title && isPropLabelTitle(photo.analysis.title));
    if (targets.length === 0) {
      toast('没有发现道具式标题', '现在的标题都带着局面，不用改。');
      return;
    }
    const used = photos.map((photo) => photo.analysis?.title).filter((title): title is string => Boolean(title));
    const patches: Array<{ id: string; title: string }> = [];
    for (const photo of targets) {
      const analysis = photo.analysis;
      if (!analysis) continue;
      const next = deriveSceneTitle(analysis.story ?? '', used);
      if (!next) continue;
      used.push(next);
      const updated = await PhotoRepository.update(photo.id, {
        analysis: { ...analysis, title: next },
        isEdited: true,
      }).catch(() => null);
      if (updated) patches.push({ id: photo.id, title: next });
    }
    if (patches.length > 0) {
      const map = new Map(patches.map((item) => [item.id, item.title]));
      setPhotos((prev) =>
        prev.map((photo) => {
          const title = map.get(photo.id);
          return title && photo.analysis ? { ...photo, analysis: { ...photo.analysis, title }, isEdited: true } : photo;
        }),
      );
      successFeedback();
      toast(
        `改了 ${patches.length} 个标题`,
        patches.length === targets.length
          ? '都从各自的故事里重新取了一句，没调模型、没花钱。'
          : `还有 ${targets.length - patches.length} 个故事里找不到合适的句子，建议单独重写。`,
        'good',
      );
    } else {
      toast('这次没改成', '故事里找不到合适的短句，建议逐张手动改');
    }
  }, [photos, toast]);

  const handleOpenClinic = useCallback(() => {
    setClinicBusy(true);
    try {
      const result = diagnoseTitles(photos, { range: genSettings.titleRange, style: genSettings.titleStyle });
      setClinic(result);
      setAdopted(new Set(result.fixes.filter((fix) => fix.to).map((fix) => fix.photoId)));
      setClinicOpen(true);
    } finally {
      setClinicBusy(false);
    }
  }, [genSettings.titleRange, genSettings.titleStyle, photos]);

  const handleAdoptTitles = useCallback(async () => {
    if (!clinic) return;
    const ids = clinic.fixes.filter((fix) => fix.to && adopted.has(fix.photoId)).map((fix) => fix.photoId);
    if (ids.length === 0) {
      toast('没有勾选要采用的标题');
      return;
    }
    const patches = buildAdoption(ids, clinic);
    let changed = 0;
    for (const patch of patches) {
      const base = photos.find((photo) => photo.id === patch.photoId);
      if (!base?.analysis) continue;
      const updated = await PhotoRepository.update(patch.photoId, {
        analysis: { ...base.analysis, title: patch.title },
        isEdited: true,
      }).catch(() => null);
      if (updated) changed += 1;
    }
    if (changed === 0) {
      toast('标题没存上', '请再试一次', 'bad');
      return;
    }
    await reloadPhotos();
    setClinicOpen(false);
    successFeedback();
    toast(`已改好 ${changed} 条标题`, '原来的标题可以再跑一次标题诊所找回', 'good');
  }, [adopted, clinic, photos, reloadPhotos, toast]);

  /* ---------------------------------------------------------- 章节操作 */

  const handleMoveIntoChapter = useCallback(
    async (chapterId: string) => {
      if (chapterTargets.length === 0) {
        toast('没有可移动的照片', '先勾选照片，或先打开一张再回来');
        return;
      }
      const label = chapterSummaries.find((item) => item.id === chapterId)?.label ?? '这一章';
      const next = assignPhotos(chapters, chapterId, chapterTargets);
      await persistChapters(next);
      setChapterOpen(false);
      tapFeedback();
      toast(describeMove(chapterTargets.length, label));
    },
    [chapterSummaries, chapterTargets, chapters, persistChapters, toast],
  );

  const handleCreateChapter = useCallback(async () => {
    if (chapterTargets.length === 0) {
      toast('没有可移动的照片', '先勾选照片');
      return;
    }
    const title = chapterTitle.trim();
    const result = createChapterWithPhotos(chapters, title, chapterTargets, createChapter);
    await persistChapters(result.chapters);
    const label =
      chapterLabel(title, result.chapters.findIndex((chapter) => chapter.id === result.id)) || '新章节';
    setChapterCreateOpen(false);
    setChapterOpen(false);
    setChapterTitle('');
    successFeedback();
    toast(`已新建「${label}」并移入 ${chapterTargets.length} 张`);
  }, [chapterTargets, chapterTitle, chapters, persistChapters, toast]);

  const handleClearChapter = useCallback(async () => {
    if (chapterTargets.length === 0) {
      toast('没有可移动的照片', '先勾选照片');
      return;
    }
    const next = removePhotos(chapters, chapterTargets);
    await persistChapters(next);
    setChapterOpen(false);
    toast(
      chapterTargets.length === 1 ? '已取消章节归属' : `已取消 ${chapterTargets.length} 张的章节归属`,
    );
  }, [chapterTargets, chapters, persistChapters, toast]);

  /* ---------------------------------------------------------- 选择模式 */

  const enterSelect = useCallback(
    (id: string) => {
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 700);
      setSelectMode(true);
      setAnchorId(id);
      tapFeedback();
      void handleToggleSelect(id);
    },
    [handleToggleSelect],
  );

  const exitSelect = useCallback(() => {
    setSelectMode(false);
    setAnchorId(null);
  }, []);

  // 返回键：先关最上层的弹层/多选，再退页面。原来这一层完全没接返回键，
  // 弹层开着按返回会直接退回项目列表，用户以为自己点到别的地方了。
  useMobileBack(
    () => {
      if (regenConfirm) {
        setRegenConfirm(null);
        return true;
      }
      if (deleteMode) {
        setDeleteMode(null);
        return true;
      }
      if (editingId) {
        setEditingId(null);
        return true;
      }
      if (clinicOpen) {
        setClinicOpen(false);
        return true;
      }
      if (chapterCreateOpen) {
        setChapterCreateOpen(false);
        return true;
      }
      if (chapterOpen) {
        setChapterOpen(false);
        return true;
      }
      if (batchTagsOpen) {
        setBatchTagsOpen(false);
        return true;
      }
      if (renameOpen) {
        setRenameOpen(false);
        return true;
      }
      if (exportOpen) {
        setExportOpen(false);
        return true;
      }
      if (headerMenuOpen) {
        setHeaderMenuOpen(false);
        return true;
      }
      if (moreOpen) {
        setMoreOpen(false);
        return true;
      }
      if (sortOpen) {
        setSortOpen(false);
        return true;
      }
      if (filterOpen) {
        setFilterOpen(false);
        return true;
      }
      if (selectMode) {
        exitSelect();
        return true;
      }
      return false;
    },
    Boolean(
      regenConfirm ||
        deleteMode ||
        editingId ||
        clinicOpen ||
        chapterCreateOpen ||
        chapterOpen ||
        batchTagsOpen ||
        renameOpen ||
        exportOpen ||
        headerMenuOpen ||
        moreOpen ||
        sortOpen ||
        filterOpen ||
        selectMode,
    ),
  );

  const openEditor = useCallback((id: string) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    setAnchorId(id);
    setEditingId(id);
  }, []);

  const filteredLabel = formatFilterCount(filteredPhotos.length, photos.length);

  /* ---------------------------------------------------------- 渲染 */

  if (status === 'loading') {
    return (
      <div className="min-h-full" style={{ background: 'var(--m-bg)' }}>
        <MobileHeader title="工作台" back />
        <div className="space-y-3 px-4 pt-4">
          <Skeleton height={72} />
          <Skeleton height={44} />
          <div className="grid grid-cols-2 gap-2">
            <Skeleton height={150} />
            <Skeleton height={150} />
            <Skeleton height={150} />
            <Skeleton height={150} />
          </div>
        </div>
        <PageBottom extra={16} />
      </div>
    );
  }

  if (status === 'missing' || !project) {
    return (
      <div className="min-h-full" style={{ background: 'var(--m-bg)' }}>
        <MobileHeader title="工作台" back />
        <EmptyState
          icon={<Icon.folder size={28} />}
          title="项目不存在"
          description="可能已被删除，或链接有误。"
          action={
            <Button variant="primary" onClick={() => navigate(ROUTES.projects)}>
              返回项目列表
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="min-h-full" style={{ background: 'var(--m-bg)' }}>
      <MobileHeader
        title={project.name}
        back
        actions={
          <IconButton label="更多" onClick={() => setHeaderMenuOpen(true)}>
            <Icon.more />
          </IconButton>
        }
      />

      <main className="m-page-in">
        {/* 体征条 */}
        <div className="px-4 pt-3">
          <div
            className="flex items-stretch overflow-hidden rounded-[var(--m-r-md)]"
            style={{ background: 'var(--m-surface)', border: '1px solid var(--m-line)' }}
          >
            <StatCell label="总张数" value={stats.total} />
            <StatCell label="已写" value={stats.success} tone="good" />
            <StatCell label="失败" value={stats.failed} tone={stats.failed > 0 ? 'bad' : 'ink'} />
            <StatCell label="已选" value={stats.selected} tone={stats.selected > 0 ? 'copper' : 'ink'} />
          </div>
          <div className="mt-2 flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <Progress value={doneRatio} />
            </div>
            <span className="m-num text-[11px]" style={{ color: 'var(--m-ink-3)' }}>
              {Math.round(doneRatio * 100)}%
            </span>
          </div>
        </div>

        {/* 搜索与筛选 */}
        <div className="flex items-center gap-2 px-4 pt-3">
          <div
            className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-[var(--m-r-sm)] px-3"
            style={{ background: 'var(--m-surface)', border: '1px solid var(--m-line-strong)' }}
          >
            <Icon.search size={16} style={{ color: 'var(--m-ink-3)' }} />
            <input
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder="搜标题 / 文件名 / 标签"
              className="min-w-0 flex-1 bg-transparent text-[14px] outline-none"
              style={{ color: 'var(--m-ink)' }}
            />
            {keyword ? (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => setKeyword('')}
                className="m-press flex h-6 w-6 items-center justify-center rounded-full"
                style={{ background: 'var(--m-surface-2)', color: 'var(--m-ink-3)' }}
              >
                <Icon.close size={14} />
              </button>
            ) : null}
          </div>
          <IconButton label="筛选与排序" active={activeFilterCount > 0} onClick={() => setFilterOpen(true)}>
            <Icon.filter />
          </IconButton>
        </div>

        <div className="flex items-center justify-between gap-3 px-4 pt-2">
          <span className="min-w-0 shrink truncate whitespace-nowrap text-[12px]" style={{ color: 'var(--m-ink-3)' }}>
            {filteredLabel}
            {activeFilterCount > 0 ? ` · ${activeFilterCount} 个条件` : ''}
          </span>
          <div className="w-[150px] shrink-0">
            <Segmented
              size="sm"
              value={String(columns)}
              options={[
                { value: '2', label: '2 列' },
                { value: '3', label: '3 列' },
              ]}
              onChange={(next) => setColumns(next === '3' ? 3 : 2)}
            />
          </div>
        </div>

        {/* 加照片 */}
        <div className="px-4 pt-3">
          <button
            type="button"
            onClick={openFilePicker}
            className="m-press flex w-full items-center gap-3 rounded-[var(--m-r-md)] px-4 py-3.5 text-left"
            style={{
              background: 'var(--m-copper-soft)',
              border: '1px dashed var(--m-copper)',
              minHeight: 64,
            }}
          >
            <span
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
              style={{ background: 'var(--m-copper)', color: '#fff' }}
            >
              <Icon.plus size={20} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-medium" style={{ color: 'var(--m-ink)' }}>
                加照片
              </span>
              <span className="mt-0.5 block text-[11px]" style={{ color: 'var(--m-ink-2)' }}>
                可一次选多张，安卓会打开相册或文件管理器
              </span>
            </span>
            <Icon.upload size={18} style={{ color: 'var(--m-copper-ink)' }} />
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(event) => {
              const files = event.target.files ? Array.from(event.target.files) : [];
              enqueueFiles(files);
              event.target.value = '';
            }}
          />
        </div>

        {/* 上传队列 */}
        {uploadItems.length > 0 ? (
          <div className="space-y-2 px-4 pt-3">
            {uploadItems.map((item) => (
              <div
                key={item.id}
                className="rounded-[var(--m-r-sm)] px-3 py-2"
                style={{ background: 'var(--m-surface)', border: '1px solid var(--m-line)' }}
              >
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-[12px]" style={{ color: 'var(--m-ink)' }}>
                    {item.fileName}
                  </span>
                  <span className="shrink-0 text-[11px]" style={{ color: item.stage === 'failed' ? 'var(--m-bad)' : 'var(--m-ink-3)' }}>
                    {UPLOAD_STAGE_LABELS[item.stage]}
                  </span>
                  {item.stage === 'failed' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => retryUpload(item.id)}
                        className="m-press flex h-11 items-center rounded-[var(--m-r-sm)] px-2.5 text-[12px]"
                        style={{ background: 'var(--m-surface-2)', color: 'var(--m-ink)' }}
                      >
                        重试
                      </button>
                      <button
                        type="button"
                        aria-label="移除"
                        onClick={() => dismissUpload(item.id)}
                        className="m-press flex h-11 w-11 items-center justify-center rounded-full"
                        style={{ color: 'var(--m-ink-3)' }}
                      >
                        <Icon.close size={14} />
                      </button>
                    </>
                  ) : (
                    <Spinner size={14} />
                  )}
                </div>
                {item.stage === 'failed' && item.error ? (
                  <p className="mt-1 text-[11px]" style={{ color: 'var(--m-bad)' }}>
                    {item.error}
                  </p>
                ) : (
                  <div className="mt-1.5">
                    <Progress value={item.progress} />
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : null}

        {/* 网格 */}
        <div className="pt-3">
          <div className="px-4">
            <SectionTitle
              title="照片"
              hint={photos.length > 0 ? '长按照片进入多选，点开是编辑' : undefined}
            />
          </div>

          {photosPending && photos.length === 0 ? (
            <div className="grid gap-2 px-4" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
              {Array.from({ length: columns * 3 }).map((_, index) => (
                <Skeleton key={index} height={150} />
              ))}
            </div>
          ) : photos.length === 0 ? (
            <EmptyState
              icon={<Icon.image size={28} />}
              title="还没有照片"
              description="加几张照片，AI 会按你的风格写好标题和故事。"
              action={
                <Button variant="primary" size="lg" icon={<Icon.plus size={18} />} onClick={openFilePicker}>
                  加照片
                </Button>
              }
            />
          ) : filteredPhotos.length === 0 ? (
            <EmptyState
              icon={<Icon.filter size={28} />}
              title="没有符合条件的照片"
              description="放宽一点筛选，或者清空搜索。"
              action={
                <Button
                  variant="secondary"
                  onClick={() => {
                    setWorkFilter({ ...EMPTY_FILTER });
                    setSortId(DEFAULT_SORT_ID);
                    setKeyword('');
                  }}
                >
                  清空条件
                </Button>
              }
            />
          ) : (
            <div className="grid gap-2 px-4" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
              {shownPhotos.map((photo) => (
                <div key={photo.id} className="flex flex-col gap-1">
                  <LongPressTile
                    photo={photo}
                    selectMode={selectMode}
                    onOpen={() => openEditor(photo.id)}
                    onToggle={() => void handleToggleSelect(photo.id)}
                    onLongPress={() => enterSelect(photo.id)}
                    suppressRef={suppressClickRef}
                  />
                  <div className="flex items-center gap-1">
                    <span className="min-w-0 flex-1 truncate text-[11px]" style={{ color: 'var(--m-ink-2)' }}>
                      {photo.analysis?.title || (photo.status === 'processing' ? '正在写…' : photo.status === 'failed' ? '失败' : '待处理')}
                    </span>
                    {titleWarnings.get(photo.id) ? (
                      <span title={titleWarnings.get(photo.id)} style={{ color: 'var(--m-warn)' }}>
                        <Icon.warning size={13} />
                      </span>
                    ) : null}
                  </div>
                </div>
              ))}
              {hasMorePhotos ? (
                <div ref={gridSentinelRef} className="col-span-full pt-1">
                  <Button
                    block
                    variant="quiet"
                    icon={<Icon.chevronDown size={16} />}
                    onClick={() => setVisibleCount((prev) => prev + GRID_PAGE)}
                  >
                    还有 {filteredPhotos.length - shownPhotos.length} 张，继续往下看
                  </Button>
                </div>
              ) : null}
            </div>
          )}
        </div>

        <PageBottom extra={selectMode || stats.selected > 0 ? 84 : 24} />
      </main>

      {/* 吸底多选工具条 */}
      {selectMode || stats.selected > 0 ? (
        <div
          className="fixed inset-x-0 bottom-0 z-40"
          style={{
            paddingBottom: 'var(--m-safe-bottom)',
            background: 'var(--m-surface)',
            borderTop: '1px solid var(--m-line)',
            boxShadow: 'var(--m-shadow-2)',
          }}
        >
          {running ? (
            <div className="px-4 pt-1.5">
              <Progress value={job.total === 0 ? 0 : job.done / job.total} />
            </div>
          ) : null}
          <div className="flex items-center gap-2 px-4 py-2">
            <div className="min-w-0 flex-1">
              <div className="m-num text-[15px] font-semibold" style={{ color: 'var(--m-ink)' }}>
                已选 {stats.selected} 张
              </div>
              <div className="truncate text-[11px]" style={{ color: 'var(--m-ink-3)' }}>
                {running
                  ? `${job.kind === 'regen' ? '重生成中' : '生成中'} ${job.done}/${job.total}${stopping ? ' · 正在停止' : ''}`
                  : scoring
                    ? `评分中 ${scoringDone}/${scoringTotal}`
                    : activeFilterCount > 0
                      ? `当前筛出 ${filteredPhotos.length} 张，其中已选 ${visibleSelectedCount} 张`
                      : generatedSelectedCount > 0
                        ? `其中 ${generatedSelectedCount} 张已写`
                        : '选中的会一起生成'}
              </div>
            </div>
            {running || scoring ? (
              <Button size="sm" variant="danger" icon={<Icon.stop size={15} />} onClick={handleStop} disabled={stopping}>
                {stopping ? '停止中…' : '停止'}
              </Button>
            ) : (
              <>
                <Button
                  size="sm"
                  variant="primary"
                  icon={<Icon.sparkles size={15} />}
                  onClick={() => void handleBatchGenerate()}
                >
                  生成
                </Button>
                <Button size="sm" icon={<Icon.star size={15} />} onClick={() => void handleBatchScore()}>
                  评分
                </Button>
              </>
            )}
            <IconButton label="更多操作" onClick={() => setMoreOpen(true)}>
              <Icon.more />
            </IconButton>
            <IconButton label="退出多选" onClick={exitSelect}>
              <Icon.close />
            </IconButton>
          </div>
        </div>
      ) : null}

      {/* 撤销条 */}
      {undo ? (
        <div
          className="fixed inset-x-3 z-50 flex items-center gap-3 rounded-[var(--m-r-md)] px-3 py-2.5"
          style={{
            bottom: `calc(var(--m-safe-bottom) + ${selectMode || stats.selected > 0 ? 92 : 16}px)`,
            background: 'var(--m-ink)',
            color: 'var(--m-bg)',
            boxShadow: 'var(--m-shadow-3)',
          }}
        >
          <span className="min-w-0 flex-1 truncate text-[13px]">{undo.label}</span>
          <button
            type="button"
            onClick={() => void handleUndo()}
            className="m-press flex h-11 items-center rounded-[var(--m-r-sm)] px-4 text-[13px] font-medium"
            style={{ background: 'var(--m-copper)', color: '#fff' }}
          >
            撤销
          </button>
        </div>
      ) : null}

      {/* 顶部更多 */}
      <Sheet open={headerMenuOpen} onClose={() => setHeaderMenuOpen(false)} title="项目">
        <div className="-mx-5 pb-3">
          <ListRow
            icon={<Icon.book size={18} />}
            title="导出成书"
            subtitle="PDF / Word / PPT，版式与文件名在里面选"
            onClick={() => {
              setHeaderMenuOpen(false);
              setExportOpen(true);
            }}
          />
          <ListRow
            icon={<Icon.layers size={18} />}
            title="编排成书"
            subtitle="按章节排顺序、写导语"
            onClick={() => {
              setHeaderMenuOpen(false);
              // 编排页按「上次选的项目」恢复，先把当前项目记下，跳过去才是这一本。
              try {
                window.localStorage.setItem('ps:book:project', projectId);
              } catch {
                /* 隐私模式下写不进去，只是编排页可能要再选一次项目 */
              }
              navigate(ROUTES.book);
            }}
          />
          <ListRow
            icon={<Icon.scroll size={18} />}
            title="翻页预览"
            subtitle="按成书的样子翻一遍"
            onClick={() => {
              setHeaderMenuOpen(false);
              navigate(`/flip/${projectId}`);
            }}
          />
          <ListRow
            icon={<Icon.filter size={18} />}
            title="筛选与排序"
            subtitle={activeFilterCount > 0 ? `${activeFilterCount} 个条件生效中` : '状态、评分、章节、标签'}
            onClick={() => {
              setHeaderMenuOpen(false);
              setFilterOpen(true);
            }}
          />
          <ListRow
            icon={<Icon.folder size={18} />}
            title="章节"
            subtitle={chapterSummaries.length > 0 ? `${chapterSummaries.length} 章` : '还没有分章'}
            onClick={() => {
              setHeaderMenuOpen(false);
              setChapterOpen(true);
            }}
          />
          <ListRow
            icon={<Icon.edit size={18} />}
            title="重命名项目"
            onClick={() => {
              setHeaderMenuOpen(false);
              setRenameValue(project.name);
              setRenameOpen(true);
            }}
          />
          <ListRow
            icon={<Icon.trash size={18} />}
            title="全部删除"
            subtitle="先移到回收站，可以找回"
            danger
            last
            onClick={() => {
              setHeaderMenuOpen(false);
              setDeleteMode('all');
            }}
          />
        </div>
      </Sheet>

      {/* 底部「更多」 */}
      <Sheet open={moreOpen} onClose={() => setMoreOpen(false)} title="更多操作" subtitle={`已选 ${stats.selected} 张 · 共 ${stats.total} 张`}>
        <div className="-mx-5 pb-4">
          <div className="px-5 pb-1 pt-1 text-[11px] font-medium" style={{ color: 'var(--m-ink-3)' }}>
            生成与选择
          </div>
          <ListRow
            icon={<Icon.sparkles size={18} />}
            title={running ? `生成中 ${job.done}/${job.total}` : '批量生成'}
            subtitle="只处理勾选里未生成或失败的"
            onClick={() => {
              setMoreOpen(false);
              if (running) handleStop();
              else void handleBatchGenerate();
            }}
          />
          <ListRow
            icon={<Icon.refresh size={18} />}
            title="重新生成所选"
            subtitle={stats.selected === 0 ? '先勾选照片' : `覆盖这 ${stats.selected} 张的文字`}
            onClick={() => {
              setMoreOpen(false);
              handleRegenerateSelected();
            }}
          />
          <ListRow
            icon={<Icon.bolt size={18} />}
            title="重新生成全部"
            subtitle="成功和失败的都重写一遍"
            onClick={() => {
              setMoreOpen(false);
              handleRegenerateAll();
            }}
          />
          <ListRow
            icon={<Icon.restore size={18} />}
            title="重试失败"
            subtitle="只跑状态为失败的照片"
            onClick={() => {
              setMoreOpen(false);
              handleRetryFailed();
            }}
          />
          <ListRow
            icon={<Icon.star size={18} />}
            title={scoring ? `评分中 ${scoringDone}/${scoringTotal}` : unscoredCount > 0 ? `补评分 (${unscoredCount})` : '补评分 · 无缺项'}
            subtitle="给还没有分数的照片逐张打分"
            onClick={() => {
              setMoreOpen(false);
              if (scoring) handleStop();
              else void handleBatchScore();
            }}
          />
          <ListRow
            icon={<Icon.check size={18} />}
            title="全选当前可见"
            subtitle={`${filteredPhotos.length} 张，只含筛出来的`}
            onClick={() => {
              setMoreOpen(false);
              void handleSelectAllVisible();
            }}
          />
          <ListRow
            icon={<Icon.close size={18} />}
            title="取消全部选择"
            onClick={() => {
              setMoreOpen(false);
              void handleClearSelection();
            }}
            last
          />

          <div className="px-5 pb-1 pt-4 text-[11px] font-medium" style={{ color: 'var(--m-ink-3)' }}>
            按分数选择
          </div>
          <div className="flex flex-wrap gap-1.5 px-5 pb-2">
            {SCORE_PRESETS.map((score) => (
              <div key={score} className="min-h-[44px]">
                <Chip
                  onClick={() => {
                    setMoreOpen(false);
                    void handleSelectByScore(score);
                  }}
                >
                  ≥ {score} 分
                </Chip>
              </div>
            ))}
          </div>

          <div className="px-5 pb-1 pt-2 text-[11px] font-medium" style={{ color: 'var(--m-ink-3)' }}>
            智能精选 · 高分且题材分散
          </div>
          <div className="flex flex-wrap gap-1.5 px-5 pb-2">
            {SMART_PRESETS.map((count) => (
              <div key={count} className="min-h-[44px]">
                <Chip
                  onClick={() => {
                    setMoreOpen(false);
                    void handleSmartSelect(count);
                  }}
                >
                  精选 {count} 张
                </Chip>
              </div>
            ))}
          </div>

          <div className="px-5 pb-1 pt-4 text-[11px] font-medium" style={{ color: 'var(--m-ink-3)' }}>
            文案
          </div>
          <ListRow
            icon={<Icon.copy size={18} />}
            title="复制全部文案"
            subtitle="标题 + 正文，可直接粘贴"
            onClick={() => {
              setMoreOpen(false);
              void handleCopyAllText();
            }}
          />
          <ListRow
            icon={<Icon.edit size={18} />}
            title="修一遍标题"
            subtitle={propTitleCount > 0 ? `${propTitleCount} 张像道具名` : '本地改，不花钱'}
            onClick={() => {
              setMoreOpen(false);
              void handleFixPropTitles();
            }}
          />
          <ListRow
            icon={<Icon.flask size={18} />}
            title="标题诊所"
            subtitle={clinicBusy ? '正在整理…' : '本地整理，不花钱'}
            onClick={() => {
              setMoreOpen(false);
              handleOpenClinic();
            }}
          />
          <ListRow
            icon={<Icon.tag size={18} />}
            title="批量标签"
            subtitle={stats.selected === 0 ? '先勾选照片' : `给这 ${stats.selected} 张统一加词`}
            onClick={() => {
              if (stats.selected === 0) {
                toast('先勾选照片', '批量标签只作用于选中的照片');
                return;
              }
              setMoreOpen(false);
              setBatchTagsOpen(true);
            }}
            last
          />

          <div className="px-5 pb-1 pt-4 text-[11px] font-medium" style={{ color: 'var(--m-ink-3)' }}>
            浏览与筛选
          </div>
          <ListRow
            icon={<Icon.filter size={18} />}
            title="筛选与排序"
            subtitle={activeFilterCount > 0 ? `${activeFilterCount} 个条件生效中` : '状态、评分、章节、标签'}
            onClick={() => {
              setMoreOpen(false);
              setFilterOpen(true);
            }}
          />
          <ListRow
            icon={<Icon.folder size={18} />}
            title="章节"
            subtitle={chapterTargets.length > 0 ? `可移动 ${chapterTargets.length} 张` : '先勾选或打开一张'}
            onClick={() => {
              setMoreOpen(false);
              setChapterOpen(true);
            }}
            last
          />

          <div className="px-5 pb-1 pt-4 text-[11px] font-medium" style={{ color: 'var(--m-ink-3)' }}>
            删除
          </div>
          <ListRow
            icon={<Icon.trash size={18} />}
            title="删除所选"
            subtitle={stats.selected === 0 ? '先勾选照片' : `${stats.selected} 张会移到回收站`}
            danger
            last
            onClick={() => {
              if (stats.selected === 0) {
                toast('没有可删除的照片', '先勾选照片');
                return;
              }
              setMoreOpen(false);
              setDeleteMode('selected');
            }}
          />
        </div>
      </Sheet>

      {/* 筛选与排序 */}
      <Sheet
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        title="筛选与排序"
        subtitle={filteredLabel}
        footer={
          <div className="flex gap-2">
            <Button
              block
              size="lg"
              variant="secondary"
              onClick={() => {
                setWorkFilter({ ...EMPTY_FILTER });
                setSortId(DEFAULT_SORT_ID);
                setKeyword('');
              }}
            >
              重置
            </Button>
            <Button block size="lg" variant="primary" onClick={() => setFilterOpen(false)}>
              看这 {filteredPhotos.length} 张
            </Button>
          </div>
        }
      >
        <div className="space-y-4 pb-3">
          <FilterGroup title="状态">
            {STATUS_CRITERIA.map((item) => {
              const active = workFilter.status.includes(item.value);
              return (
                <div key={item.value} className="min-h-[44px]">
                  <Chip
                    active={active}
                    onClick={() =>
                      setWorkFilter((prev) => ({
                        ...prev,
                        status: active
                          ? prev.status.filter((value) => value !== item.value)
                          : ([...prev.status, item.value] as StatusCriterion[]),
                      }))
                    }
                  >
                    {item.label}
                  </Chip>
                </div>
              );
            })}
          </FilterGroup>

          <FilterGroup title="评分">
            {SCORE_CRITERIA.map((item) => (
              <div key={item.value} className="min-h-[44px]">
                <Chip
                  active={workFilter.score === item.value}
                  onClick={() =>
                    setWorkFilter((prev) => ({
                      ...prev,
                      score: prev.score === item.value ? null : (item.value as ScoreCriterion),
                    }))
                  }
                >
                  {item.label}
                </Chip>
              </div>
            ))}
          </FilterGroup>

          <FilterGroup title="章节">
            <div className="min-h-[44px]">
              <Chip active={workFilter.chapterId === null} onClick={() => setWorkFilter((prev) => ({ ...prev, chapterId: null }))}>
                全部
              </Chip>
            </div>
            <div className="min-h-[44px]">
              <Chip
                active={workFilter.chapterId === UNASSIGNED_CHAPTER}
                onClick={() => setWorkFilter((prev) => ({ ...prev, chapterId: UNASSIGNED_CHAPTER }))}
              >
                未归章
              </Chip>
            </div>
            {chapterSummaries.map((item) => (
              <div key={item.id} className="min-h-[44px]">
                <Chip
                  active={workFilter.chapterId === item.id}
                  onClick={() => setWorkFilter((prev) => ({ ...prev, chapterId: item.id }))}
                >
                  {item.label} · {item.count}
                </Chip>
              </div>
            ))}
          </FilterGroup>

          {projectTags.length > 0 ? (
            <FilterGroup title="标签">
              {projectTags.slice(0, 20).map((item) => {
                const active = workFilter.tags.includes(item.tag);
                return (
                  <div key={item.tag} className="min-h-[44px]">
                    <Chip
                      active={active}
                      onClick={() =>
                        setWorkFilter((prev) => ({
                          ...prev,
                          tags: active ? prev.tags.filter((tag) => tag !== item.tag) : [...prev.tags, item.tag],
                        }))
                      }
                    >
                      #{item.tag} · {item.count}
                    </Chip>
                  </div>
                );
              })}
            </FilterGroup>
          ) : null}

          <div className="flex items-center justify-between py-1">
            <span className="text-[13px]" style={{ color: 'var(--m-ink)' }}>
              只看有故事的
            </span>
            <Toggle
              checked={workFilter.withStory}
              onChange={(next) => setWorkFilter((prev) => ({ ...prev, withStory: next }))}
              label="只看有故事的"
            />
          </div>

          <div>
            <p className="mb-1.5 text-[13px]" style={{ color: 'var(--m-ink)' }}>
              排序
            </p>
            <button
              type="button"
              onClick={() => setSortOpen(true)}
              className="m-press flex h-11 w-full items-center justify-between rounded-[var(--m-r-sm)] px-3 text-[14px]"
              style={{ background: 'var(--m-surface)', border: '1px solid var(--m-line-strong)', color: 'var(--m-ink)' }}
            >
              <span>{findSortOption(sortId).label}</span>
              <Icon.chevronDown size={16} style={{ color: 'var(--m-ink-3)' }} />
            </button>
          </div>
        </div>
      </Sheet>

      <SelectSheet
        open={sortOpen}
        title="排序"
        value={sortId}
        options={SORT_OPTIONS.map((option) => ({ value: option.id, label: option.label, hint: option.short }))}
        onSelect={(value) => {
          setSortId(value);
          setSortOpen(false);
        }}
        onClose={() => setSortOpen(false)}
      />

      {/* 章节 */}
      <Sheet
        open={chapterOpen}
        onClose={() => setChapterOpen(false)}
        title="章节"
        subtitle={
          chapterTargets.length > 0 ? `会移动 ${chapterTargets.length} 张照片` : '先勾选照片，或打开一张再回来'
        }
        footer={
          <div className="space-y-2">
            <Button
              block
              size="lg"
              variant="primary"
              icon={<Icon.plus size={18} />}
              onClick={() => {
                setChapterTitle('');
                setChapterCreateOpen(true);
              }}
            >
              新建一章
            </Button>
            <Button block size="lg" variant="secondary" onClick={() => void handleClearChapter()}>
              清空章节归属
            </Button>
          </div>
        }
      >
        <div className="-mx-5 pb-3">
          {chapterSummaries.length === 0 ? (
            <p className="px-5 py-4 text-[13px]" style={{ color: 'var(--m-ink-3)' }}>
              还没有分章。新建一章，把选中的照片放进去。
            </p>
          ) : (
            chapterSummaries.map((item, index) => (
              <ListRow
                key={item.id}
                icon={<Icon.folder size={18} />}
                title={item.label}
                subtitle={`${item.count} 张`}
                last={index === chapterSummaries.length - 1}
                onClick={() => void handleMoveIntoChapter(item.id)}
              />
            ))
          )}
        </div>
      </Sheet>

      <Sheet
        open={chapterCreateOpen}
        onClose={() => setChapterCreateOpen(false)}
        title="新建一章"
        subtitle={`把 ${chapterTargets.length} 张照片放进来`}
        footer={
          <div className="flex gap-2">
            <Button block size="lg" variant="secondary" onClick={() => setChapterCreateOpen(false)}>
              取消
            </Button>
            <Button block size="lg" variant="primary" onClick={() => void handleCreateChapter()}>
              新建并移入
            </Button>
          </div>
        }
      >
        <div className="pb-3 pt-1">
          <TextField
            value={chapterTitle}
            onChange={setChapterTitle}
            label="章节标题"
            placeholder="留空会叫「第 N 章」"
            maxLength={24}
            autoFocus
          />
        </div>
      </Sheet>

      {/* 批量标签 */}
      {batchTagsOpen ? (
        <BatchTagsSheet
          photos={photos.filter((photo) => photo.selected)}
          onClose={() => setBatchTagsOpen(false)}
          onDone={() => void reloadPhotos()}
        />
      ) : null}

      {/* 标题诊所 */}
      <Sheet
        open={clinicOpen}
        onClose={() => setClinicOpen(false)}
        title="标题诊所"
        subtitle={clinic ? describeClinicResult(clinic) : '本地检查，不调模型'}
        footer={
          <div className="flex gap-2">
            <Button block size="lg" variant="secondary" onClick={() => setClinicOpen(false)}>
              先不改
            </Button>
            <Button block size="lg" variant="primary" disabled={adopted.size === 0} onClick={() => void handleAdoptTitles()}>
              采用 {adopted.size} 条
            </Button>
          </div>
        }
      >
        <div className="space-y-2 pb-3">
          {!clinic || clinic.fixes.length === 0 ? (
            <p className="py-6 text-center text-[13px]" style={{ color: 'var(--m-ink-3)' }}>
              标题都挺干净，没有要整理的。
            </p>
          ) : (
            clinic.fixes.map((fix) => {
              const pickable = Boolean(fix.to);
              const active = adopted.has(fix.photoId);
              return (
                <button
                  key={fix.photoId}
                  type="button"
                  disabled={!pickable}
                  onClick={() =>
                    setAdopted((prev) => {
                      const next = new Set(prev);
                      if (next.has(fix.photoId)) next.delete(fix.photoId);
                      else next.add(fix.photoId);
                      return next;
                    })
                  }
                  className="m-press block w-full rounded-[var(--m-r-sm)] px-3 py-2.5 text-left disabled:opacity-50"
                  style={{
                    background: active ? 'var(--m-copper-soft)' : 'var(--m-surface)',
                    border: `1px solid ${active ? 'var(--m-copper)' : 'var(--m-line)'}`,
                    minHeight: 56,
                  }}
                >
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-[12px]" style={{ color: 'var(--m-ink-3)' }}>
                      原：{fix.from || fix.fileName}
                    </span>
                    {pickable ? (
                      <span
                        className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full"
                        style={{
                          background: active ? 'var(--m-copper)' : 'transparent',
                          border: `1px solid ${active ? 'var(--m-copper)' : 'var(--m-line-strong)'}`,
                          color: '#fff',
                        }}
                      >
                        {active ? <Icon.check size={12} /> : null}
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-1 truncate text-[13px]" style={{ color: 'var(--m-ink)' }}>
                    {fix.to ? `改：${fix.to}` : '这一条得手动改'}
                  </div>
                  <div className="mt-1 text-[11px]" style={{ color: 'var(--m-ink-3)' }}>
                    {fix.issues.map((issue) => TITLE_ISSUE_LABELS[issue.kind]).join(' · ') || '可以再收一收'}
                    {fix.note ? ` · ${fix.note}` : ''}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </Sheet>

      {/* 重命名 */}
      <Sheet
        open={renameOpen}
        onClose={() => setRenameOpen(false)}
        title="重命名项目"
        footer={
          <div className="flex gap-2">
            <Button block size="lg" variant="secondary" onClick={() => setRenameOpen(false)}>
              取消
            </Button>
            <Button block size="lg" variant="primary" onClick={() => void handleRename()}>
              保存
            </Button>
          </div>
        }
      >
        <div className="pb-3 pt-1">
          <TextField value={renameValue} onChange={setRenameValue} label="项目名" maxLength={40} autoFocus />
        </div>
      </Sheet>

      {/* 编辑器 */}
      {editingPhoto ? (
        <PhotoEditorSheet
          photo={editingPhoto}
          isCover={project?.coverPhotoId === editingPhoto.id}
          scoring={scoring}
          onClose={() => setEditingId(null)}
          onSaved={(updated) => {
            setPhotos((prev) => prev.map((photo) => (photo.id === updated.id ? updated : photo)));
          }}
          onRegenerateOne={(id) => {
            void handleRetryOne(id);
          }}
          onScoreOne={(id) => {
            void handleScore(id);
          }}
          onSetCoverOne={(id) => {
            void handleSetCover(id);
          }}
          onDeleteOne={(id) => {
            setEditingId(null);
            void startSoftDelete([id], '已移到回收站');
          }}
        />
      ) : null}

      {/* 删除确认 */}
      <ConfirmDialog
        open={deleteMode !== null}
        title={deleteMode === 'all' ? '把本项目全部照片移到回收站？' : '把所选照片移到回收站？'}
        description={`共 ${deleteMode === 'all' ? photos.length : stats.selected} 张照片会移到回收站，随时能恢复；要彻底清掉图片文件，请到「回收站」里删除。`}
        confirmLabel="移到回收站"
        danger
        onCancel={() => setDeleteMode(null)}
        onConfirm={() => {
          const mode = deleteMode;
          setDeleteMode(null);
          if (mode === 'all') {
            void startSoftDelete(
              photos.map((photo) => photo.id),
              `已把 ${photos.length} 张移到回收站`,
            );
          } else {
            void startSoftDelete(
              photos.filter((photo) => photo.selected).map((photo) => photo.id),
              `已把 ${stats.selected} 张移到回收站`,
            );
          }
        }}
      />

      {/* 重新生成确认 */}
      <ConfirmDialog
        open={regenConfirm !== null}
        title={regenConfirm ? describeRegenerateConfirm(regenConfirm).title : ''}
        description={regenConfirm ? describeRegenerateConfirm(regenConfirm).description : ''}
        confirmLabel={regenConfirm ? describeRegenerateConfirm(regenConfirm).confirmLabel : '重新生成'}
        onCancel={() => setRegenConfirm(null)}
        onConfirm={() => {
          const plan = regenConfirm;
          setRegenConfirm(null);
          if (plan) void runRegenerate(plan);
        }}
      />

      {/* 导出 */}
      <ExportDialog
        open={exportOpen}
        project={project}
        photos={photos}
        onClose={() => setExportOpen(false)}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ 小组件 */

function FilterGroup({ title, children }: { title: string; children: React.ReactNode }): React.ReactElement {
  return (
    <div>
      <p className="mb-1.5 text-[13px]" style={{ color: 'var(--m-ink)' }}>
        {title}
      </p>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

interface LongPressTileProps {
  photo: Photo;
  selectMode: boolean;
  onOpen: () => void;
  onToggle: () => void;
  onLongPress: () => void;
  suppressRef: React.MutableRefObject<boolean>;
}

function LongPressTile({
  photo,
  selectMode,
  onOpen,
  onToggle,
  onLongPress,
  suppressRef,
}: LongPressTileProps): React.ReactElement {
  const handlers = useLongPress(() => {
    suppressRef.current = true;
    window.setTimeout(() => {
      suppressRef.current = false;
    }, 700);
    onLongPress();
  });

  return (
    <div
      {...handlers}
      onClickCapture={(event) => {
        if (!suppressRef.current) return;
        suppressRef.current = false;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <PhotoTile
        photo={photo}
        selected={photo.selected}
        selectMode={selectMode}
        aspect="1 / 1"
        onOpen={onOpen}
        onToggle={onToggle}
      />
    </div>
  );
}
