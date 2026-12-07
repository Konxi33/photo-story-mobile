'use client';

// 手机版导出对话框。
// 三种格式（PDF / Word / PPT）各自一份版面设置，存在 project.exportSettings.editions[format]，
// Word / PPT 没有单独存过时回落 PDF 那一份（这段回落逻辑在 core 的 withEdition / resolveEdition 里）。
// 这里只做三件事：选参数、调 core 导出、把过程与结果如实显示出来。

import { useEffect, useMemo, useRef, useState } from 'react';
import type { JSX, ReactNode } from 'react';

import { auditExportReport, VERDICT_LABEL, VERDICT_TONE } from '@/core/lib/ai/exportAudit';
import { estimatePages, readBook, type BookChapter } from '@/core/lib/book/store';
import { ProjectRepository } from '@/core/lib/db';
import type { AuditIssue, ExportAuditReport } from '@/core/lib/export/audit';
import { BODY_FONT_OPTIONS, bodyFontOption, headFontOption, paperTintOption } from '@/core/lib/export/bookStyle';
import { applyBlocks, getTemplate, TEMPLATES } from '@/core/lib/export/blocks';
import {
  applyEdition,
  applyEditionPreset,
  editionPreset,
  EDITION_PRESETS,
  resolveEdition,
  type BookEdition,
  type EditionFormat,
  type EditionId,
} from '@/core/lib/export/edition';
import {
  DEFAULT_FILE_NAME_TEMPLATE,
  FILE_NAME_TOKENS,
  FORMAT_LABEL,
  renderFileName,
  unknownTokens,
  type FileNameFormat,
} from '@/core/lib/export/file-name';
import { FRAME_PRESETS } from '@/core/lib/export/frame';
import { readLastChoice, writeLastChoice } from '@/core/lib/export/last-used';
import {
  appendHistory,
  clearHistory,
  readHistory,
  type ExportHistoryEntry,
} from '@/core/lib/export/history';
import { applyLayout, getLayoutPreset, LAYOUT_PRESETS } from '@/core/lib/export/layout';
import { revealFile } from '@/core/lib/export/output';
import { exportToDocx, exportToPdf, exportToPptx } from '@/core/lib/export';
import { formatBytes, formatDuration } from '@/core/lib/utils';
import type {
  ExportAuditResult,
  ExportProgress,
  ExportSettings,
  ExportStage,
  FrameStyle,
  Photo,
  Project,
} from '@/core/types/domain';
import { ListRow, SectionTitle } from '@/mobile/components/common';
import { setKeepAwake } from '@/mobile/platform/screen';
import { useAppSettings, loadSettings } from '@/mobile/support/app-settings';
import {
  Button,
  ConfirmDialog,
  Progress,
  Segmented,
  SelectSheet,
  SettingRow,
  Sheet,
  Slider,
  Spinner,
  TextField,
  Toggle,
  useToast,
} from '@/mobile/ui';
import { Icon } from '@/mobile/ui/icons';

export interface ExportDialogProps {
  open: boolean;
  project: Project;
  photos: Photo[];
  onClose: () => void;
}

/** 格式 id 与 core 的 FileNameFormat 完全一致，省一层映射。 */
type Format = FileNameFormat;
type RangeKey = 'all' | 'selected' | 'success';
type StepIndex = 0 | 1 | 2;

const STEPS: readonly string[] = ['格式', '版面', '执行'];

const FORMAT_ORDER: readonly Format[] = ['pdf', 'docx', 'pptx'];

const FORMAT_HINT: Record<Format, string> = {
  pdf: '适合打印与直接发给别人',
  docx: '可以继续在 Word 里改字',
  pptx: '一页一张，适合讲解',
};

/** editions 的键是 pdf / word / ppt，格式 id 是 pdf / docx / pptx。 */
const EDITION_KEY: Record<Format, EditionFormat> = {
  pdf: 'pdf',
  docx: 'word',
  pptx: 'ppt',
};

/** 版式预设（layout.ts 的 8 个）与画册风格（edition.ts 的 5 个）不是一套 id，这里认一下。 */
const PRESET_EDITION: Record<string, EditionId> = {
  photobook: 'photobook',
  contest: 'contact',
  tech: 'archive',
  minimal: 'gallery',
  journal: 'zine',
  magazine: 'archive',
  postcard: 'gallery',
  full: 'archive',
};

const EDITION_PRESET_ID: Record<EditionId, string> = {
  photobook: 'photobook',
  gallery: 'minimal',
  zine: 'journal',
  archive: 'tech',
  contact: 'contest',
};

const RANGE_OPTIONS: { value: RangeKey; label: string }[] = [
  { value: 'all', label: '全部照片' },
  { value: 'selected', label: '仅已选' },
  { value: 'success', label: '仅成功' },
];

const CANCEL_MESSAGE = '已取消导出';

/** core 的导出器没有 signal，只能在进度回调里中断：抛这个错，下层的 catch 会把它转成一条失败消息。 */
class ExportCanceledError extends Error {
  constructor() {
    super(CANCEL_MESSAGE);
    this.name = 'ExportCanceledError';
  }
}

interface RunProgress {
  stage: ExportStage;
  current: number;
  total: number;
  message: string;
  detail?: string;
}

interface RunRow {
  format: Format;
  ok: boolean;
  canceled: boolean;
  fileName: string;
  filePath?: string;
  pages?: number;
  bytes?: number;
  durationMs: number;
  error?: string;
  report?: ExportAuditReport;
}

interface RunStepState {
  format: Format;
  index: number;
  total: number;
}

type Picker = 'edition' | 'paper' | 'margin' | 'frame' | 'pptStop' | 'gutter' | 'bodyFont' | 'headFont';

function edgeOf(settings: ExportSettings): number {
  if (settings.imageQuality === 'ultra') return 2400;
  if (settings.imageQuality === 'standard') return 1200;
  return 1800;
}

function captionLabel(value: ExportSettings['captionStyle']): string {
  if (value === 'param') return '参数在下面';
  if (value === 'both') return '标题和参数都印';
  return '只印标题';
}

function frameLabel(value: FrameStyle): string {
  const found = FRAME_PRESETS.find((item) => item.id === value);
  return found ? found.label : '无相框';
}

function paperLabel(value: ExportSettings['paperSize']): string {
  return value === 'a5' ? 'A5（小册子）' : 'A4（常用）';
}

function marginLabel(value: ExportSettings['margins']): string {
  if (value === 'narrow') return '窄（1.6 cm）';
  if (value === 'wide') return '宽（3 cm）';
  return '常规（2.2 cm）';
}

function marginCm(value: ExportSettings['margins']): number {
  if (value === 'narrow') return 1.6;
  if (value === 'wide') return 3;
  return 2.2;
}

/** 把这一份版面存的边距（cm）翻译回界面上的三档，切格式时好显示成那一份的值。 */
function marginKey(cm: number): ExportSettings['margins'] {
  if (cm <= 1.9) return 'narrow';
  if (cm >= 2.6) return 'wide';
  return 'normal';
}

