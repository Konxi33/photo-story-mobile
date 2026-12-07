import { describe, expect, it } from 'vitest';

import { hasBreakdown, readScore } from '@/core/lib/export/score-read';

describe('readScore', () => {
  it('标准对象原样读出', () => {
    const score = {
      overall: 82.4,
      breakdown: { composition: 84, lighting: 80, color: 78, subject: 72, timing: 70, technique: 80 },
    };
    expect(readScore(score)).toEqual(score);
    expect(hasBreakdown(readScore(score)!)).toBe(true);
  });

  it('裸数字（历史数据/旧备份）当成只有总分，不抛异常', () => {
    const score = readScore(76);
    expect(score).not.toBeNull();
    expect(score!.overall).toBe(76);
    expect(hasBreakdown(score!)).toBe(false);
  });

  it('缺 breakdown 时不崩，六项补 0 且 hasBreakdown 为 false', () => {
    const score = readScore({ overall: 90 });
    expect(score!.overall).toBe(90);
    expect(score!.breakdown.composition).toBe(0);
    expect(hasBreakdown(score!)).toBe(false);
  });

  it('breakdown 缺项补 0，其余项保留', () => {
    const score = readScore({ overall: 55, breakdown: { composition: 60, lighting: 50 } });
    expect(score!.breakdown.composition).toBe(60);
    expect(score!.breakdown.lighting).toBe(50);
    expect(score!.breakdown.color).toBe(0);
    expect(hasBreakdown(score!)).toBe(true);
  });

  it('读不出来的形状返回 null，而不是塞一个 0 分', () => {
    expect(readScore(undefined)).toBeNull();
    expect(readScore(null)).toBeNull();
    expect(readScore('82')).toBeNull();
    expect(readScore({})).toBeNull();
    expect(readScore({ overall: 'high' })).toBeNull();
    expect(readScore(Number.NaN)).toBeNull();
    expect(readScore(Number.POSITIVE_INFINITY)).toBeNull();
  });
});
