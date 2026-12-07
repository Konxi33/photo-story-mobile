// src/core/lib/export/analysis-read.ts
// 读「拍摄手法 / 标签 / 参数」这类可选字段的统一入口。
//
// 为什么需要（和 score-read.ts 同一个理由）：导出代码里写的是
// `analysis.technique.composition`，类型上 Technique 是必填，所以 TypeScript
// 不报错。但本机存的是历史数据 —— 0.6/0.7 的分析结果、备份导入、以及
// 「编辑器只改了标题」这类补丁写入，都可能留下一份没有 technique 的分析。
// 运行时就会在导出那一刻抛 Cannot read properties of undefined (reading
// 'composition')，用户只看到「导出失败」。这里统一读成完整形状，读不出来
// 就给空串，让调用方按「这块没有」处理，而不是崩。

import type { Technique } from '@/core/types/domain';

const TECHNIQUE_KEYS = ['composition', 'lighting', 'color', 'lens', 'post'] as const;

export type TechniqueKey = (typeof TECHNIQUE_KEYS)[number];

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * 把任意形状的 technique 读成完整的 Technique（五个键都是字符串，缺的补空串）。
 * undefined / null / 非对象 一律返回全空 —— 调用方的 .filter(v => v.trim()) 自然过滤掉。
 */
export function readTechnique(input: unknown): Technique {
  const source = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const result = {} as Technique;
  for (const key of TECHNIQUE_KEYS) result[key] = text(source[key]);
  return result;
}

/** technique 里有没有任何一行有内容 */
export function hasTechnique(input: unknown): boolean {
  const read = readTechnique(input);
  return TECHNIQUE_KEYS.some((key) => read[key].trim().length > 0);
}

/** 标签：只保留非空字符串，顺手去掉首尾空白 */
export function readTags(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  return input.filter((tag): tag is string => typeof tag === 'string').map((tag) => tag.trim()).filter(Boolean);
}

/** 文案数组（拍摄建议 / 评分建议），同样只留非空字符串 */
export function readLines(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  return input.filter((line): line is string => typeof line === 'string').map((line) => line.trim()).filter(Boolean);
}

export { TECHNIQUE_KEYS };