function timeLabel(ts: number): string {
  const date = new Date(ts);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const hm = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  if (sameDay) return `今天 ${hm}`;
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日 ${hm}`;
}

function verdictColor(verdict: ExportAuditResult['verdict']): string {
  const tone = VERDICT_TONE[verdict];
  if (tone === 'good') return 'var(--m-good)';
  if (tone === 'warn') return 'var(--m-warn)';
  return 'var(--m-bad)';
}

function FieldLabel({ children, hint }: { children: ReactNode; hint?: string }): JSX.Element {
  return (
    <div className="mb-2 flex items-baseline justify-between gap-3">
      <span className="text-[13px] font-medium" style={{ color: 'var(--m-ink-2)' }}>
        {children}
      </span>
      {hint ? (
        <span className="text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
          {hint}
        </span>
      ) : null}
    </div>
  );
}

function Note({ children }: { children: ReactNode }): JSX.Element {
  return (
    <p className="mt-1.5 text-[12px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
      {children}
    </p>
  );
}

export function ExportDialog({ open, project, photos, onClose }: ExportDialogProps): JSX.Element | null {
  const toast = useToast();
  const { settings: appSettings } = useAppSettings();

  const [step, setStep] = useState<StepIndex>(0);
  const [format, setFormat] = useState<Format>('pdf');
  const [also, setAlso] = useState<Format[]>([]);
  const [range, setRange] = useState<RangeKey>('all');
  const [draft, setDraft] = useState<ExportSettings>(project.exportSettings);
  const [layoutId, setLayoutId] = useState<Record<Format, string>>({
    pdf: 'photobook',
    docx: 'photobook',
    pptx: 'photobook',
  });
  const [picker, setPicker] = useState<Picker | null>(null);
  const [chapters, setChapters] = useState<BookChapter[]>([]);
  const [history, setHistory] = useState<ExportHistoryEntry[]>([]);

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<RunProgress | null>(null);
  const [runStep, setRunStep] = useState<RunStepState | null>(null);
  const [rows, setRows] = useState<RunRow[]>([]);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [confirmCancel, setConfirmCancel] = useState(false);

  const [audit, setAudit] = useState<ExportAuditResult | null>(null);
  const [auditReport, setAuditReport] = useState<ExportAuditReport | null>(null);
  const [auditBusy, setAuditBusy] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);

  const canceledRef = useRef(false);
  const busyRef = useRef(false);
  const startedAtRef = useRef(0);
  const peakRef = useRef(0);

  const auditEnabled = appSettings?.exportAudit !== false;

  const pickedPhotos = useMemo(() => {
    const alive = photos.filter((photo) => !photo.deletedAt);
    if (range === 'selected') return alive.filter((photo) => photo.selected);
    if (range === 'success') return alive.filter((photo) => photo.status === 'success');
    return alive;
  }, [photos, range]);

  // 页数：先按 core 的章节估算（封面 + 总览 + 每章扉页 + 每张一页），
  // 再按界面上的开关把不会出现的页减掉，所以数字是跟着选项动的。
  const pagePlan = useMemo(() => {
    const count = pickedPhotos.length;
    if (count === 0) return { pages: 0, pad4: 0, photos: 0 };
    const picked = new Set(pickedPhotos.map((photo) => photo.id));
    const openers = chapters.filter(
      (chapter) => chapter.photoIds.filter((id) => picked.has(id)).length >= 4,
    ).length;
    const base = estimatePages(chapters, count);
    const appendix = (draft.captionStyle ?? 'title') === 'both' ? 0 : 1;
    const pages = Math.max(
      1,
      base -
        (draft.includeCover ? 0 : 1) -
        (draft.includeOverview ? 0 : 1) -
        Math.max(0, chapters.length - openers) +
        appendix,
    );
    return { pages, pad4: (4 - (pages % 4)) % 4, photos: count };
  }, [chapters, draft.captionStyle, draft.includeCover, draft.includeOverview, pickedPhotos]);

  // 体积：按画质对应的像素边长估，PDF 算的是每页一张底图，Word/PPT 算的是每张照片。
  const estimatedBytes = useMemo(() => {
    const pages = Math.max(1, pagePlan.pages);
    if (format === 'pdf') return Math.round(pages * 2400 * 3200 * 0.03 + pages * 2048);
    const edge = edgeOf(draft);
    return Math.round(pagePlan.photos * edge * edge * 0.09 + pages * 2048);
  }, [draft, format, pagePlan]);

  const templateText = (draft.fileNameTemplate ?? '').trim();
  const fileNamePreview = renderFileName({
    template: templateText || DEFAULT_FILE_NAME_TEMPLATE,
    projectName: project.name,
    format,
    photoCount: pagePlan.photos,
  });
  const badTokens = templateText ? unknownTokens(templateText) : [];

  const formatKey = EDITION_KEY[format];
  const edition: BookEdition = useMemo(() => resolveEdition(draft, formatKey), [draft, formatKey]);
  const styleHint = editionPreset(edition.edition).hint;
  const activePreset = getLayoutPreset(layoutId[format]) ?? getLayoutPreset('photobook');

  const darkPhotos = useMemo(
    () =>
      pickedPhotos.filter((photo) => {
        const light = photo.analysis?.score?.breakdown?.lighting;
        return typeof light === 'number' && light > 0 && light < 70;
      }).length,
    [pickedPhotos],
  );

  const projectHistory = useMemo(
    () => history.filter((entry) => entry.projectId === project.id).slice(0, 5),
    [history, project.id],
  );

  // 打开时重新读一遍：导出设置、章节、历史。
  useEffect(() => {
    if (!open) return;
    let alive = true;
    const saved = project.exportSettings;
    setDraft(saved);
    setStep(0);
    setRows([]);
    setProgress(null);
    setRunStep(null);
    setAudit(null);
    setAuditReport(null);
    setAuditError(null);
    setElapsedMs(0);
    // 上次导的格式与「同时导出」组合记在 localStorage 里，打开就回到那一套，
    // 常印稿子的人不用每次都重选。
    const last = readLastChoice();
    setFormat(last.format);
    setAlso(last.also.filter((item) => item !== last.format));
    setLayoutId({
      pdf: EDITION_PRESET_ID[resolveEdition(saved, 'pdf').edition],
      docx: EDITION_PRESET_ID[resolveEdition(saved, 'word').edition],
      pptx: EDITION_PRESET_ID[resolveEdition(saved, 'ppt').edition],
    });
    void (async () => {
      const [book, list, appSettings] = await Promise.all([
        readBook(project.id),
        readHistory(),
        loadSettings().catch(() => null),
      ]);
      if (!alive) return;
      setChapters(book?.chapters ?? []);
      setHistory(list);
      // 设置页里的「默认相框」：项目自己没选过相框时用它开局。
      // 这样用户在设置里选的相框是真的生效的，而不是一个存了没人读的开关。
      const prefer = appSettings?.defaultFrame;
      if (prefer) {
        setDraft((current) =>
          current.frame == null ? { ...current, frame: prefer as FrameStyle } : current,
        );
      }
    })();
    return () => {
      alive = false;
    };
  }, [open, project.id, project.exportSettings]);

  // 导出时一直在走，计时器每秒报一次，让「已用 X 秒」是真的。
  useEffect(() => {
    if (!busy) return;
    const timer = window.setInterval(() => {
      setElapsedMs(Date.now() - startedAtRef.current);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [busy]);

  const patch = (next: Partial<ExportSettings>): void => {
    setDraft((prev) => ({ ...prev, ...next }));
  };

  const writeEdition = (next: ExportSettings, nextEdition: BookEdition): ExportSettings =>
    applyEdition(next, formatKey, nextEdition);

  const pickPreset = (id: string): void => {
    const preset = getLayoutPreset(id);
    if (!preset) return;
    const laid = applyLayout({ ...draft }, preset.layout);
    const merged: ExportSettings = preset.patch ? { ...laid, ...preset.patch } : laid;
    const current = resolveEdition(merged, formatKey);
    const nextEdition: BookEdition = {
      ...current,
      edition: PRESET_EDITION[id] ?? current.edition,
      layout: preset.layout,
    };
    setDraft(writeEdition(merged, nextEdition));
    setLayoutId((prev) => ({ ...prev, [format]: id }));
  };

  const pickTemplate = (id: string): void => {
    const template = getTemplate(id);
    if (!template) return;
    const merged: ExportSettings = {
      ...applyBlocks({ ...draft }, template.blocks),
      ...(template.patch ?? {}),
      templateId: id,
    };
    setDraft(writeEdition(merged, resolveEdition(merged, formatKey)));
  };

  const pickEditionPreset = (id: EditionId): void => {
    const current = resolveEdition(draft, formatKey);
    const nextEdition = applyEditionPreset(current, id, true, formatKey);
    setDraft(writeEdition({ ...draft }, nextEdition));
    setLayoutId((prev) => ({ ...prev, [format]: EDITION_PRESET_ID[id] }));
  };

  const pickMargins = (value: ExportSettings['margins']): void => {
    const current = resolveEdition(draft, formatKey);
    const nextEdition: BookEdition = { ...current, marginCm: marginCm(value) };
    setDraft(writeEdition({ ...draft, margins: value }, nextEdition));
  };

  const switchFormat = (next: Format): void => {
    setFormat(next);
    setAlso((prev) => {
      const rest = prev.filter((item) => item !== next);
      writeLastChoice({ format: next, also: rest });
      return rest;
    });
    const nextEdition = resolveEdition(draft, EDITION_KEY[next]);
    setDraft((prev) => applyLayout({ ...prev, margins: marginKey(nextEdition.marginCm) }, nextEdition.layout));
    setLayoutId((prev) => ({ ...prev, [next]: EDITION_PRESET_ID[nextEdition.edition] }));
  };

  const toggleToken = (token: string): void => {
    const base = templateText || DEFAULT_FILE_NAME_TEMPLATE;
    if (base.includes(token)) return;
    patch({ fileNameTemplate: `${base}${token}` });
  };

  const toggleAlso = (target: Format): void => {
    setAlso((prev) => {
      const next = prev.includes(target) ? prev.filter((item) => item !== target) : [...prev, target];
      writeLastChoice({ also: next });
      return next;
    });
  };

  const guardCancel = (): void => {
    if (canceledRef.current) throw new ExportCanceledError();
  };

  const runOne = async (
    target: Format,
    settings: ExportSettings,
    picked: Photo[],
    book: BookChapter[],
  ): Promise<RunRow> => {
    const startedAt = Date.now();
    const label = FORMAT_LABEL[target];
    const targetKey = EDITION_KEY[target];
    const finalSettings = applyEdition(settings, targetKey, resolveEdition(settings, targetKey));
    const fallbackName = renderFileName({
      template: (finalSettings.fileNameTemplate ?? '').trim() || DEFAULT_FILE_NAME_TEMPLATE,
      projectName: project.name,
      format: target,
      photoCount: picked.length,
    });

    try {
      if (target === 'docx') {
        const result = await exportToDocx({
          project,
          photos: picked,
          settings: finalSettings,
          onProgress: (next: ExportProgress) => {
            guardCancel();
            setProgress({
              stage: next.stage,
              current: next.current,
              total: next.total,
              message: `${label} · ${next.message || '正在导出…'}`,
              detail: next.detail,
            });
          },
        });
        if (result.ok) {
          return {
            format: target,
            ok: true,
            canceled: false,
            fileName: result.fileName ?? fallbackName,
            filePath: result.filePath,
            pages: result.report?.pageCount ?? pagePlan.pages,
            bytes: result.bytes,
            durationMs: Date.now() - startedAt,
            report: result.report,
          };
        }
        const message = result.error?.message ?? '导出失败';
        return {
          format: target,
          ok: false,
          canceled: message === CANCEL_MESSAGE,
          fileName: result.fileName ?? fallbackName,
          filePath: result.filePath,
          durationMs: Date.now() - startedAt,
          error: message,
          report: result.report,
        };
      }

      if (target === 'pptx') {
        const result = await exportToPptx({
          project,
          photos: picked,
          settings: finalSettings,
          imageEdge: edgeOf(finalSettings),
          onStage: (stage, message, detail) => {
            guardCancel();
            setProgress({
              stage,
              current: 0,
              total: 0,
              message: `${label} · ${message}`,
              detail,
            });
          },
          onProgress: (done, total) => {
            guardCancel();
            setProgress({
              stage: 'rendering',
              current: done,
              total,
              message: `${label} · 正在生成第 ${done}/${total} 页…`,
              detail: '每页的文字与图片按版心落位',
            });
          },
        });
        return {
          format: target,
          ok: true,
          canceled: false,
          fileName: result.fileName ?? fallbackName,
          filePath: result.filePath,
          pages: result.report?.pageCount ?? pagePlan.pages,
          bytes: result.bytes,
          durationMs: Date.now() - startedAt,
          report: result.report,
        };
      }

      const result = await exportToPdf({
        project,
        photos: picked,
        settings: finalSettings,
        chapters: book,
        onStage: (stage, message, detail) => {
          guardCancel();
          setProgress({
            stage,
            current: 0,
            total: 0,
            message: `${label} · ${message}`,
            detail,
          });
        },
        onProgress: (done, total) => {
          guardCancel();
          setProgress({
            stage: 'encoding',
            current: done,
            total,
            message: `${label} · 正在合成第 ${Math.min(done + 1, total)}/${total} 页…`,
            detail: '逐页光栅化后写入 PDF',
          });
        },
      });
      if (result.ok) {
        return {
          format: target,
          ok: true,
          canceled: false,
          fileName: fallbackName,
          filePath: result.filePath,
          pages: result.report?.pageCount ?? pagePlan.pages,
          durationMs: Date.now() - startedAt,
          report: result.report,
        };
      }
      return {
        format: target,
        ok: false,
        canceled: result.canceled === true || result.error === CANCEL_MESSAGE,
        fileName: fallbackName,
        filePath: result.filePath,
        durationMs: Date.now() - startedAt,
        error: result.error ?? result.failedReason ?? '导出失败',
        report: result.report,
      };
    } catch (error) {
      const canceled = error instanceof ExportCanceledError;
      return {
        format: target,
        ok: false,
        canceled,
        fileName: fallbackName,
        durationMs: Date.now() - startedAt,
        error: canceled ? CANCEL_MESSAGE : error instanceof Error ? error.message : '导出失败',
      };
    }
  };

  const runAudit = async (report: ExportAuditReport): Promise<void> => {
    setAuditReport(report);
    setAudit(null);
    setAuditError(null);
    setAuditBusy(true);
    try {
      const outcome = await auditExportReport(report);
      if (outcome.ok && outcome.result) {
        setAudit(outcome.result);
      } else {
        setAuditError(outcome.error ?? '体检没跑成，先看下面的本地量测。');
      }
    } catch (error) {
      setAuditError(error instanceof Error ? error.message : '体检没跑成，先看下面的本地量测。');
    } finally {
      setAuditBusy(false);
    }
  };

  const runQueue = async (settings: ExportSettings, targets: readonly Format[]): Promise<void> => {
    if (busyRef.current) return;
    const picked = pickedPhotos;
    if (picked.length === 0) {
      toast('没有可导出的照片', '换一个范围试试', 'bad');
      return;
    }
    busyRef.current = true;
    canceledRef.current = false;
    peakRef.current = 0;
    startedAtRef.current = Date.now();
    setBusy(true);
    setStep(2);
    setRows([]);
    setProgress(null);
    setRunStep(null);
    setElapsedMs(0);
    setAudit(null);
    setAuditReport(null);
    setAuditError(null);

    // 导出可能跑一两分钟，中途自动锁屏会把活掐掉（小米/OPPO 尤其爱在息屏后冻结）。
    // 这里只在真的开始导出时点亮常亮，结束后无条件还原。
    void setKeepAwake(true);

    const output: RunRow[] = [];
    try {
      // 每个格式各写自己那份 editions[format]，这样一次导多个也不会互相顶掉。
      let persisted = settings;
      for (const target of targets) {
        const key = EDITION_KEY[target];
        persisted = applyEdition(persisted, key, resolveEdition(persisted, key));
      }
      setDraft(persisted);
      try {
        await ProjectRepository.update(project.id, { exportSettings: persisted });
      } catch {
        // 写不回版面设置不影响这一次导出，只是下次打开要重选。
      }

      for (let index = 0; index < targets.length; index += 1) {
        const target = targets[index];
        if (canceledRef.current) break;
        setRunStep({ format: target, index: index + 1, total: targets.length });
        const row = await runOne(target, persisted, picked, chapters);
        output.push(row);
        setRows([...output]);
        // 取消掉的那一次不写历史：它没产出文件，留着只会让「最近导出」变脏。
        if (row.canceled) break;
        try {
          const list = await appendHistory({
            projectId: project.id,
            projectName: project.name,
            format: target,
            fileName: row.fileName,
            filePath: row.filePath,
            pages: row.pages,
            photoCount: picked.length,
            ok: row.ok,
            error: row.canceled ? CANCEL_MESSAGE : row.error,
            settings: persisted,
          });
          setHistory(list);
        } catch {
          // 历史写不进去不影响文件本身。
        }
      }
    } finally {
      busyRef.current = false;
      void setKeepAwake(false);
      setBusy(false);
      setRunStep(null);
      setProgress(null);
      setElapsedMs(Date.now() - startedAtRef.current);
    }

    const failed = output.filter((row) => !row.ok && !row.canceled);
    const canceled = output.some((row) => row.canceled);
    const done = output.filter((row) => row.ok);
    if (done.length > 0 && failed.length === 0 && !canceled) {
      toast('导出完成', done.map((row) => row.fileName).join('、'), 'good');
    } else if (failed.length > 0) {
      toast('有格式没导出来', failed[0].error ?? '看看下面的说明', 'bad');
    }

    // 版面量测是本地现成的，不管设置开没开都先摆出来；
    // 设置里开着「导出体检」才再让模型看一遍。
    const withReport =
      output.find((row) => row.ok && row.format === 'pdf' && row.report) ??
      output.find((row) => row.ok && row.report);
    if (withReport?.report) {
      if (auditEnabled) {
        void runAudit(withReport.report);
      } else {
        setAuditReport(withReport.report);
      }
    }
  };

  const startExport = (): void => {
    void runQueue(draft, [format, ...also]);
  };

  const retryRow = (row: RunRow): void => {
    void runQueue(draft, [row.format]);
  };

  const redoFromHistory = (entry: ExportHistoryEntry): void => {
    if (busyRef.current) return;
    if (entry.settings) {
      setDraft(entry.settings);
      const nextEdition = resolveEdition(entry.settings, EDITION_KEY[entry.format]);
      setLayoutId((prev) => ({ ...prev, [entry.format]: EDITION_PRESET_ID[nextEdition.edition] }));
    }
    setFormat(entry.format);
    void runQueue(entry.settings ?? draft, [entry.format]);
  };

  const clearAllHistory = (): void => {
    void (async () => {
      try {
        const list = await clearHistory();
        setHistory(list);
        toast('导出记录已清空');
      } catch {
        toast('清空失败', '稍后再试', 'bad');
      }
    })();
  };

  const requestClose = (): void => {
    if (busyRef.current) {
      setConfirmCancel(true);
      return;
    }
    onClose();
  };

  // 分享：core 的 saveDocument 在落盘那一刻已经替我们拉过一次系统分享面板。
  // 它只把「本机 App 文档目录」这类中文位置交给 UI，不把文件的 uri 透出来，
  // 所以事后这个按钮只有在确实拿到路径时才能真正再分享一次，拿不到就如实说明。
  const shareRow = (row: RunRow): void => {
    const target = row.filePath ?? '';
    const hasRealPath = target.includes('/') || target.includes('\\') || target.startsWith('file:');
    if (!hasRealPath) {
      toast(
        '保存时已经弹出过系统分享',
        `文件在「${target || '本机 App 文档目录'}」。这里拿不到文件的真实地址，需要再发一次就在系统文件管理器或聊天软件里选它。`,
      );
      return;
    }
    void (async () => {
      try {
        await revealFile(target);
        toast('已请求系统分享', '没弹出来的话，文件已经存好了');
      } catch {
        toast('分享没能拉起来', '文件已经存好，可以在系统文件管理里找', 'bad');
      }
    })();
  };

  // 进度条按 core 报的真实页数/张数算；没有总数时按阶段给一个粗位置。
  // 用峰值保证不倒退：PDF 是「先报合成中、再逐页光栅化」，不这么做条会往回跳。
  const rawPercent = (() => {
    if (!progress) return busy ? 4 : 0;
    if (progress.total > 0) {
      return Math.max(8, Math.min(96, 8 + Math.round((progress.current / progress.total) * 88)));
    }
    if (progress.stage === 'packing') return 40;
    if (progress.stage === 'rendering') return 25;
    if (progress.stage === 'done') return 100;
    return 8;
  })();
  if (rawPercent > peakRef.current) peakRef.current = rawPercent;
  const percent = busy ? peakRef.current : rawPercent;

  const totalPages = rows.reduce((sum, row) => sum + (row.pages ?? 0), 0);
  const totalBytes = rows.reduce((sum, row) => sum + (row.bytes ?? 0), 0);
  const localIssues: AuditIssue[] = auditReport
    ? auditReport.localIssues.filter((item) => item.level !== 'info').slice(0, 8)
    : [];

  const stepStrip = (
    <div className="mb-4 mt-1 flex items-center gap-2">
      {STEPS.map((label, index) => {
        const active = step === index;
        const done = step > index;
        return (
          <div key={label} className="flex flex-1 items-center gap-1.5">
            <span
              className={
                active || done
                  ? 'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11.5px] font-semibold text-white'
                  : 'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11.5px] font-semibold'
              }
              style={{
                background: active || done ? 'var(--m-copper)' : 'var(--m-surface-2)',
                color: active || done ? undefined : 'var(--m-ink-3)',
                transition: 'background-color var(--m-dur-2) var(--m-ease), color var(--m-dur-2) var(--m-ease)',
              }}
            >
              {done ? <Icon.check size={13} /> : index + 1}
            </span>
            <span
              className="truncate text-[12.5px] font-medium"
              style={{ color: active ? 'var(--m-ink)' : 'var(--m-ink-3)' }}
            >
              {label}
            </span>
          </div>
        );
      })}
    </div>
  );

  const footer = busy ? (
    <Button block size="lg" variant="danger" onClick={() => setConfirmCancel(true)}>
      取消导出
    </Button>
  ) : step === 0 ? (
    <div className="flex items-center gap-2">
      <Button size="lg" variant="secondary" onClick={onClose}>
        关闭
      </Button>
      <Button block size="lg" variant="primary" disabled={pagePlan.photos === 0} onClick={() => setStep(1)}>
        下一步 · 版面
      </Button>
    </div>
  ) : step === 1 ? (
    <div className="flex items-center gap-2">
      <Button size="lg" variant="secondary" onClick={() => setStep(0)}>
        上一步
      </Button>
      <Button block size="lg" variant="primary" disabled={pagePlan.photos === 0} onClick={startExport}>
        开始导出
      </Button>
    </div>
  ) : (
    <div className="flex items-center gap-2">
      <Button size="lg" variant="secondary" onClick={() => setStep(1)}>
        改版面
      </Button>
      <Button block size="lg" variant="primary" disabled={pagePlan.photos === 0} onClick={startExport}>
        {rows.length > 0
          ? '再导一次'
          : also.length > 0
            ? `依次导出 ${also.length + 1} 个格式`
            : `开始导出 ${FORMAT_LABEL[format]}`}
      </Button>
    </div>
  );

  return (
    <Sheet
      open={open}
      onClose={requestClose}
      full
      title="导出"
      subtitle={
        pagePlan.photos === 0
          ? '这个范围里没有照片，换一个再走'
          : `${pagePlan.photos} 张 · 约 ${pagePlan.pages} 页 · 约 ${formatBytes(estimatedBytes)}`
      }
      footer={footer}
    >
      {stepStrip}

      {step === 0 ? (
        <div className="pb-2">
          <SectionTitle title="导出成什么" hint="三种格式各留一份版面设置" />
          <Segmented<Format>
            value={format}
            options={FORMAT_ORDER.map((item) => ({ value: item, label: FORMAT_LABEL[item] }))}
            onChange={switchFormat}
          />
          <Note>
            {FORMAT_LABEL[format]}：{FORMAT_HINT[format]}。换格式会记住各自排过的版面，切回来还是那一版。
          </Note>

          <div className="mt-4">
            <FieldLabel hint={also.length > 0 ? `一共导 ${also.length + 1} 个` : '可选'}>同时导出</FieldLabel>
            <div className="flex flex-wrap gap-2">
              {FORMAT_ORDER.filter((item) => item !== format).map((item) => {
                const on = also.includes(item);
                return (
                  <button
                    key={item}
                    type="button"
                    className="m-press flex min-h-[44px] items-center gap-1.5 rounded-full px-4 text-[13px] font-medium"
                    style={{
                      background: on ? 'var(--m-copper-soft)' : 'var(--m-surface)',
                      color: on ? 'var(--m-copper-ink)' : 'var(--m-ink-2)',
                      border: `1px solid ${on ? 'var(--m-copper)' : 'var(--m-line-strong)'}`,
                    }}
                    aria-pressed={on}
                    onClick={() => toggleAlso(item)}
                  >
                    {on ? <Icon.check size={14} /> : <Icon.plus size={14} />}
                    {FORMAT_LABEL[item]}
                  </button>
                );
              })}
            </div>
            <Note>
              {also.length > 0
                ? `依次导 ${also.length + 1} 个格式，做完一起看结果；每个格式用自己那份版面。`
                : '一次只导一个格式。要一起导就选上，导出时按顺序一个一个来。'}
            </Note>
          </div>

          <div className="mt-6">
            <SectionTitle title="导出哪些" hint="只影响这一次" />
            <Segmented<RangeKey> value={range} options={RANGE_OPTIONS} onChange={setRange} />
            <Note>
              {pagePlan.photos} 张会进这一册；范围不写回项目，项目里的选中状态不变。
            </Note>
          </div>

          <div
            className="mt-6 rounded-[var(--m-r-sm)] px-4 py-3"
            style={{ background: 'var(--m-surface-2)', border: '1px solid var(--m-line)' }}
          >
            <div className="flex items-baseline justify-between">
              <span className="text-[13px]" style={{ color: 'var(--m-ink-2)' }}>
                这一册大约
              </span>
              <span className="m-num text-[15px] font-semibold" style={{ color: 'var(--m-ink)' }}>
                {pagePlan.pages} 页 · {formatBytes(estimatedBytes)}
              </span>
            </div>
            <p className="mt-1 text-[11.5px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
              含封面、总览、章扉与技术附录；页数按装订要取 4 的倍数
              {pagePlan.pad4 > 0 ? `，还差 ${pagePlan.pad4} 页` : '，正好是 4 的倍数'}。
            </p>
          </div>

          {darkPhotos > 0 ? (
            <div
              className="mt-3 rounded-[var(--m-r-sm)] px-4 py-3"
              style={{ background: 'var(--m-copper-soft)', border: '1px solid var(--m-line-strong)' }}
            >
              <p className="text-[12.5px] leading-relaxed" style={{ color: 'var(--m-copper-ink)' }}>
                有 {darkPhotos} 张偏暗（光线分低于 70）。纸面比屏幕更吃暗，印前把暗部提亮 2~3%、黑色别压到纯黑。
              </p>
            </div>
          ) : null}

          <div className="mt-6">
            <SectionTitle
              title="最近导出"
              hint={projectHistory.length > 0 ? '点一条按当时的版面重导' : undefined}
              action={
                projectHistory.length > 0 ? (
                  <button
                    type="button"
                    className="m-press flex min-h-[44px] items-center px-2 text-[12.5px]"
                    style={{ color: 'var(--m-ink-3)' }}
                    onClick={clearAllHistory}
                  >
                    清空记录
                  </button>
                ) : undefined
              }
            />
            {projectHistory.length === 0 ? (
              <p className="px-1 py-3 text-[12.5px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
                这个项目还没导出过。导完这里会留下记录，下次直接重导。
              </p>
            ) : (
              <div
                className="overflow-hidden rounded-[var(--m-r-sm)]"
                style={{ background: 'var(--m-surface)', border: '1px solid var(--m-line)' }}
              >
                {projectHistory.map((entry, index) => (
                  <ListRow
                    key={`${entry.ts}-${entry.fileName}`}
                    icon={<Icon.download size={18} />}
                    title={`${FORMAT_LABEL[entry.format]} · ${entry.fileName}`}
                    subtitle={`${timeLabel(entry.ts)} · ${entry.photoCount} 张${entry.pages ? ` · ${entry.pages} 页` : ''}${
                      entry.ok ? '' : ' · 上次没成功'
                    }`}
                    trailing={<Icon.chevronRight size={16} />}
                    last={index === projectHistory.length - 1}
                    onClick={() => redoFromHistory(entry)}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {step === 1 ? (
        <div className="pb-2">
          <SectionTitle title="版式" hint={`当前存在 ${FORMAT_LABEL[format]} 这一份`} />
          <div className="grid grid-cols-2 gap-2">
            {LAYOUT_PRESETS.map((preset) => {
              const active = layoutId[format] === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  className="m-press flex min-h-[58px] flex-col items-start justify-center rounded-[var(--m-r-sm)] px-3 py-2 text-left"
                  style={{
                    background: active ? 'var(--m-copper-soft)' : 'var(--m-surface)',
                    border: `1px solid ${active ? 'var(--m-copper)' : 'var(--m-line)'}`,
                  }}
                  aria-pressed={active}
                  onClick={() => pickPreset(preset.id)}
                >
                  <span className="truncate text-[13.5px] font-medium" style={{ color: active ? 'var(--m-copper-ink)' : 'var(--m-ink)' }}>
                    {preset.name}
                  </span>
                  <span className="m-clamp-2 mt-0.5 text-[11px] leading-snug" style={{ color: 'var(--m-ink-3)' }}>
                    {preset.hint}
                  </span>
                </button>
              );
            })}
          </div>
          {activePreset ? (
            <Note>
              选中的是「{activePreset.name}」。版式只决定每页怎么摆，照片和文字仍来自项目本身。
            </Note>
          ) : null}

          <div className="mt-5">
            <FieldLabel hint="只换印哪些板块，不动版式">板块模板</FieldLabel>
            <div className="flex flex-wrap gap-2">
              {TEMPLATES.map((template) => {
                const active = (draft.templateId ?? '') === template.id;
                return (
                  <button
                    key={template.id}
                    type="button"
                    className="m-press flex min-h-[44px] items-center rounded-full px-3.5 text-[12.5px] font-medium"
                    style={{
                      background: active ? 'var(--m-copper-soft)' : 'var(--m-surface)',
                      color: active ? 'var(--m-copper-ink)' : 'var(--m-ink-2)',
                      border: `1px solid ${active ? 'var(--m-copper)' : 'var(--m-line-strong)'}`,
                    }}
                    aria-pressed={active}
                    onClick={() => pickTemplate(template.id)}
                  >
                    {template.name}
                  </button>
                );
              })}
            </div>
            <Note>
              {(draft.templateId ? getTemplate(draft.templateId)?.hint : null) ??
                '模板会决定这一册印哪些内容。选了「整页大图」就只剩一张图顶满版心，编号与标题收进书末附录。'}
            </Note>
          </div>

          <div className="mt-5 overflow-hidden rounded-[var(--m-r-sm)]" style={{ border: '1px solid var(--m-line)', background: 'var(--m-surface)' }}>
            <SettingRow
              title="画册风格"
              description={`${editionPreset(edition.edition).name} · ${styleHint}`}
              control={<Icon.chevronRight size={16} />}
              onClick={() => setPicker('edition')}
            />
            <SettingRow
              title="纸张"
              description={format === 'pptx' ? '幻灯片按 16:9 画幅出' : 'A4 打得多、A5 更像小册子'}
              control={<span className="text-[13px]" style={{ color: 'var(--m-ink-3)' }}>{format === 'pptx' ? '16:9' : paperLabel(draft.paperSize)}</span>}
              onClick={() => setPicker('paper')}
            />
            <SettingRow
              title="页边距"
              description="越宽越像画册，越窄塞得越多"
              control={<span className="text-[13px]" style={{ color: 'var(--m-ink-3)' }}>{marginLabel(draft.margins)}</span>}
              onClick={() => setPicker('margin')}
            />
            <SettingRow
              title="相框"
              description={`${frameLabel(draft.frame)} · 相框会直接画进照片，三种格式都生效`}
              control={<Icon.chevronRight size={16} />}
              onClick={() => setPicker('frame')}
              last
            />
          </div>

          {format === 'pptx' ? (
            <div className="mt-5">
              <FieldLabel hint="一页一张，放映用">幻灯片编排</FieldLabel>
              <Segmented<'book' | 'split' | 'stacked' | 'full'>
                value={(draft.pptLayout ?? 'book') as 'book' | 'split' | 'stacked' | 'full'}
                options={[
                  { value: 'book', label: '画册' },
                  { value: 'split', label: '左右' },
                  { value: 'stacked', label: '上下' },
                  { value: 'full', label: '满版' },
                ]}
                onChange={(next) => patch({ pptLayout: next })}
              />
              <Note>
                {draft.pptLayout === 'split'
                  ? '一张照片一页：左边大图，右边标题、故事与拍摄手法。'
                  : draft.pptLayout === 'stacked'
                    ? '一张照片一页：上半大图，下面正文与手法分两栏，竖构图不再被挤成窄条。'
                    : draft.pptLayout === 'full'
                      ? '一张照片一页：整页大图，标题与参数压在图下，像画册跨页。'
                      : '按版式预设的顺序排每一页，排法跟 PDF 那一份一致。'}
              </Note>

              <div className="mt-4">
                <FieldLabel>画幅</FieldLabel>
                <Segmented<'wide' | 'standard'>
                  value={(draft.pptAspect ?? 'wide') as 'wide' | 'standard'}
                  options={[
                    { value: 'wide', label: '16:9 宽屏' },
                    { value: 'standard', label: '4:3 标准' },
                  ]}
                  onChange={(next) => patch({ pptAspect: next })}
                />
              </div>

              <div className="mt-4">
                <FieldLabel hint="放映时自动播">动效</FieldLabel>
                <Segmented<'none' | 'subtle' | 'cinematic'>
                  value={(draft.pptMotion ?? 'subtle') as 'none' | 'subtle' | 'cinematic'}
                  options={[
                    { value: 'none', label: '不动' },
                    { value: 'subtle', label: '克制' },
                    { value: 'cinematic', label: '电影' },
                  ]}
                  onChange={(next) => patch({ pptMotion: next })}
                />
                <Note>
                  {draft.pptMotion === 'none'
                    ? '不加动效，导出跟以前的静态页一样。'
                    : draft.pptMotion === 'cinematic'
                      ? '转场更慢、推近幅度更大，适合当片头片尾播。'
                      : '淡入、照片缓慢推近，按 F5 就能放映，不晃眼。'}
                </Note>
              </div>

              <div className="mt-3 overflow-hidden rounded-[var(--m-r-sm)]" style={{ border: '1px solid var(--m-line)', background: 'var(--m-surface)' }}>
                <SettingRow
                  title="每页停留"
                  description="设了秒数放映时自动翻页"
                  control={
                    <span className="text-[13px]" style={{ color: 'var(--m-ink-3)' }}>
                      {draft.pptAutoAdvanceSec ? `${draft.pptAutoAdvanceSec} 秒` : '手动翻页'}
                    </span>
                  }
                  onClick={() => setPicker('pptStop')}
                />
                <SettingRow
                  title="循环放映"
                  description={draft.pptAutoAdvanceSec ? '播完最后一页回到第一页' : '先设每页停留秒数，才谈得上循环'}
                  control={
                    <Toggle
                      checked={draft.pptLoop === true}
                      onChange={(next) => patch({ pptLoop: next })}
                      label="循环放映"
                      disabled={!draft.pptAutoAdvanceSec}
                    />
                  }
                  last
                />
              </div>
            </div>
          ) : null}

          <div className="mt-5">
            <FieldLabel hint="越大越清楚，文件也越大">画质</FieldLabel>
            <Segmented<'standard' | 'high' | 'ultra'>
              value={(draft.imageQuality ?? 'high') as 'standard' | 'high' | 'ultra'}
              options={[
                { value: 'standard', label: '标准 1200' },
                { value: 'high', label: '高清 1800' },
                { value: 'ultra', label: '超清 2400' },
              ]}
              onChange={(next) => patch({ imageQuality: next })}
            />
          </div>

          <div className="mt-5">
            <FieldLabel>图注</FieldLabel>
            <Segmented<'title' | 'param' | 'both'>
              value={(draft.captionStyle ?? 'title') as 'title' | 'param' | 'both'}
              options={[
                { value: 'title', label: '标题' },
                { value: 'param', label: '参数' },
                { value: 'both', label: '都有' },
              ]}
              onChange={(next) => patch({ captionStyle: next })}
            />
            <Note>现在印：{captionLabel(draft.captionStyle)}。</Note>
          </div>

          <div className="mt-5">
            <FieldLabel hint={`${(draft.lineSpacing ?? 1.6).toFixed(1)} 倍`}>行距</FieldLabel>
            <Slider
              value={draft.lineSpacing ?? 1.6}
              min={1.4}
              max={1.8}
              step={0.2}
              onChange={(next) => patch({ lineSpacing: (next <= 1.5 ? 1.4 : next >= 1.7 ? 1.8 : 1.6) as 1.4 | 1.6 | 1.8 })}
              format={(value) => `${value.toFixed(1)} 倍`}
            />
          </div>

          <div className="mt-5">
            <FieldLabel hint="纸面比屏幕吃暗，米白更耐看">纸张底色</FieldLabel>
            <Segmented<'white' | 'ivory' | 'gray' | 'night'>
              value={(draft.paper ?? 'white') as 'white' | 'ivory' | 'gray' | 'night'}
              options={[
                { value: 'white', label: '纯白' },
                { value: 'ivory', label: '米白' },
                { value: 'gray', label: '浅灰' },
                { value: 'night', label: '深色' },
              ]}
              onChange={(next) => patch({ paper: next })}
            />
            <Note>{paperTintOption(draft.paper).hint}</Note>
          </div>

          <div className="mt-5 overflow-hidden rounded-[var(--m-r-sm)]" style={{ border: '1px solid var(--m-line)', background: 'var(--m-surface)' }}>
            <SettingRow
              title="纸张方向"
              description={format === 'pptx' ? '幻灯片固定横向' : '横版适合宽构图，竖版更常见'}
              control={
                format === 'pptx' ? (
                  <span className="text-[13px]" style={{ color: 'var(--m-ink-3)' }}>
                    横版
                  </span>
                ) : (
                  <Segmented<'portrait' | 'landscape'>
                    value={(draft.orientation ?? 'portrait') as 'portrait' | 'landscape'}
                    onChange={(next) => patch({ orientation: next })}
                    size="sm"
                    options={[
                      { value: 'portrait', label: '竖' },
                      { value: 'landscape', label: '横' },
                    ]}
                  />
                )
              }
            />
            <SettingRow
              title="装订线"
              description={format === 'pptx' ? '幻灯片不计装订线' : '多留一条边给装订，翻页不压字'}
              control={
                <span className="text-[13px]" style={{ color: 'var(--m-ink-3)' }}>
                  {format === 'pptx' ? '—' : `${(draft.gutter ?? 0).toFixed(1).replace('.0', '')} cm`}
                </span>
              }
              onClick={format === 'pptx' ? undefined : () => setPicker('gutter')}
            />
            <SettingRow
              title="总览每行列数"
              description="总览页的小图墙一排放几张"
              control={
                <Segmented<'2' | '3'>
                  value={draft.overviewColumns === 2 ? '2' : '3'}
                  onChange={(next) => patch({ overviewColumns: next === '2' ? 2 : 3 })}
                  size="sm"
                  options={[
                    { value: '2', label: '2' },
                    { value: '3', label: '3' },
                  ]}
                />
              }
              last
            />
          </div>

          <div className="mt-5 overflow-hidden rounded-[var(--m-r-sm)]" style={{ border: '1px solid var(--m-line)', background: 'var(--m-surface)' }}>
            <SettingRow
              title="封面"
              description="多印一页封面，用项目封面图"
              control={<Toggle checked={draft.includeCover} onChange={(next) => patch({ includeCover: next })} label="封面" />}
            />
            <SettingRow
              title="总览页"
              description="开头把这一册的照片排成小图墙"
              control={<Toggle checked={draft.includeOverview} onChange={(next) => patch({ includeOverview: next })} label="总览页" />}
            />
            <SettingRow
              title="每张照片另起一页"
              description="关掉会连着排，页数少但没那么整齐"
              control={<Toggle checked={draft.pageBreakPerPhoto} onChange={(next) => patch({ pageBreakPerPhoto: next })} label="每张照片另起一页" />}
            />
            <SettingRow
              title="页码"
              description="页脚印序号，装订后好翻"
              control={<Toggle checked={draft.showIndex} onChange={(next) => patch({ showIndex: next })} label="页码" />}
            />
            <SettingRow
              title="页眉"
              description="页顶印项目名，翻的时候知道自己在哪一册"
              control={<Toggle checked={draft.showHeader} onChange={(next) => patch({ showHeader: next })} label="页眉" />}
            />
            <SettingRow
              title="图注在照片下面"
              description="关掉会印在照片上方，看排版风格选"
              control={
                <Toggle
                  checked={draft.captionUnderImage}
                  onChange={(next) => patch({ captionUnderImage: next })}
                  label="图注在照片下面"
                />
              }
            />
            <SettingRow
              title="正文字体"
              description="大段正文用的字"
              control={
                <span className="text-[13px]" style={{ color: 'var(--m-ink-3)' }}>
                  {bodyFontOption(draft.bodyFont).label}
                </span>
              }
              onClick={() => setPicker('bodyFont')}
            />
            <SettingRow
              title="标题字体"
              description="项目名、照片标题用的字"
              control={
                <span className="text-[13px]" style={{ color: 'var(--m-ink-3)' }}>
                  {headFontOption(draft.headFont).label}
                </span>
              }
              onClick={() => setPicker('headFont')}
            />
            <SettingRow
              title="封面留签字位"
              description="封面上留一条空白，可以手写签名或写赠言"
              control={<Toggle checked={draft.padSignature === true} onChange={(next) => patch({ padSignature: next })} label="封面留签字位" />}
            />
            <SettingRow
              title="评分明细"
              description="把构图、光线、色彩这些分数印出来"
              control={<Toggle checked={draft.includeScoreDetail} onChange={(next) => patch({ includeScoreDetail: next })} label="评分明细" />}
            />
            <SettingRow
              title="水印"
              description="带上焦段、光圈、快门、ISO 与调色风格"
              control={<Toggle checked={draft.watermark} onChange={(next) => patch({ watermark: next })} label="水印" />}
              last={!draft.watermark}
            />
            {draft.watermark ? (
              <div className="px-4 py-3">
                <TextField
                  value={draft.watermarkText ?? ''}
                  onChange={(next) => patch({ watermarkText: next })}
                  placeholder="机身型号，例如 Xiaomi 14 Ultra"
                  label="水印第一行"
                  maxLength={40}
                />
                <div className="mt-3">
                  <TextField
                    value={draft.watermarkAuthor ?? ''}
                    onChange={(next) => patch({ watermarkAuthor: next })}
                    placeholder="署名，可留空"
                    label="水印第二行"
                    maxLength={24}
                  />
                </div>
              </div>
            ) : null}
          </div>

          <div className="mt-5">
            <FieldLabel hint="留空就不印">卷首与后记</FieldLabel>
            <div
              className="rounded-[var(--m-r-sm)] px-4 py-3"
              style={{ background: 'var(--m-surface)', border: '1px solid var(--m-line)' }}
            >
              <TextField
                value={draft.prefaceTitle ?? ''}
                onChange={(next) => patch({ prefaceTitle: next })}
                placeholder="卷首标题，例如「写在前面」"
                label="卷首标题"
                maxLength={40}
              />
              <div className="mt-3">
                <TextField
                  value={draft.preface ?? ''}
                  onChange={(next) => patch({ preface: next })}
                  placeholder="这一册为什么拍、想给谁看。留空就跳过卷首。"
                  label="卷首"
                  multiline
                  rows={4}
                  maxLength={800}
                />
              </div>
              <div className="mt-3">
                <TextField
                  value={draft.afterword ?? ''}
                  onChange={(next) => patch({ afterword: next })}
                  placeholder="后记，可留空"
                  label="后记"
                  multiline
                  rows={3}
                  maxLength={800}
                />
              </div>
            </div>
          </div>

          <div className="mt-5">
            <FieldLabel hint={`${draft.photoRadius ?? 0} mm`}>照片圆角</FieldLabel>
            <Slider
              value={draft.photoRadius ?? 0}
              min={0}
              max={4}
              step={1}
              onChange={(next) => patch({ photoRadius: Math.round(next) as 0 | 2 | 4 })}
              format={(value) => (value === 0 ? '直角' : `${value} mm`)}
            />
            <Note>圆角会直接画进照片，三种格式都生效；印在纸上建议用直角。</Note>
          </div>

          <div className="mt-5">
            <FieldLabel hint="点一下加进去">文件名</FieldLabel>
            <TextField
              value={draft.fileNameTemplate ?? DEFAULT_FILE_NAME_TEMPLATE}
              onChange={(next) => patch({ fileNameTemplate: next })}
              placeholder={DEFAULT_FILE_NAME_TEMPLATE}
              maxLength={80}
            />
            <div className="mt-2 flex flex-wrap gap-2">
              {FILE_NAME_TOKENS.map((token) => {
                const used = (draft.fileNameTemplate ?? '').includes(token.id);
                return (
                  <button
                    key={token.id}
                    type="button"
                    className="m-press flex min-h-[44px] items-center rounded-full px-3 text-[12.5px] font-medium"
                    style={{
                      background: used ? 'var(--m-copper-soft)' : 'var(--m-surface-2)',
                      color: used ? 'var(--m-copper-ink)' : 'var(--m-ink-2)',
                      border: `1px solid ${used ? 'var(--m-copper)' : 'var(--m-line)'}`,
                    }}
                    onClick={() => toggleToken(token.id)}
                  >
                    {token.label}
                  </button>
                );
              })}
            </div>
            <p className="mt-2 break-all text-[12px] leading-relaxed" style={{ color: 'var(--m-ink-2)' }}>
              预览：{fileNamePreview}
            </p>
            {badTokens.length > 0 ? (
              <Note>这几个占位不认识，会被原样留下：{badTokens.join('、')}</Note>
            ) : null}
          </div>
        </div>
      ) : null}

      {step === 2 ? (
        <div className="pb-2">
          <div
            className="rounded-[var(--m-r-md)] px-4 py-4"
            style={{ background: 'var(--m-surface)', border: '1px solid var(--m-line-strong)' }}
          >
            <div className="flex items-baseline justify-between gap-3">
              <span className="m-title text-[17px]">{FORMAT_LABEL[format]}</span>
              <span className="m-num text-[13px]" style={{ color: 'var(--m-ink-3)' }}>
                {pagePlan.photos} 张 · 约 {pagePlan.pages} 页
              </span>
            </div>
            <p className="mt-1 break-all text-[12.5px] leading-relaxed" style={{ color: 'var(--m-ink-2)' }}>
              {fileNamePreview}
            </p>
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
              <span>{activePreset ? activePreset.name : '摄影集'}版式</span>
              <span>{editionPreset(edition.edition).name}</span>
              <span>{format === 'pptx' ? '16:9' : paperLabel(draft.paperSize)}</span>
              <span>{marginLabel(draft.margins)}</span>
              <span>{frameLabel(draft.frame)}</span>
              <span>约 {formatBytes(estimatedBytes)}</span>
            </div>
          </div>

          {busy || progress ? (
            <div className="mt-4">
              <div className="flex items-baseline justify-between gap-3">
                <span className="truncate text-[13.5px] font-medium" style={{ color: 'var(--m-ink)' }}>
                  {runStep && runStep.total > 1
                    ? `第 ${runStep.index}/${runStep.total} 个 · ${FORMAT_LABEL[runStep.format]}`
                    : progress?.message ?? '正在导出…'}
                </span>
                <span className="m-num shrink-0 text-[12px]" style={{ color: 'var(--m-ink-3)' }}>
                  已用 {formatDuration(elapsedMs)}
                </span>
              </div>
              <div className="mt-2">
                <Progress value={percent} />
              </div>
              {progress?.detail ? (
                <p className="mt-2 text-[12px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
                  {progress.detail}
                </p>
              ) : null}
              {progress && progress.total > 0 ? (
                <p className="mt-1 text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
                  {progress.current} / {progress.total}
                </p>
              ) : null}
            </div>
          ) : null}

          {rows.length > 0 ? (
            <div className="mt-5">
              <SectionTitle
                title="导出结果"
                hint={
                  rows.every((row) => row.ok)
                    ? `${rows.length} 个格式 · 共 ${totalPages} 页 · ${formatBytes(totalBytes)}`
                    : '有没成功的，看下面的原因'
                }
              />
              <div className="space-y-2">
                {rows.map((row) => (
                  <div
                    key={row.format}
                    className="rounded-[var(--m-r-sm)] px-4 py-3"
                    style={{
                      background: 'var(--m-surface)',
                      border: `1px solid ${row.ok ? 'var(--m-line)' : 'var(--m-bad)'}`,
                    }}
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-[14px] font-semibold" style={{ color: 'var(--m-ink)' }}>
                        {FORMAT_LABEL[row.format]}
                      </span>
                      <span
                        className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                        style={{
                          background: row.ok ? 'var(--m-good-a14)' : 'var(--m-bad-a12)',
                          color: row.ok ? 'var(--m-good)' : 'var(--m-bad)',
                        }}
                      >
                        {row.ok ? '已完成' : row.canceled ? '已取消' : '没成功'}
                      </span>
                      <span className="m-num ml-auto text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
                        {formatDuration(row.durationMs)}
                      </span>
                    </div>
                    <p className="mt-1 break-all text-[12.5px] leading-relaxed" style={{ color: 'var(--m-ink-2)' }}>
                      {row.fileName}
                    </p>
                    {row.ok ? (
                      <p className="mt-0.5 text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
                        {row.pages ? `${row.pages} 页` : '已生成'}
                        {row.bytes ? ` · ${formatBytes(row.bytes)}` : ''}
                        {row.filePath ? ` · 存在${row.filePath}` : ''}
                      </p>
                    ) : (
                      <p className="mt-0.5 text-[12px] leading-relaxed" style={{ color: 'var(--m-bad)' }}>
                        {row.error ?? '导出失败'}
                      </p>
                    )}
                    <div className="mt-2 flex flex-wrap gap-2">
                      {row.ok ? (
                        <Button size="sm" variant="secondary" icon={<Icon.share size={15} />} onClick={() => shareRow(row)}>
                          分享
                        </Button>
                      ) : row.canceled ? null : (
                        <Button size="sm" variant="secondary" icon={<Icon.refresh size={15} />} onClick={() => retryRow(row)}>
                          重试这一项
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {auditBusy || audit || auditError || auditReport ? (
            <div className="mt-5">
              <SectionTitle title="导出体检" hint="看版面有没有压边、重叠、被裁" />
              {auditBusy ? (
                <div className="flex items-center gap-2 px-1 py-3">
                  <Spinner size={16} />
                  <span className="text-[12.5px]" style={{ color: 'var(--m-ink-3)' }}>
                    正在看这一版的量测结果…
                  </span>
                </div>
              ) : null}

              {audit ? (
                <div
                  className="rounded-[var(--m-r-sm)] px-4 py-3"
                  style={{ background: 'var(--m-surface)', border: '1px solid var(--m-line)' }}
                >
                  <div className="flex items-center gap-2">
                    <span
                      className="rounded-full px-2 py-0.5 text-[11.5px] font-semibold"
                      style={{
                        background: 'var(--m-ink-a08)',
                        color: verdictColor(audit.verdict),
                      }}
                    >
                      {VERDICT_LABEL[audit.verdict]}
                    </span>
                    <span className="text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
                      {audit.meta.model}
                    </span>
                  </div>
                  <p className="mt-2 text-[12.5px] leading-relaxed" style={{ color: 'var(--m-ink-2)' }}>
                    {audit.summary}
                  </p>
                  {audit.issues.length > 0 ? (
                    <ul className="mt-2 space-y-1">
                      {audit.issues.slice(0, 6).map((issue, index) => (
                        <li key={`${issue.message}-${index}`} className="flex gap-1.5 text-[12px] leading-relaxed">
                          <span style={{ color: issue.level === 'bad' ? 'var(--m-bad)' : 'var(--m-warn)' }}>
                            {issue.level === 'bad' ? '!' : '·'}
                          </span>
                          <span style={{ color: 'var(--m-ink-2)' }}>
                            {issue.page ? `第 ${issue.page} 页：` : ''}
                            {issue.message}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {audit.fixes.length > 0 ? (
                    <ul className="mt-2 space-y-1">
                      {audit.fixes.slice(0, 4).map((fix, index) => (
                        <li key={index} className="flex gap-1.5 text-[12px] leading-relaxed" style={{ color: 'var(--m-ink-2)' }}>
                          <span style={{ color: 'var(--m-copper)' }}>→</span>
                          <span>{fix}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}

              {auditError ? (
                <p className="mt-2 text-[12px] leading-relaxed" style={{ color: 'var(--m-warn)' }}>
                  {auditError}
                </p>
              ) : null}

              {!audit && auditReport ? (
                <div
                  className="mt-2 rounded-[var(--m-r-sm)] px-4 py-3"
                  style={{ background: 'var(--m-surface)', border: '1px solid var(--m-line)' }}
                >
                  <div className="flex items-center gap-2">
                    <span className="text-[12px] font-medium" style={{ color: 'var(--m-ink-2)' }}>
                      本地量测
                    </span>
                    <span className="text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
                      {auditReport.pageCount} 页 · {localIssues.length > 0 ? `${localIssues.length} 处要看` : '没发现压边、重叠、被裁'}
                    </span>
                  </div>
                  {localIssues.length > 0 ? (
                    <ul className="mt-1.5 space-y-1">
                      {localIssues.map((issue, index) => (
                        <li key={`${issue.message}-${index}`} className="text-[12px] leading-relaxed" style={{ color: 'var(--m-ink-2)' }}>
                          {issue.page ? `第 ${issue.page} 页：` : ''}
                          {issue.message}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {auditBusy ? (
                    <p className="mt-1.5 text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
                      正在让模型再看一遍…
                    </p>
                  ) : null}
                </div>
              ) : null}

              {!auditEnabled ? (
                <Note>设置里关掉了「导出体检」，这次只做了版面量测，没有让模型再看一遍。</Note>
              ) : null}
            </div>
          ) : null}

          {rows.length > 0 && !auditReport && !auditBusy && !audit ? (
            <div className="mt-4">
              <Note>
                这次没有量测数据可看：手机上的 PDF 是一页页光栅化后直接写进文件，core
                没有回传逐页量测；Word / PPT 导出会带量测，那时这里才会出现体检结果。文件本身已经存好了。
              </Note>
            </div>
          ) : null}

          {rows.length > 0 && rows.some((row) => !row.ok && !row.canceled) ? (
            <Note>没成功的格式没有写出文件；剩下的可以在这里直接分享，改完点「重试这一项」。</Note>
          ) : null}
        </div>
      ) : null}

      <SelectSheet<EditionId>
        open={picker === 'edition'}
        title="画册风格"
        value={edition.edition}
        options={EDITION_PRESETS.map((item) => ({
          value: item.id,
          label: item.name,
          hint: item.hint,
        }))}
        onSelect={(next) => {
          pickEditionPreset(next);
          setPicker(null);
        }}
        onClose={() => setPicker(null)}
      />

      <SelectSheet<'a4' | 'a5'>
        open={picker === 'paper'}
        title="纸张"
        value={(draft.paperSize ?? 'a4') as 'a4' | 'a5'}
        options={[
          { value: 'a4', label: 'A4', hint: '最常用，打印店都有' },
          { value: 'a5', label: 'A5', hint: '一半大，拿在手上像小册子' },
        ]}
        onSelect={(next) => {
          patch({ paperSize: next });
          setPicker(null);
        }}
        onClose={() => setPicker(null)}
      />

      <SelectSheet<'narrow' | 'normal' | 'wide'>
        open={picker === 'margin'}
        title="页边距"
        value={(draft.margins ?? 'normal') as 'narrow' | 'normal' | 'wide'}
        options={[
          { value: 'narrow', label: '窄', hint: '1.6 cm，内容最多' },
          { value: 'normal', label: '常规', hint: '2.2 cm，好翻也好印' },
          { value: 'wide', label: '宽', hint: '3 cm，最像画廊画册' },
        ]}
        onSelect={(next) => {
          pickMargins(next);
          setPicker(null);
        }}
        onClose={() => setPicker(null)}
      />

      <SelectSheet<FrameStyle>
        open={picker === 'frame'}
        title="相框"
        value={(draft.frame ?? 'none') as FrameStyle}
        options={FRAME_PRESETS.map((item) => ({ value: item.id, label: item.label, hint: item.note }))}
        onSelect={(next) => {
          patch({ frame: next });
          setPicker(null);
        }}
        onClose={() => setPicker(null)}
      />

      <SelectSheet<string>
        open={picker === 'bodyFont'}
        title="正文字体"
        value={bodyFontOption(draft.bodyFont).id}
        options={BODY_FONT_OPTIONS.map((item) => ({ value: item.id, label: item.label, hint: item.hint }))}
        onSelect={(next) => {
          patch({ bodyFont: next as ExportSettings['bodyFont'] });
          setPicker(null);
        }}
        onClose={() => setPicker(null)}
      />

      <SelectSheet<string>
        open={picker === 'headFont'}
        title="标题字体"
        value={headFontOption(draft.headFont).id}
        options={BODY_FONT_OPTIONS.map((item) => ({ value: item.id, label: item.label, hint: item.hint }))}
        onSelect={(next) => {
          patch({ headFont: next as ExportSettings['headFont'] });
          setPicker(null);
        }}
        onClose={() => setPicker(null)}
      />

      <SelectSheet<'0' | '0.5' | '1'>
        open={picker === 'gutter'}
        title="装订线"
        value={String(draft.gutter ?? 0) as '0' | '0.5' | '1'}
        options={[
          { value: '0', label: '不留', hint: '单页打印或屏幕上看，边距已经够' },
          { value: '0.5', label: '0.5 cm', hint: '薄册子、骑马钉够用' },
          { value: '1', label: '1 cm', hint: '页数多、胶装要留这么多' },
        ]}
        onSelect={(next) => {
          patch({ gutter: Number(next) as 0 | 0.5 | 1 });
          setPicker(null);
        }}
        onClose={() => setPicker(null)}
      />

      <SelectSheet<'0' | '4' | '6' | '8' | '12'>
        open={picker === 'pptStop'}
        title="每页停留"
        value={String(draft.pptAutoAdvanceSec ?? 0) as '0' | '4' | '6' | '8' | '12'}
        options={[
          { value: '0', label: '手动翻页', hint: '放映时点一下翻一页' },
          { value: '4', label: '4 秒', hint: '节奏偏快，图多的册子用' },
          { value: '6', label: '6 秒', hint: '一般讲解够看完一行字' },
          { value: '8', label: '8 秒', hint: '慢一点，适合当背景播放' },
          { value: '12', label: '12 秒', hint: '很慢，适合展厅循环' },
        ]}
        onSelect={(next) => {
          patch({ pptAutoAdvanceSec: Number(next) });
          setPicker(null);
        }}
        onClose={() => setPicker(null)}
      />

      <ConfirmDialog
        open={confirmCancel}
        title="停下这一次导出？"
        description="已经生成的部分不会保存。取消会在下一次进度回调时生效，正在渲染的那一页会先做完。"
        confirmLabel="停下"
        cancelLabel="继续导"
        danger
        onConfirm={() => {
          canceledRef.current = true;
          setConfirmCancel(false);
          toast('正在停下', '当前这一页做完就会停');
        }}
        onCancel={() => setConfirmCancel(false)}
      />
    </Sheet>
  );
}
