/**
 * 批量任务的全局单例：生成 / 重生成 / 补评分。
 *
 * 为什么不在页面里跑：工作台是普通路由页面，一返回项目列表组件就卸载，
 * 原来清理函数里还会 stopRef = true —— 用户点一下返回，正在跑的一批就全停了。
 * 这在低端机上尤其难受：跑 30 张要几分钟，人总得去看看别的。
 *
 * 这里把任务状态提到模块作用域：页面只订阅进度、只负责把结果画出来。
 * 离开页面任务继续跑；回来时读一次快照就接上了。
 *
 * 顺带解决三件事：
 * - 跑任务时保持屏幕常亮（灭屏在多厂商 ROM 上等于随时被杀）
 * - 任务结束广播 ps:photos-changed，别的页面回到前台能看到新数据
 * - 并发互斥在这里做统一判断，不再靠各页面的 busyRef
 */
import { PHOTO_ERROR_LABELS } from '@/core/config/app';
import { runBatchAnalysis } from '@/core/lib/ai';
import { AssetRepository, PhotoRepository } from '@/core/lib/db';
import { scorePhoto } from '@/core/lib/score/dispatch';
import type { AnalyzeStyleOptions, BatchRunSummary, Photo, PhotoError } from '@/core/types/domain';

import { setKeepAwake } from '@/mobile/platform/screen';

export type JobKind = 'batch' | 'regen' | 'score';

export interface JobSnapshot {
  kind: JobKind | null;
  /** 已处理张数（成功 + 失败） */
  done: number;
  total: number;
  /** 用户按了停止，正在收尾 */
  stopping: boolean;
  /** 这批属于哪个项目，用于在别的页面上判断要不要提示 */
  projectId: string | null;
  startedAt: number;
}

export type JobEvent =
  | { type: 'start'; photoId: string }
  | { type: 'success'; photoId: string; photo: Photo | null }
  | { type: 'error'; photoId: string; photo: Photo | null }
  | { type: 'scored'; photoId: string; photo: Photo | null }
  | { type: 'score-error'; photoId: string; error: PhotoError }
  | { type: 'finish'; kind: JobKind; summary?: BatchRunSummary; error?: unknown };

type Listener = (snapshot: JobSnapshot, event: JobEvent) => void;

const IDLE: JobSnapshot = {
  kind: null,
  done: 0,
  total: 0,
  stopping: false,
  projectId: null,
  startedAt: 0,
};

let snapshot: JobSnapshot = IDLE;
const listeners = new Set<Listener>();

let stopRequested = false;
/** 当前跑的任务代号；迟到的旧任务回调靠它作废 */
let token = 0;

function emit(event: JobEvent): void {
  // 复制一份再遍历：监听器里可能会退订
  for (const listener of Array.from(listeners)) {
    try {
      listener(snapshot, event);
    } catch {
      /* 单个订阅者出错不能影响任务本身 */
    }
  }
}

function patch(next: Partial<JobSnapshot>): void {
  snapshot = { ...snapshot, ...next };
}

export function getJobSnapshot(): JobSnapshot {
  return snapshot;
}

export function isJobRunning(): boolean {
  return snapshot.kind !== null;
}

/** 订阅进度；返回退订函数。页面卸载就退订，任务照跑。 */
export function subscribeJob(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 请求停止：正在处理的照片会做完这次请求，之后的排队项不再开始 */
export function stopJob(): boolean {
  if (snapshot.kind === null) return false;
  stopRequested = true;
  patch({ stopping: true });
  emit({ type: 'finish', kind: snapshot.kind });
  return true;
}

function begin(kind: JobKind, total: number, projectId: string | null): number {
  token += 1;
  stopRequested = false;
  patch({
    kind,
    done: 0,
    total,
    stopping: false,
    projectId,
    startedAt: Date.now(),
  });
  void setKeepAwake(true);
  return token;
}

function finish(kind: JobKind, summary?: BatchRunSummary, error?: unknown): void {
  patch({ kind: null, done: 0, total: 0, stopping: false, projectId: null, startedAt: 0 });
  void setKeepAwake(false);
  emit({ type: 'finish', kind, summary, error });
  // 别的页面（照片库、评分页、主页读数）靠这个事件刷新
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('ps:photos-changed'));
    window.dispatchEvent(new Event('ps:projects-changed'));
  }
}

/* ---------------------------------------------------------------- 生成 */

export interface BatchJobParams {
  projectId: string;
  kind: 'batch' | 'regen';
  photos: Photo[];
  concurrency: number;
  maxRetries: number;
  timeoutMs: number;
  style: AnalyzeStyleOptions;
}

export interface BatchJobResult {
  summary: BatchRunSummary | null;
  error: unknown;
  canceled: boolean;
}

/**
 * 跑一批生成。调用方 await 它拿结果做提示，但**不要**在卸载清理里取消它。
 * 已有任务在跑时返回 null —— 调用方据此提示「还有任务在跑」。
 */
