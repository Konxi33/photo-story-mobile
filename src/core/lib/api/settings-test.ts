// src/core/lib/api/settings-test.ts（手机端实现）
// 设置页的「测试连接」：用一个极短的请求验证 Key / 地址 / 模型能不能跑通。
//
// 桌面版走 /api/settings/test → 主进程用 openai SDK 打一次；
// 手机端直接调用 ai/server 的 testConnection，同一个 fetch 通道，
// 免得自检和真正生成出现「自检能过、生成失败」的分裂。

import { AiServiceError, readAiConfig, testConnection } from '@/core/lib/ai/server';

import { json, type ApiResult } from './http';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

export async function handleTestSettings(): Promise<ApiResult> {
  const startedAt = Date.now();

  try {
    const config = await readAiConfig();
    const result = await testConnection(config, 15000);

    if (!result.ok) {
      return json(
        {
          ok: false,
          message: result.message ?? '连接失败',
          latencyMs: result.latencyMs ?? Date.now() - startedAt,
        },
        { headers: NO_STORE },
      );
    }

    return json(
      {
        ok: true,
        latencyMs: Date.now() - startedAt,
        model: config.model,
        message: '连接正常',
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    const message =
      error instanceof AiServiceError
        ? error.message
        : error instanceof Error
          ? error.message
          : '连接失败';
    return json(
      { ok: false, message, latencyMs: Date.now() - startedAt },
      { headers: NO_STORE },
    );
  }
}
