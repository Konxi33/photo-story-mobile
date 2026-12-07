// 把 core/lib/ai/client.ts 里三处 fetch('/api/analyze') 换成直接调用本地 handler。
// 手机端没有 HTTP 服务：桌面靠 Electron protocol.handle('http') 转发，
// 手机端直接把请求体交给 handleAnalyze，拿回同一个 ApiResult。
const fs = require('node:fs');
const path = require('node:path');

const file = path.join(__dirname, '..', 'src', 'core', 'lib', 'ai', 'client.ts');
let source = fs.readFileSync(file, 'utf8');
const before = source;

function swap(payloadExpr, label) {
  const oldBlock = `  let response: Response;
  let text: string;
  try {
    response = await fetch(API_ROUTES.analyze, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(${payloadExpr}),
      signal,
      cache: 'no-store',
    });
    text = await response.text();
  } catch (error) {`;
  const newBlock = `  let response: LocalApiResponse;
  let text: string;
  try {
    response = await callLocalApi(${payloadExpr}, signal);
    text = response.text;
  } catch (error) {`;
  if (!source.includes(oldBlock)) {
    throw new Error(`${label}: 没找到预期代码块`);
  }
  source = source.replace(oldBlock, newBlock);
}

swap(`{ photoId, imageBase64, mimeType, mode: 'score' }`, 'scorePhotoLocally');
swap(`{ photoId, imageBase64, mimeType, mode: 'score', judge }`, 'judgePhotoLocally');
swap('payload', 'postAnalyze');

// import 换掉 API_ROUTES（不再走 HTTP 路由常量）
source = source.replace(
  `import { API_ROUTES, PHOTO_ERROR_LABELS } from '@/core/config/app';`,
  `import { PHOTO_ERROR_LABELS } from '@/core/config/app';\nimport { handleAnalyze } from '@/core/lib/api/analyze';`,
);

// 在 makeError 定义之后插入本地调用适配器
const anchor = 'function makeError(';
const idx = source.indexOf(anchor);
if (idx < 0) throw new Error('没找到 makeError');
// 找该函数结束（下一个顶层 \n}\n）
const end = source.indexOf('\n}\n', idx);
if (end < 0) throw new Error('没找到 makeError 结尾');
const insertAt = end + 3;
const adapter = `
/**
 * 手机端没有 HTTP 层：直接把请求体交给 /api/analyze 的业务函数。
 *
 * 桌面版这一步是 fetch('/api/analyze')，由 Electron 的 protocol.handle 转发到
 * 同一个 handleAnalyze；手机端把它拉平成一次函数调用，两边共用同一份业务逻辑，
 * 因此参数校验、错误码映射、cost 统计全部与电脑端一致。
 */
interface LocalApiResponse {
  status: number;
  ok: boolean;
  text: string;
}

async function callLocalApi(
  payload: unknown,
  signal?: AbortSignal,
): Promise<LocalApiResponse> {
  const result = await handleAnalyze(payload, signal);
  return {
    status: result.status,
    ok: result.status >= 200 && result.status < 300,
    text: result.body,
  };
}
`;
source = source.slice(0, insertAt) + adapter + source.slice(insertAt);

if (source === before) throw new Error('没有改动');
fs.writeFileSync(file, source, 'utf8');
console.log('client.ts 已改为本地调用；长度', before.length, '->', source.length);
