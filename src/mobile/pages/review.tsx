// 评审室：同一张照片，三位评委各说各的。
//
// 电脑版这一页是「选项目 → 批量评审 → 表格看分歧」的桌面工作流，一屏能塞下四栏统计。
// 手机上没有横向空间摆表格，所以拆成两层：
//   列表 = 每张照片一行，左边缩略图、中间标题、右边三位评委的分数；
//   详情 = 抽屉里放三位评委的评语，谁的分数打头一眼能看到。
// 评审结果只写 localStorage（ps:review），不碰 photos.analysis —— 这是刻意的：
// 评审室是「另一种口径」，写进正式评分会把项目里他自己打的分数冲掉。
// 手机上批量评审默认串行、只评本项目范围内还没评过的，进度条实时走，随时能停。

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { JUDGE_PERSONAS } from '@/core/config/scorePrompt';
import { judgePhotoLocally } from '@/core/lib/ai/client';
import { AssetRepository, PhotoRepository, ProjectRepository } from '@/core/lib/db';
import { buildReviewCsv, buildReviewMarkdown, buildReviewRows, reviewFileStem } from '@/core/lib/review/export';
import {
  averageScore,
  clearBoard,
  readBoard,
  spreadOf,
  writeBoard,
  type JudgeVerdict,
  type PhotoReview,
  type ReviewBoard,
} from '@/core/lib/review/store';
import type { Photo, ProjectSummary } from '@/core/types/domain';
import { MobileHeader, PageBottom } from '@/mobile/shell/app-frame';
import { StatCell } from '@/mobile/components/common';
import { Button, ConfirmDialog, EmptyState, Progress, SelectSheet, Sheet, Spinner, useToast } from '@/mobile/ui';
import { Icon } from '@/mobile/ui/icons';
import { saveExportFile } from '@/mobile/platform/files';
import { registerBackHandler } from '@/mobile/platform/native';
import { useAssetUrl } from '@/mobile/support/asset-url';
import { readAdvice } from '@/mobile/support/advice';

interface Candidate {
  photo: Photo;
  title: string;
}

