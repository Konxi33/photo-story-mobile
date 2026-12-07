// 手机端「本地 API 适配器」。
//
// 桌面版前端用 fetch('/api/xxx') 打自己的业务逻辑：Electron 主进程用
// protocol.handle('http') 把请求转给 electron/api-bundle.cjs 里的 handler，
// 全程不监听端口。手机端没有这层宿主，所以直接把请求体交给同一个 handler，
// 再把 ApiResult 包成 fetch 的形状（ok / status / text()），调用点一行不用改。
//
// 这样做的好处：参数校验、zod schema、错误码映射、用量统计全部与电脑端同源，
// 不会出现「电脑上提示 API Key 无效、手机上提示网络错误」这种分裂。

import type { ApiResult } from '@/core/lib/api/http';

export interface LocalResponse {
  ok: boolean;
  status: number;
  headers: Record<string, string>;
  text: () => Promise<string>;
  json: <T>() => Promise<T>;
}

export function fromApiResult(result: ApiResult): LocalResponse {
  return {
    ok: result.status >= 200 && result.status < 300,
    status: result.status,
    headers: result.headers,
    text: async () => result.body,
    json: async <T>() => JSON.parse(result.body) as T,
  };
}
