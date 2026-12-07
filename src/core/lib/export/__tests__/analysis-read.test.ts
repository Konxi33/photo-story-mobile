// src/core/lib/export/__tests__/analysis-read.test.ts
// 老数据里的 analysis 可能整块没有 technique / tags —— 导出代码以前直接点属性，
// 会在导出那一刻抛 "Cannot read properties of undefined (reading 'composition')"，
// 用户只看到「导出失败」。这组用例钉住兜底行为。
import { describe, expect, it } from 'vitest';

import { hasTechnique, readLines, readTags, readTechnique } from '../analysis-read';

describe('readTechnique', () => {
  it('完整数据原样读出', () => {
    const tech = readTechnique({
      composition: '三分法',
      lighting: '侧逆光',
      color: '冷调',
      lens: '35mm',
      post: '轻微提亮',
    });
    expect(tech.composition).toBe('三分法');
    expect(tech.lens).toBe('35mm');
  });

  it('undefined / null 返回五个空串，不抛错', () => {
    for (const input of [undefined, null, 'x', 42]) {
      const tech = readTechnique(input);
      expect(tech.composition).toBe('');
      expect(tech.lighting).toBe('');
      expect(tech.color).toBe('');
      expect(tech.lens).toBe('');
      expect(tech.post).toBe('');
    }
  });

  it('缺项补空串、非字符串忽略', () => {
    const tech = readTechnique({ composition: '中心构图', lighting: 123 });
    expect(tech.composition).toBe('中心构图');
    expect(tech.lighting).toBe('');
  });

  it('hasTechnique 只在有内容时为真', () => {
    expect(hasTechnique(undefined)).toBe(false);
    expect(hasTechnique({ composition: '  ' })).toBe(false);
    expect(hasTechnique({ composition: '对称' })).toBe(true);
  });
});

describe('readTags', () => {
  it('去掉非字符串与空白', () => {
    expect(readTags([' 夜景 ', 42, '', null, '长曝光'])).toEqual(['夜景', '长曝光']);
  });

  it('非数组返回空数组', () => {
    expect(readTags(undefined)).toEqual([]);
    expect(readTags('夜景')).toEqual([]);
  });
});

describe('readLines', () => {
  it('只保留非空字符串', () => {
    expect(readLines([' 可以更好 ', '', 3, '再等等'])).toEqual(['可以更好', '再等等']);
  });

  it('非数组返回空数组', () => {
    expect(readLines(undefined)).toEqual([]);
  });
});
