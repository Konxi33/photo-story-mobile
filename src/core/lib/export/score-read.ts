// src/core/lib/export/score-read.ts
// 读分数时的统一入口。
//
// 为什么需要：PhotoScore 的类型是 { overall, breakdown }，导出代码直接
// `score.overall.toFixed(1)` 就够用。但本机存的是历史数据 —— 早期版本
// 和备份导入都可能留下一份「裸数字」的 score，类型检查看不出来，运行时
// 会在导出那一刻抛 Cannot read properties of undefined (reading 'toFixed')，
// 用户看到的是「导出失败」却不知道为什么。这里把两种形状都读成同一个对象，
// 读不出来就返回 null，让调用方退回「不显示这一块」而不是崩。

import type { PhotoScore, ScoreBreakdown } from '@/core/types/domain';

/** 六维固定顺序，缺项时补 0，避免调用方再判空 */
const DIMENSIONS = ['composition', 'lighting', 'color', 'subject', 'timing', 'technique'] as const;

type Dimension = (typeof DIMENSIONS)[number];

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * 把任意形状的 score 读成 PhotoScore；读不出来返回 null。
 * 传入的可能是：标准对象、只有 overall 的对象、裸数字、undefined、null。
 */
export function readScore(input: unknown): PhotoScore | null {
  if (typeof input === 'number') {
    return Number.isFinite(input)
      ? { overall: input, breakdown: zeroBreakdown() }
      : null;
  }
  if (!input || typeof input !== 'object') return null;

  const source = input as { overall?: unknown; breakdown?: unknown };
  const overall = num(source.overall);
  if (overall === null) return null;

  const raw = (source.breakdown ?? {}) as Record<string, unknown>;
  const breakdown = zeroBreakdown();
  for (const key of DIMENSIONS) {
    const value = num(raw[key]);
    if (value !== null) breakdown[key] = value;
  }
  return { overall, breakdown };
}

/** 六维全 0 —— 只有总分、没有分项时用，渲染出来是「构图 0」不如不显示 */
function zeroBreakdown(): ScoreBreakdown {
  return { composition: 0, lighting: 0, color: 0, subject: 0, timing: 0, technique: 0 };
}

/** 分项是否真的存在（全 0 视为没有） */
export function hasBreakdown(score: PhotoScore): boolean {
  return DIMENSIONS.some((key) => score.breakdown[key] > 0);
}

export type { Dimension };
