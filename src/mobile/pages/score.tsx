// 评分：手机版只做一件事 —— 把没分的照片补上分。
//
// 电脑版的评分页是一整面仪表盘：分布直方图、项目筛选、六维进度条、重评全部。
// 手机上手边通常只有三五张刚拍完的片子，用户要的是「点一下，等它评完，看到分数」，
// 所以这里砍掉了统计图表，只留三格数字 + 一列可勾选的照片 + 一个主按钮。
//
// 并发固定为 2：手机上同时跑三四个图片请求既抢带宽又容易把 WebView 的内存顶爆，
// 而串行又太慢 —— 2 是实测里「不卡、也不等太久」的折中。
// 批量过程中每一张都会立刻回写数据库，中途点「停止」或切页面，已评的不会丢。

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { PHOTO_ERROR_LABELS } from '@/core/config/app';
import { AssetRepository, PhotoRepository } from '@/core/lib/db';
import { scorePhoto } from '@/core/lib/score/dispatch';
import { readScore } from '@/core/lib/export/score-read';
import type { Photo, ScoreBreakdown } from '@/core/types/domain';
import { MobileHeader, PageBottom } from '@/mobile/shell/app-frame';
import { useMobileBack } from '@/mobile/shell/use-mobile-back';
import { StatCell } from '@/mobile/components/common';
import { Button, EmptyState, Progress, Sheet, Spinner, useToast } from '@/mobile/ui';
import { Icon } from '@/mobile/ui/icons';
import { readAdvice } from '@/mobile/support/advice';
import { useAssetUrl } from '@/mobile/support/asset-url';

const CONCURRENCY = 2;
const PAGE_SIZE = 60;

interface Row {
  photo: Photo;
  /** 当前分数，没有就是 null */
  score: number | null;
}

const DIM_LABELS: Array<[keyof ScoreBreakdown, string]> = [
  ['composition', '构图'],
  ['lighting', '光线'],
  ['color', '调色'],
  ['subject', '主体'],
  ['timing', '时机'],
  ['technique', '技术'],
];


