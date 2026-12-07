// src/core/lib/ai/openai-shim.ts
// 手机端的「OpenAI 错误对象」薄壳。
//
// 桌面版的服务端用官方 openai SDK，业务层里有几处靠
// `error instanceof OpenAI.APIError` 判断「是不是 400 降级」。
// 手机端不装 SDK（体积 + Node 依赖都不合适），改为 fetch 直连，
// 但这里仍然要给出同形状的类，让那几处判断原样成立、一行不用改。
//
// 使用时把 `import OpenAI from 'openai'` 换成
// `import OpenAI from '@/core/lib/ai/openai-shim'` 即可。

export class APIError extends Error {
  readonly status?: number;
  readonly param?: string | null;
  readonly code?: string | null;

  constructor(status: number | undefined, message: string, param?: string | null, code?: string | null) {
    super(message);
    this.name = 'APIError';
    this.status = status;
    this.param = param ?? null;
    this.code = code ?? null;
  }
}

/** 连接层失败（fetch 本身抛错、DNS、离线）：与 HTTP 状态错误区分开 */
export class APIConnectionError extends APIError {
  constructor(message: string) {
    super(undefined, message);
    this.name = 'APIConnectionError';
  }
}

/** 超时：要能走到 mapUpstreamError 的 AI_TIMEOUT 分支 */
export class APIConnectionTimeoutError extends APIConnectionError {
  constructor(message = 'Request timed out') {
    super(message);
    this.name = 'APIConnectionTimeoutError';
  }
}

export default { APIError, APIConnectionError, APIConnectionTimeoutError };