export function ReviewPage() {
  const toast = useToast();

  const [loading, setLoading] = useState(true);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [projectId, setProjectId] = useState<string>('');
  const [projectSheet, setProjectSheet] = useState(false);

  const [photos, setPhotos] = useState<Candidate[]>([]);
  const [board, setBoard] = useState<ReviewBoard | null>(null);

  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(0);
  const [failed, setFailed] = useState(0);
  const [total, setTotal] = useState(0);
  const [currentLabel, setCurrentLabel] = useState('');

  const [detailId, setDetailId] = useState<string | null>(null);
  const [clearOpen, setClearOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  /* ---------------------------------------------------------------- 载入 */

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const list = await ProjectRepository.list();
        if (cancelled) return;
        setProjects(list);
        setProjectId((prev) => {
          if (prev && list.some((item) => item.id === prev)) return prev;
          return list[0]?.id ?? '';
        });
        if (list.length === 0) setLoading(false);
      } catch (error) {
        if (!cancelled) {
          toast('读取项目失败', (error as Error).message, 'bad');
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [toast]);

  // 项目变了就重新取照片与已有结论
  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const rows = await PhotoRepository.listByProject(projectId);
        if (cancelled) return;
        const candidates: Candidate[] = rows
          .filter((photo) => !photo.deletedAt && photo.status === 'success' && photo.analysis)
          .map((photo) => ({ photo, title: photo.analysis?.title?.trim() || photo.fileName }));
        setPhotos(candidates);
        setBoard(readBoard(projectId));
      } catch (error) {
        if (!cancelled) toast('读取照片失败', (error as Error).message, 'bad');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId, toast]);

  /* ---------------------------------------------------------------- 派生 */

  const project = projects.find((item) => item.id === projectId);

  const reviewById = useMemo(() => {
    const map = new Map<string, PhotoReview>();
    for (const review of board?.reviews ?? []) map.set(review.photoId, review);
    return map;
  }, [board]);

  const stats = useMemo(() => {
    const reviews = board?.reviews ?? [];
    const averages = reviews
      .map((review) => averageScore(review))
      .filter((value): value is number => value !== null);
    const spreads = reviews
      .map((review) => spreadOf(review))
      .filter((value): value is number => value !== null);
    return {
      reviewed: reviews.length,
      average: averages.length > 0 ? averages.reduce((a, b) => a + b, 0) / averages.length : null,
      spread: spreads.length > 0 ? Math.max(...spreads) : null,
      pending: photos.filter((candidate) => !reviewById.has(candidate.photo.id)).length,
    };
  }, [board, photos, reviewById]);

  /* ---------------------------------------------------------------- 评审 */

  const loadBlob = useCallback(async (photo: Photo): Promise<{ blob: Blob; mime: string } | null> => {
    const asset =
      (await AssetRepository.get(photo.id, 'ai')) ??
      (await AssetRepository.get(photo.id, 'preview')) ??
      (await AssetRepository.get(photo.id, 'original'));
    if (!asset) return null;
    return { blob: asset.blob, mime: asset.mime || photo.mimeType || 'image/jpeg' };
  }, []);

  /** 一张照片三位评委各评一次，写回 board（同一张重评就整条替换） */
  const judgeOne = useCallback(
    async (candidate: Candidate, signal: AbortSignal, latest: ReviewBoard | null): Promise<boolean> => {
      const loaded = await loadBlob(candidate.photo);
      if (!loaded) {
        toast('找不到可用的图片', candidate.photo.fileName, 'bad');
        return false;
      }

      const verdicts: JudgeVerdict[] = [];
      for (const persona of JUDGE_PERSONAS) {
        if (signal.aborted) break;
        const result = await judgePhotoLocally(
          candidate.photo.id,
          loaded.blob,
          loaded.mime,
          persona.id,
          signal,
        );
        if (result.ok) {
          verdicts.push({ judge: persona.id, score: result.score.overall, advice: readAdvice(result.scoreAdvice) });
        } else {
          verdicts.push({ judge: persona.id, score: null, advice: [], error: result.error.message });
        }
      }
      if (verdicts.length === 0) return false;

      const success = verdicts.filter((verdict) => verdict.score !== null).length;
      if (success === 0) {
        const first = verdicts[0]?.error ?? '三位评委都没能给出分数';
        toast('评审失败', `${candidate.photo.fileName}：${first}`, 'bad');
        return false;
      }

      const review: PhotoReview = { photoId: candidate.photo.id, verdicts, at: Date.now() };
      const base = latest ?? { projectId, reviews: [], updatedAt: Date.now() };
      const next: ReviewBoard = {
        projectId,
        reviews: [...base.reviews.filter((item) => item.photoId !== candidate.photo.id), review],
        updatedAt: Date.now(),
      };
      writeBoard(next);
      // 每评完一张就把 board 交给 React，进度与分数边跑边出现
      setBoard(next);
      return true;
    },
    [loadBlob, projectId, toast],
  );

  const run = useCallback(
    async (targets: Candidate[]) => {
      if (targets.length === 0 || running) return;
      const controller = new AbortController();
      abortRef.current = controller;
      setRunning(true);
      setDone(0);
      setFailed(0);
      setTotal(targets.length);
      setCurrentLabel('');

      let ok = 0;
      let bad = 0;
      let latest = board;

      for (const candidate of targets) {
        if (controller.signal.aborted) break;
        setCurrentLabel(candidate.title);
        const success = await judgeOne(candidate, controller.signal, latest);
        latest = readBoard(projectId);
        if (success) {
          ok += 1;
          setDone(ok);
        } else {
          bad += 1;
          setFailed(bad);
        }
      }

      setRunning(false);
      abortRef.current = null;
      setCurrentLabel('');
      setBoard(latest);

      if (controller.signal.aborted) {
        toast('已停止', `评完 ${ok} 张，剩下的保持原样`, 'info');
      } else if (bad === 0) {
        toast('评审完成', `共 ${ok} 张`, 'good');
      } else {
        toast('评审结束', `成功 ${ok} 张，失败 ${bad} 张`, 'bad');
      }
    },
    [running, board, judgeOne, projectId, toast],
  );

  const stop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const onClear = useCallback(() => {
    clearBoard(projectId);
    setBoard(null);
    setClearOpen(false);
    toast('已清空本次评审', '照片与文案都没有改动', 'good');
  }, [projectId, toast]);

  /* ---------------------------------------------------------------- 导出 */

  const exportAs = useCallback(
    async (kind: 'md' | 'csv') => {
      if (!board || board.reviews.length === 0) {
        toast('还没有评审结果', '先评审几张再来导出', 'bad');
        return;
      }
      setExporting(true);
      try {
        const rows = buildReviewRows(
          board,
          photos.map((candidate, index) => ({
            id: candidate.photo.id,
            fileName: candidate.photo.fileName,
            title: candidate.title,
            number: index + 1,
          })),
        );
        const name = project?.name ?? '照片故事';
        const stem = reviewFileStem(name);
        // CSV 带 BOM，Excel 打开中文才不是乱码；Markdown 是人看的，不加
        const blob =
          kind === 'csv'
            ? new Blob(['\ufeff', buildReviewCsv(rows)], { type: 'text/csv;charset=utf-8' })
            : new Blob([buildReviewMarkdown(rows, name)], { type: 'text/markdown;charset=utf-8' });
        const saved = await saveExportFile(blob, `${stem}.${kind}`);
        if (saved.error) {
          toast('导出失败', saved.error, 'bad');
        } else if (saved.shared) {
          toast('已生成评审文件', saved.fileName, 'good');
        } else {
          toast('已保存', saved.fileName, 'good');
        }
      } catch (error) {
        toast('导出失败', (error as Error).message, 'bad');
      } finally {
        setExporting(false);
      }
    },
    [board, photos, project, toast],
  );

  // 安卓返回键：先关卡片 / 关项目选择
  useEffect(() => {
    if (!projectSheet) return;
    return registerBackHandler(() => {
      setProjectSheet(false);
      return true;
    });
  }, [projectSheet]);

  /* ---------------------------------------------------------------- 渲染 */

  const pending = useMemo(
    () => photos.filter((candidate) => !reviewById.has(candidate.photo.id)),
    [photos, reviewById],
  );
  const detail = detailId ? photos.find((candidate) => candidate.photo.id === detailId) : undefined;
  const detailReview = detailId ? reviewById.get(detailId) : undefined;
  const progress = total > 0 ? (done + failed) / total : 0;

  return (
    <>
      <MobileHeader
        large
        back
        title="评审"
        subtitle={
          projects.length === 0
            ? '还没有项目'
            : project
              ? `${project.name} · 已评 ${stats.reviewed} 张`
              : '选择项目后开始'
        }
        actions={
          <button
            type="button"
            onClick={() => setProjectSheet(true)}
            disabled={projects.length === 0}
            className="m-press flex items-center gap-1 px-3 text-[13px] disabled:opacity-40"
            style={{
              height: 36,
              borderRadius: 'var(--m-r-full)',
              background: 'var(--m-surface)',
              border: '1px solid var(--m-line-strong)',
              color: 'var(--m-ink-2)',
              maxWidth: 168,
            }}
          >
            <span className="truncate">{project?.name ?? '选择项目'}</span>
            <Icon.chevronDown size={14} color="var(--m-ink-3)" />
          </button>
        }
      />

      <main className="m-page-in">
        {projects.length === 0 && !loading ? (
          <EmptyState
            icon={<Icon.book size={36} />}
            title="还没有项目"
            description="评审按项目进行。先去项目里导一批照片并生成文案。"
          />
        ) : loading ? (
          <div className="flex justify-center py-16">
            <Spinner size={22} />
          </div>
        ) : (
          <>
            {/* 顶部三格：评审室真正关心的就是「平均」和「分歧」 */}
            <div
              className="mx-4 mt-1 flex items-stretch rounded-[var(--m-r-md)] py-3"
              style={{ background: 'var(--m-surface)', border: '1px solid var(--m-line)' }}
            >
              <StatCell
                label="平均分"
                value={stats.average === null ? '—' : stats.average.toFixed(1)}
                tone="copper"
              />
              <span aria-hidden style={{ width: 1, background: 'var(--m-line)', margin: '2px 0' }} />
              <StatCell
                label="最大分歧"
                value={stats.spread === null ? '—' : stats.spread.toFixed(1)}
                tone={stats.spread !== null && stats.spread >= 8 ? 'bad' : 'ink'}
                hint="三位评委最高分与最低分之差"
              />
              <span aria-hidden style={{ width: 1, background: 'var(--m-line)', margin: '2px 0' }} />
              <StatCell label="待评审" value={pending.length} />
            </div>

            {photos.length === 0 ? (
              <EmptyState
                icon={<Icon.sparkles size={36} />}
                title="这个项目还没有可评审的照片"
                description="评审用的是已经生成文案的照片。先识别完，再回到这里。"
              />
            ) : (
              <ul
                className="mx-3 mt-3 overflow-hidden"
                style={{
                  background: 'var(--m-surface)',
                  border: '1px solid var(--m-line)',
                  borderRadius: 'var(--m-r-md)',
                }}
              >
                {photos.map((candidate, index) => (
                  <ReviewRow
                    key={candidate.photo.id}
                    candidate={candidate}
                    review={reviewById.get(candidate.photo.id)}
                    last={index === photos.length - 1}
                    onOpen={() => setDetailId(candidate.photo.id)}
                  />
                ))}
              </ul>
            )}

            {stats.reviewed > 0 && (
              <div className="mt-3 flex gap-2 px-4">
                <Button
                  size="sm"
                  block
                  loading={exporting}
                  icon={<Icon.download size={15} />}
                  onClick={() => void exportAs('csv')}
                >
                  导出 CSV
                </Button>
                <Button
                  size="sm"
                  block
                  loading={exporting}
                  icon={<Icon.share size={15} />}
                  onClick={() => void exportAs('md')}
                >
                  导出 Markdown
                </Button>
              </div>
            )}

            <PageBottom extra={stats.reviewed > 0 ? 128 : 86} />
          </>
        )}
      </main>

      {/* 底部：主操作 + 清空 */}
      {photos.length > 0 && (
        <div
          className="m-glass fixed inset-x-0 z-40 px-4 pb-2 pt-2"
          style={{
            bottom: 'calc(var(--m-tabbar-h) + var(--m-safe-bottom))',
            background: 'var(--m-bg-a92)',
            borderTop: '1px solid var(--m-line)',
          }}
        >
          {running && (
            <div className="mb-2">
              <Progress value={progress} />
              <div
                className="mt-1 flex items-center justify-between text-[11.5px]"
                style={{ color: 'var(--m-ink-3)' }}
              >
                <span className="truncate pr-2">{currentLabel ? `正在评 ${currentLabel}` : '准备中…'}</span>
                <span className="m-num shrink-0">
                  {done + failed}/{total}
                  {failed > 0 ? ` · 失败 ${failed}` : ''}
                </span>
              </div>
            </div>
          )}
          <div className="flex gap-2">
            {running ? (
              <Button block size="lg" icon={<Icon.stop size={17} />} onClick={stop}>
                停止
              </Button>
            ) : (
              <Button
                block
                size="lg"
                variant="primary"
                disabled={pending.length === 0}
                icon={<Icon.sparkles size={17} />}
                onClick={() => void run(pending)}
              >
                {pending.length === 0 ? '都评过了' : `评审剩下的 ${pending.length} 张`}
              </Button>
            )}
            <Button
              size="lg"
              disabled={running || !board || board.reviews.length === 0}
              icon={<Icon.trash size={17} />}
              label="清空本次评审"
              onClick={() => setClearOpen(true)}
            />
          </div>
          {!running && stats.reviewed > 0 && (
            <p className="mt-1.5 text-center text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
              已有结论的照片跳过；想重评就在详情里单张重评。
            </p>
          )}
        </div>
      )}

      {/* 项目选择 */}
      <SelectSheet
        open={projectSheet}
        title="选择项目"
        value={projectId}
        options={projects.map((item) => ({
          value: item.id,
          label: item.name,
          hint: `${item.photoCount} 张`,
        }))}
        onSelect={(next) => {
          setProjectId(next);
          setProjectSheet(false);
          setDetailId(null);
        }}
        onClose={() => setProjectSheet(false)}
      />

      {/* 单张详情 */}
      <Sheet
        open={Boolean(detail)}
        onClose={() => setDetailId(null)}
        title={detail?.title ?? '评审详情'}
        subtitle={detail ? summaryLine(detailReview) : undefined}
      >
        {detail && (
          <Verdicts
            review={detailReview}
            onJudge={() => void run([detail])}
            running={running}
          />
        )}
      </Sheet>

      <ConfirmDialog
        open={clearOpen}
        title="清空本次评审？"
        description="只删掉这个项目的评审结论，照片、文案、正式评分都不受影响。清空后可以重新评一遍。"
        confirmLabel="清空"
        danger
        onConfirm={onClear}
        onCancel={() => setClearOpen(false)}
      />
    </>
  );
}