export function ScorePage() {
  const toast = useToast();

  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<Row[]>([]);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());

  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(0);
  const [failed, setFailed] = useState(0);
  const [total, setTotal] = useState(0);
  const [currentLabel, setCurrentLabel] = useState('');

  const [detailId, setDetailId] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE_SIZE);

  // 详情弹层开着的时候，返回键先关弹层，不要直接退到项目列表
  useMobileBack(() => {
    if (detailId) {
      setDetailId(null);
      return true;
    }
    return false;
  }, Boolean(detailId));

  const abortRef = useRef<AbortController | null>(null);
  const sentinelRef = useRef<HTMLButtonElement | null>(null);

  const load = useCallback(async () => {
    try {
      const photos = await PhotoRepository.listAll();
      const next: Row[] = photos
        .filter((photo) => !photo.deletedAt && photo.status === 'success')
        .map((photo) => ({
          photo,
          score: typeof photo.analysis?.score?.overall === 'number' ? photo.analysis.score.overall : null,
        }));
      setRows(next);
      // 已经删掉/被重置的照片不要留在勾选里
      setPicked((prev) => {
        const alive = new Set(next.map((row) => row.photo.id));
        const kept = [...prev].filter((id) => alive.has(id));
        return kept.length === prev.size ? prev : new Set(kept);
      });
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

  /* ---------------------------------------------------------------- 统计 */

  const stats = useMemo(() => {
    const scored = rows.filter((row) => row.score !== null);
    const sum = scored.reduce((acc, row) => acc + (row.score ?? 0), 0);
    return {
      scored: scored.length,
      unscored: rows.length - scored.length,
      average: scored.length > 0 ? sum / scored.length : null,
    };
  }, [rows]);

  const shown = useMemo(() => rows.slice(0, limit), [rows, limit]);

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || rows.length <= limit) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setLimit((prev) => prev + PAGE_SIZE);
      },
      { rootMargin: '240px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [rows.length, limit]);

  /* ---------------------------------------------------------------- 打分 */

  /** 读一张照片用来评分的图：识别用图优先，没有就退到预览图、原图 */
  const loadBlob = useCallback(async (photo: Photo) => {
    const asset =
      (await AssetRepository.get(photo.id, 'ai')) ??
      (await AssetRepository.get(photo.id, 'preview')) ??
      (await AssetRepository.get(photo.id, 'original'));
    return asset;
  }, []);

  const scoreOne = useCallback(
    async (photo: Photo, signal: AbortSignal): Promise<boolean> => {
      if (!photo.analysis) {
        toast('这张照片还没有文字内容', '请先到项目里重新识别，再评分', 'bad');
        return false;
      }
      try {
        const asset = await loadBlob(photo);
        if (!asset) {
          toast('找不到可用的图片', photo.fileName, 'bad');
          return false;
        }
        const result = await scorePhoto(photo.id, asset.blob, asset.mime, signal);
        if (!result.ok) {
          const message =
            PHOTO_ERROR_LABELS[result.error.code] || result.error.message || PHOTO_ERROR_LABELS.UNKNOWN;
          toast('评分失败', `${photo.fileName}：${message}`, 'bad');
          // 原文里带上错误码，排查时能对上是哪一类
          setCurrentLabel(message);
          return false;
        }
        await PhotoRepository.update(photo.id, {
          analysis: {
            ...photo.analysis,
            score: result.score,
            scoreAdvice: result.scoreAdvice,
          },
        });
        const overall = result.score.overall;
        const nextAnalysis = { ...photo.analysis, score: result.score, scoreAdvice: result.scoreAdvice };
        setRows((prev) =>
          prev.map((row) =>
            row.photo.id === photo.id
              ? { ...row, photo: { ...row.photo, analysis: nextAnalysis }, score: overall }
              : row,
          ),
        );
        return true;
      } catch (error) {
        toast('评分失败', (error as Error).message, 'bad');
        return false;
      }
    },
    [loadBlob, toast],
  );

  const run = useCallback(
    async (targets: Photo[]) => {
      if (targets.length === 0 || running) return;
      const controller = new AbortController();
      abortRef.current = controller;
      setRunning(true);
      setDone(0);
      setFailed(0);
      setTotal(targets.length);
      setCurrentLabel('');

      let cursor = 0;
      let ok = 0;
      let bad = 0;

      const worker = async (): Promise<void> => {
        for (;;) {
          if (controller.signal.aborted) return;
          const index = cursor;
          cursor += 1;
          const photo = targets[index];
          if (!photo) return;
          setCurrentLabel(photo.fileName);
          const success = await scoreOne(photo, controller.signal);
          if (success) {
            ok += 1;
            setDone(ok);
          } else {
            bad += 1;
            setFailed(bad);
          }
        }
      };

      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, targets.length) }, worker));

      setRunning(false);
      abortRef.current = null;
      const aborted = controller.signal.aborted;
      if (aborted) {
        toast('已停止', `评完 ${ok} 张，剩下的保持原样`, 'info');
      } else if (bad === 0) {
        toast('评分完成', `共 ${ok} 张`, 'good');
      } else {
        toast('评分结束', `成功 ${ok} 张，失败 ${bad} 张`, 'bad');
      }
      // 批量结束后统一重读一次库，保证界面与存储一致
      await load();
    },
    [running, scoreOne, toast, load],
  );

  const stop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const unscored = useMemo(() => rows.filter((row) => row.score === null).map((row) => row.photo), [rows]);
  const pickedUnscored = useMemo(
    () => unscored.filter((photo) => picked.has(photo.id)),
    [unscored, picked],
  );
  const batchTargets = pickedUnscored.length > 0 ? pickedUnscored : unscored;

  const togglePicked = useCallback((id: string) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  // 离开页面时把还在跑的批量停掉，别让它在后台继续耗流量
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const detail = detailId ? rows.find((row) => row.photo.id === detailId) : undefined;
  const progress = total > 0 ? (done + failed) / total : 0;

  return (
    <>
      <MobileHeader
        large
        back
        title="评分"
        subtitle={
          loading
            ? '读取中…'
            : stats.average === null
              ? `共 ${rows.length} 张，还没有分数`
              : `已评 ${stats.scored} 张 · 平均 ${stats.average.toFixed(1)} 分`
        }
      />

      <main className="m-page-in">
        {/* 三格统计：手机上只保留最常看的三件事 */}
        <div className="mx-4 mt-1 flex items-stretch rounded-[var(--m-r-md)] py-3"
          style={{ background: 'var(--m-surface)', border: '1px solid var(--m-line)' }}
        >
          <StatCell label="已评分" value={stats.scored} tone="copper" />
          <Divider />
          <StatCell label="未评分" value={stats.unscored} />
          <Divider />
          <StatCell
            label="平均分"
            value={stats.average === null ? '—' : stats.average.toFixed(1)}
            tone="good"
          />
        </div>

        {loading ? (
          <div className="flex justify-center py-16">
            <Spinner size={22} />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<Icon.star size={36} />}
            title="还没有可评分的照片"
            description="评分用的是已生成文案的照片。先在项目里导入并识别，再回到这里打分。"
          />
        ) : (
          <div className="mt-3">
            <div className="mb-1.5 flex items-center justify-between px-4">
              <span className="m-eyebrow">照片</span>
              {picked.size > 0 && (
                <button
                  type="button"
                  className="m-press text-[12px]"
                  style={{ color: 'var(--m-copper-ink)' }}
                  onClick={() => setPicked(new Set())}
                >
                  清空勾选（{picked.size}）
                </button>
              )}
            </div>
            <ul className="mx-3 overflow-hidden"
              style={{
                background: 'var(--m-surface)',
                border: '1px solid var(--m-line)',
                borderRadius: 'var(--m-r-md)',
              }}
            >
              {shown.map((row, index) => (
                <ScoreRow
                  key={row.photo.id}
                  row={row}
                  last={index === shown.length - 1 && rows.length <= limit}
                  disabled={running}
                  picked={picked.has(row.photo.id)}
                  onToggle={() => togglePicked(row.photo.id)}
                  onOpen={() => setDetailId(row.photo.id)}
                />
              ))}
            </ul>

            {rows.length > limit && (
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
                  还有 {rows.length - limit} 张
                </button>
              </div>
            )}
          </div>
        )}

        <PageBottom extra={86} />
      </main>

      {/* 底部主按钮：永远停在拇指够得到的位置，不随列表滚走 */}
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
            <div className="mt-1 flex items-center justify-between text-[11.5px]"
              style={{ color: 'var(--m-ink-3)' }}
            >
              <span className="truncate pr-2">
                {currentLabel ? `正在评 ${currentLabel}` : '准备中…'}
              </span>
              <span className="m-num shrink-0">
                {done + failed}/{total}
                {failed > 0 ? ` · 失败 ${failed}` : ''}
              </span>
            </div>
          </div>
        )}
        {running ? (
          <Button block size="lg" icon={<Icon.stop size={17} />} onClick={stop}>
            停止
          </Button>
        ) : (
          <Button
            block
            size="lg"
            variant="primary"
            disabled={batchTargets.length === 0}
            icon={<Icon.sparkles size={17} />}
            onClick={() => void run(batchTargets)}
          >
            {batchTargets.length === 0
              ? '都评过了'
              : pickedUnscored.length > 0
                ? `给勾选的 ${pickedUnscored.length} 张打分`
                : `给未评分的 ${batchTargets.length} 张打分`}
          </Button>
        )}
        {!running && picked.size > 0 && pickedUnscored.length === 0 && (
          <p className="mt-1.5 text-center text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
            勾选的照片都有分了，按钮会去评剩下的未评分照片。
          </p>
        )}
      </div>

      {/* 分项详情 */}
      <Sheet
        open={Boolean(detail)}
        onClose={() => setDetailId(null)}
        title={detail?.photo.analysis?.title || detail?.photo.fileName || '评分详情'}
        subtitle={detail?.score === null ? '这张还没有分数' : `总分 ${detail?.score?.toFixed(1)}`}
      >
        {detail && <ScoreDetail row={detail} onScore={() => void run([detail.photo])} running={running} />}
      </Sheet>
    </>
  );
}