export async function startBatchJob(params: BatchJobParams): Promise<BatchJobResult | null> {
  if (snapshot.kind !== null) return null;

  const myToken = begin(params.kind, params.photos.length, params.projectId);
  try {
    const summary = await runBatchAnalysis({
      photos: params.photos,
      concurrency: params.concurrency,
      maxRetries: params.maxRetries,
      timeoutMs: params.timeoutMs,
      style: params.style,
      onPhotoStart: (id) => {
        if (myToken !== token) return;
        emit({ type: 'start', photoId: id });
      },
      onPhotoSuccess: (id, _result, persisted) => {
        if (myToken !== token) return;
        patch({ done: snapshot.done + 1 });
        emit({ type: 'success', photoId: id, photo: persisted });
      },
      onPhotoError: (id, _error, persisted) => {
        if (myToken !== token) return;
        patch({ done: snapshot.done + 1 });
        emit({ type: 'error', photoId: id, photo: persisted });
      },
      shouldStop: () => myToken !== token || stopRequested,
    });
    const canceled = stopRequested;
    if (myToken === token) finish(params.kind, summary);
    return { summary, error: null, canceled };
  } catch (error) {
    if (myToken === token) finish(params.kind, undefined, error);
    return { summary: null, error, canceled: stopRequested };
  }
}

/* ---------------------------------------------------------------- 评分 */

/**
 * 单张评分：读 AI 用的那张图 → 调模型 → 重读照片再合并。
 *
 * 必须重读：串行评分期间用户可能正在编辑这张照片的文案，
 * 拿页面里那份旧对象覆盖回去会把用户刚写的字抹掉。
 */
export async function scoreOnePhoto(photoId: string): Promise<{ photo: Photo | null; error: PhotoError | null }> {
  try {
    const asset = await AssetRepository.get(photoId, 'ai');
    if (!asset) {
      return {
        photo: null,
        error: {
          code: 'UPLOAD_FAILED',
          message: '找不到这张照片的识别用图',
          retryable: false,
          attempts: 1,
          at: Date.now(),
        },
      };
    }
    const result = await scorePhoto(photoId, asset.blob, asset.mime);
    if (!result.ok) return { photo: null, error: result.error };

    const fresh = await PhotoRepository.get(photoId);
    const base = fresh?.analysis;
    if (!fresh || !base) {
      return {
        photo: null,
        error: {
          code: 'UNKNOWN',
          message: '照片已被删除',
          retryable: false,
          attempts: 1,
          at: Date.now(),
        },
      };
    }
    const updated = await PhotoRepository.update(photoId, {
      analysis: { ...base, score: result.score, scoreAdvice: result.scoreAdvice },
    });
    return { photo: updated, error: null };
  } catch (error) {
    const raw = error as { code?: PhotoError['code']; message?: string };
    const code = raw?.code && raw.code in PHOTO_ERROR_LABELS ? raw.code : 'UNKNOWN';
    return {
      photo: null,
      error: {
        code,
        message: raw?.message || PHOTO_ERROR_LABELS[code],
        retryable: false,
        attempts: 1,
        at: Date.now(),
      },
    };
  }
}

export interface ScoreJobResult {
  total: number;
  scored: number;
  failed: number;
  canceled: boolean;
}

/** 批量补评分（串行，评分是轻请求但没必要并发挤爆） */
export async function startScoreJob(
  projectId: string,
  photoIds: string[],
): Promise<ScoreJobResult | null> {
  if (snapshot.kind !== null) return null;
  if (photoIds.length === 0) return { total: 0, scored: 0, failed: 0, canceled: false };

  const myToken = begin('score', photoIds.length, projectId);
  let scored = 0;
  let failed = 0;
  let canceled = false;

  for (const photoId of photoIds) {
    if (myToken !== token || stopRequested) {
      canceled = true;
      break;
    }
    const { photo, error } = await scoreOnePhoto(photoId);
    if (myToken !== token) break;
    patch({ done: snapshot.done + 1 });
    if (photo) {
      scored += 1;
      emit({ type: 'scored', photoId, photo });
    } else {
      failed += 1;
      if (error) emit({ type: 'score-error', photoId, error });
    }
  }

  const result: ScoreJobResult = { total: photoIds.length, scored, failed, canceled };
  if (myToken === token) finish('score');
  return result;
}

/* ---------------------------------------------------------- 开发期演示 */

/**
 * 只在 dev 构建里挂一个假任务，用来肉眼确认「离开页面任务照跑」与全局进度胶囊。
 * 生产构建里 `import.meta.env.DEV` 是 false，整个分支会被摇掉。
 */
if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as { __psJobDemo?: (total?: number) => void }).__psJobDemo = (total = 12) => {
    if (snapshot.kind !== null) return;
    const myToken = begin('batch', total, 'test-project-1');
    void (async () => {
      for (let index = 0; index < total; index += 1) {
        if (myToken !== token || stopRequested) break;
        await new Promise((resolve) => setTimeout(resolve, 800));
        if (myToken !== token) break;
        patch({ done: snapshot.done + 1 });
        emit({ type: 'success', photoId: '', photo: null });
      }
      if (myToken === token) finish('batch');
    })();
  };
}