/* ------------------------------------------------------------------ 小件 */

/** 一行摘要：「平均 82.3 · 分歧 6.0」；没有结论时给一句白 */
function summaryLine(review: PhotoReview | undefined): string {
  if (!review) return '还没评审';
  const average = averageScore(review);
  const spread = spreadOf(review);
  if (average === null) return '三位评委都没给出分数';
  const parts = [`平均 ${average.toFixed(1)}`];
  if (spread !== null) parts.push(`分歧 ${spread.toFixed(1)}`);
  return parts.join(' · ');
}

function ReviewRow({
  candidate,
  review,
  last,
  onOpen,
}: {
  candidate: Candidate;
  review: PhotoReview | undefined;
  last: boolean;
  onOpen: () => void;
}) {
  const url = useAssetUrl(candidate.photo.id, 'preview');
  const average = review ? averageScore(review) : null;
  const spread = review ? spreadOf(review) : null;
  const hot = spread !== null && spread >= 8;

  return (
    <li style={{ borderBottom: last ? undefined : '1px solid var(--m-line)' }}>
      <button
        type="button"
        onClick={onOpen}
        className="m-press flex w-full items-center gap-3 px-3 py-2.5 text-left"
        style={{ minHeight: 64 }}
      >
        <span
          className="shrink-0 overflow-hidden"
          style={{ width: 48, height: 48, borderRadius: 'var(--m-r-xs)', background: 'var(--m-surface-2)' }}
        >
          {url ? (
            <img src={url} alt="" className="m-photo" loading="lazy" />
          ) : (
            <span className="flex h-full w-full items-center justify-center">
              <Icon.image size={16} color="var(--m-ink-3)" />
            </span>
          )}
        </span>

        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px]" style={{ color: 'var(--m-ink)' }}>
            {candidate.title}
          </span>
          <span className="mt-1 flex items-center gap-1.5 text-[11.5px]">
            {review ? (
              <>
                <span className="m-num" style={{ color: 'var(--m-copper-ink)' }}>
                  {average === null ? '—' : average.toFixed(1)}
                </span>
                {spread !== null && (
                  <span
                    className="m-num px-1.5 py-0.5"
                    style={{
                      borderRadius: 999,
                      background: hot ? 'var(--m-copper-soft)' : 'var(--m-surface-2)',
                      color: hot ? 'var(--m-copper-ink)' : 'var(--m-ink-3)',
                    }}
                  >
                    分歧 {spread.toFixed(1)}
                  </span>
                )}
                {hot && <span style={{ color: 'var(--m-warn)' }}>值得再看</span>}
              </>
            ) : (
              <span style={{ color: 'var(--m-ink-3)' }}>未评</span>
            )}
          </span>
        </span>

        {/* 三位评委的分数横排，比文字更快看懂「谁给了低分」 */}
        <span className="flex shrink-0 items-center gap-1">
          {JUDGE_PERSONAS.map((persona) => {
            const verdict = review?.verdicts.find((item) => item.judge === persona.id);
            const score = verdict?.score ?? null;
            return (
              <span
                key={persona.id}
                className="m-num flex items-center justify-center"
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 'var(--m-r-xs)',
                  background: 'var(--m-surface-2)',
                  fontSize: 11.5,
                  color:
                    score === null
                      ? 'var(--m-ink-3)'
                      : score < 70
                        ? 'var(--m-bad)'
                        : score >= 85
                          ? 'var(--m-good)'
                          : 'var(--m-ink-2)',
                }}
                title={`${persona.name}${score === null ? '：没给分' : `：${score.toFixed(1)}`}`}
              >
                {score === null ? '—' : Math.round(score)}
              </span>
            );
          })}
        </span>

        <Icon.chevronRight size={16} color="var(--m-line-strong)" />
      </button>
    </li>
  );
}