/* ------------------------------------------------------------------ 小件 */

function Divider() {
  return <span aria-hidden style={{ width: 1, background: 'var(--m-line)', margin: '2px 0' }} />;
}

function ScoreRow({
  row,
  last,
  disabled,
  picked,
  onToggle,
  onOpen,
}: {
  row: Row;
  last: boolean;
  disabled: boolean;
  picked: boolean;
  onToggle: () => void;
  onOpen: () => void;
}) {
  const url = useAssetUrl(row.photo.id, 'preview');
  const title = row.photo.analysis?.title || row.photo.fileName;

  return (
    <li className="flex items-center gap-3 px-3"
      style={{
        minHeight: 64,
        borderBottom: last ? undefined : '1px solid var(--m-line)',
      }}
    >
      <button
        type="button"
        aria-label={picked ? `取消选择 ${title}` : `选择 ${title}`}
        aria-pressed={picked}
        disabled={disabled}
        onClick={onToggle}
        className="m-press flex h-11 w-9 shrink-0 items-center justify-center disabled:opacity-40"
      >
        <span
          className="flex items-center justify-center"
          style={{
            width: 20,
            height: 20,
            borderRadius: 999,
            background: picked ? 'var(--m-copper)' : 'transparent',
            border: `1.5px solid ${picked ? 'var(--m-copper)' : 'var(--m-line-strong)'}`,
          }}
        >
          {picked && <Icon.check size={13} color="#fff" />}
        </span>
      </button>

      <button
        type="button"
        onClick={onOpen}
        className="m-press flex min-w-0 flex-1 items-center gap-3 py-2 text-left"
      >
        <span
          className="shrink-0 overflow-hidden"
          style={{ width: 44, height: 44, borderRadius: 'var(--m-r-xs)', background: 'var(--m-surface-2)' }}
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
            {title}
          </span>
          <span className="mt-0.5 block truncate text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
            {row.photo.fileName}
          </span>
        </span>
        <span
          className="m-num shrink-0 text-[15px] font-semibold"
          style={{ color: row.score === null ? 'var(--m-ink-3)' : 'var(--m-copper-ink)' }}
        >
          {row.score === null ? '未评' : row.score.toFixed(1)}
        </span>
      </button>
    </li>
  );
}

