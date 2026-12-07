// src/mobile/support/advice.ts
// 评分建议的读取兜底。
//
// 类型上 scoreAdvice 是 string[]（src/core/types/domain.ts:139），但真实数据里见过三种：
//   · 老备份/老版本写进来的单个字符串（"构图稳，光可以再压一点"）
//   · 模型偶尔返回的带换行的长字符串
//   · 数组里混进对象（早期 prompt 让模型返回 {dim, tip}）
// 页面直接 .map 就会抛 TypeError: advice.map is not a function，
// 整块评分详情白掉（真机上表现为点开一张照片就黑半边）。
// 所以统一从这里读，任何形状都收敛成 string[]。

function pushLine(out: string[], value: unknown): void {
  if (typeof value === 'string') {
    const text = value.trim();
    if (text) out.push(text);
    return;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    out.push(String(value));
    return;
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const parts = ['tip', 'advice', 'text', 'label', 'dimension', 'dim', 'suggestion', 'reason'];
    const picked: string[] = [];
    for (const key of parts) {
      const raw = record[key];
      if (typeof raw === 'string' && raw.trim()) picked.push(raw.trim());
    }
    if (picked.length) out.push(picked.join('：'));
  }
}

/**
 * 把任意形状的评分建议收敛成字符串数组。
 * 字符串会按换行与分号拆开，数组逐项过滤，读不出东西就返回空数组。
 */
export function readAdvice(raw: unknown): string[] {
  const out: string[] = [];
  if (raw == null) return out;
  if (Array.isArray(raw)) {
    for (const item of raw) pushLine(out, item);
    return out;
  }
  if (typeof raw === 'string') {
    for (const line of raw.split(/[\r\n;；]+/)) {
      const text = line.replace(/^[\s·•\-*]+/, '').trim();
      if (text) out.push(text);
    }
    return out;
  }
  pushLine(out, raw);
  return out;
}