function Verdicts({
  review,
  onJudge,
  running,
}: {
  review: PhotoReview | undefined;
  onJudge: () => void;
  running: boolean;
}) {
  if (!review) {
    return (
      <div className="pb-4 pt-1">
        <p className="text-[13.5px] leading-relaxed" style={{ color: 'var(--m-ink-2)' }}>
          这张还没进评审室。三位评委会各看一次，分别给出分数和评语。
        </p>
        <ul className="mt-4 space-y-2">
          {JUDGE_PERSONAS.map((persona) => (
            <li
              key={persona.id}
              className="px-3 py-2.5"
              style={{ background: 'var(--m-surface-2)', borderRadius: 'var(--m-r-sm)' }}
            >
              <div className="text-[13px] font-medium" style={{ color: 'var(--m-ink)' }}>
                {persona.name}
              </div>
              <div className="mt-0.5 text-[12px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
                {persona.angle}
              </div>
            </li>
          ))}
        </ul>
        <div className="mt-5">
          <Button block size="lg" variant="primary" disabled={running} onClick={onJudge}>
            评审这一张
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="pb-4 pt-1">
      <div className="space-y-3">
        {JUDGE_PERSONAS.map((persona) => {
          const verdict = review.verdicts.find((item) => item.judge === persona.id);
          const score = verdict?.score ?? null;
          return (
            <div
              key={persona.id}
              className="p-3"
              style={{ background: 'var(--m-surface-2)', borderRadius: 'var(--m-r-sm)' }}
            >
              <div className="flex items-baseline justify-between">
                <div className="min-w-0">
                  <span className="text-[13px] font-medium" style={{ color: 'var(--m-ink)' }}>
                    {persona.name}
                  </span>
                  <span className="ml-1.5 text-[11px]" style={{ color: 'var(--m-ink-3)' }}>
                    {persona.role}
                  </span>
                </div>
                <span
                  className="m-num shrink-0 text-[17px] font-semibold"
                  style={{ color: score === null ? 'var(--m-ink-3)' : 'var(--m-copper-ink)' }}
                >
                  {score === null ? '—' : score.toFixed(1)}
                </span>
              </div>

              {verdict?.error && (
                <p className="mt-1.5 text-[12px]" style={{ color: 'var(--m-bad)' }}>
                  {verdict.error}
                </p>
              )}

              {verdict && verdict.advice.length > 0 ? (
                <ul className="mt-1.5 space-y-1">
                  {verdict.advice.map((line) => (
                    <li
                      key={line}
                      className="text-[12.5px] leading-relaxed"
                      style={{ color: 'var(--m-ink-2)' }}
                    >
                      · {line}
                    </li>
                  ))}
                </ul>
              ) : (
                !verdict?.error && (
                  <p className="mt-1.5 text-[12px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
                    {persona.angle}
                  </p>
                )
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-5">
        <Button block size="lg" disabled={running} onClick={onJudge}>
          重新评这一张
        </Button>
      </div>
    </div>
  );
}