function ScoreDetail({
  row,
  onScore,
  running,
}: {
  row: Row;
  onScore: () => void;
  running: boolean;
}) {
  // 老数据里 score 可能是裸数字、breakdown 可能缺项，scoreAdvice 可能是单个字符串，
  // 直接 .toFixed / .map 都会让整个详情白掉，所以统一走兜底读取。
  const score = readScore(row.photo.analysis?.score);
  const advice = readAdvice(row.photo.analysis?.scoreAdvice);
  const story = row.photo.analysis?.story;

  if (!score) {
    return (
      <div className="pb-4 pt-1">
        <p className="text-[13.5px] leading-relaxed" style={{ color: 'var(--m-ink-2)' }}>
          这张照片有文案，但还没打分。点下面的按钮单独评一次。
        </p>
        {story && (
          <p className="mt-3 text-[13px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
            {story}
          </p>
        )}
        <div className="mt-5">
          <Button block size="lg" variant="primary" disabled={running} onClick={onScore}>
            给这张打分
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="pb-4 pt-1">
      <div className="flex items-baseline gap-2">
        <span className="m-num text-[40px] font-semibold leading-none" style={{ color: 'var(--m-ink)' }}>
          {score.overall.toFixed(1)}
        </span>
        <span className="text-[12px]" style={{ color: 'var(--m-ink-3)' }}>
          / 100
        </span>
      </div>

      <div className="mt-4 space-y-2.5">
        {DIM_LABELS.map(([key, label]) => {
          const value = score.breakdown[key];
          return (
            <div key={key}>
              <div className="mb-1 flex items-baseline justify-between text-[12px]">
                <span style={{ color: 'var(--m-ink-2)' }}>{label}</span>
                <span className="m-num" style={{ color: 'var(--m-ink-3)' }}>
                  {value.toFixed(0)}
                </span>
              </div>
              <Progress value={Math.max(0, Math.min(1, value / 100))} />
            </div>
          );
        })}
      </div>

      {advice.length > 0 && (
        <div className="mt-5">
          <div className="m-eyebrow mb-1.5">建议</div>
          <ul className="space-y-1.5">
            {advice.map((line) => (
              <li key={line} className="text-[13px] leading-relaxed" style={{ color: 'var(--m-ink-2)' }}>
                · {line}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-5">
        <Button block size="lg" disabled={running} onClick={onScore}>
          重新评一次
        </Button>
      </div>
    </div>
  );
}
