// src/core/lib/ai/server/provider.ts（手机端实现）
//
// 桌面版用官方 openai SDK；手机端用浏览器 fetch 直接打 `POST {baseURL}/chat/completions`。
//
// 为什么要重写而不是装 SDK：
//   1. openai SDK 的体积（含 zod、undici 相关部分）在手机上很浪费，
//      而且它默认依赖 Node 的 fetch/stream 实现，在 WebView 里要额外 polyfill；
//   2. 我们真正用到的只有一个接口：chat.completions.create。
//
// 但**行为必须逐条对齐**，否则「电脑上能用、手机上失败」会是灾难：
//   · response_format 三级降级 json_schema → json_object → text；
//   · 每级内部最多 3 次：finish_reason='length' 时先关思考、再抬到 2× token 预算；
//   · DeepSeek 才发 thinking / reasoning_effort（其他服务商不认会 400）；
//   · 开思考时 max_tokens 至少 4096（思考与正文共用预算）；
//   · usage 跨降级累加；
//   · 401/403→AI_AUTH、429→AI_RATE_LIMIT、408/504→AI_TIMEOUT、400→可降级、其余→AI_HTTP；
//   · 外层 signal 与超时共用同一个 AbortController，取消报 INTERRUPTED(499)。

import {
  PROMPT_JSON_SCHEMA,
  PROMPT_JSON_SCHEMA_NAME,
  SYSTEM_PROMPT,
  buildAnalyzePrompt,
} from '@/core/config/prompts';
import {
  SCORE_JSON_SCHEMA,
  SCORE_JSON_SCHEMA_NAME,
  SCORE_USER_PROMPT,
  buildJudgeSystemPrompt,
  type JudgeId,
} from '@/core/config/scorePrompt';
import { APIConnectionError, APIConnectionTimeoutError, APIError } from '@/core/lib/ai/openai-shim';
import type { AnalyzeStyleOptions, AnalyzeUsage, ResponseFormatMode } from '@/core/types/domain';

import { AiServiceError, type AiConfigInternal } from './config';

export interface AnalyzeImageParams {
  config: AiConfigInternal;
  imageBase64?: string;
  mimeType?: string;
  userDescription?: string;
  timeoutMs?: number;
  /** 调用者取消时终止格式降级和补生成。 */
  signal?: AbortSignal;
  /** 标题/叙事/字数风格与同批已用标题 */
  style?: AnalyzeStyleOptions;
  /** 同批已经用掉的起手方式 */
  batchHint?: string;
  /** v18：是否把「整批节奏硬规则」一并下发 */
  rhythmRules?: boolean;
  /** 'full' 整篇生成（默认）/ 'score' 只评分 */
  mode?: 'full' | 'score';
  /** 评审室：指定评委身份，只对 mode='score' 生效 */
  judge?: JudgeId;
}

export interface AnalyzeImageResult {
  raw: string;
  usage?: AnalyzeUsage;
  latencyMs: number;
  model: string;
  temperature: number;
  responseFormat: ResponseFormatMode;
}

/** 兜底超时，与业务超时取大（与桌面版一致） */
const SDK_FALLBACK_TIMEOUT_MS = 180_000;

type ChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string; detail?: 'low' | 'high' | 'auto' } };

interface ChatCompletionResponse {
  model?: string;
  choices?: Array<{
    message?: { content?: string | null };
    finish_reason?: string | null;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  error?: { message?: string; type?: string; code?: string; param?: string };
}

export function thinkingParams(config: AiConfigInternal): Record<string, unknown> {
  const isDeepSeek =
    config.provider === 'deepseek' || config.baseURL.includes('api.deepseek.com');
  if (!isDeepSeek) return {};

  if (config.reasoning === 'off') {
    return { thinking: { type: 'disabled' } };
  }
  return {
    thinking: { type: 'enabled' },
    reasoning_effort: config.reasoning === 'high' ? 'high' : 'low',
  };
}

export function buildResponseFormat(
  mode: ResponseFormatMode,
  schema: Record<string, unknown>,
  schemaName: string,
): Record<string, unknown> | undefined {
  if (mode === 'json_schema') {
    return { type: 'json_schema', json_schema: { name: schemaName, strict: true, schema } };
  }
  if (mode === 'json_object') return { type: 'json_object' };
  return undefined;
}

/** 「400 一律降级」：国内厂商对不支持的参数常回中文 400，关键词匹配抓不全 */
function isFormatUnsupported(error: unknown): boolean {
  if (!(error instanceof APIError)) return false;
  return error.status === 400;
}

function mapUpstreamError(error: unknown): AiServiceError {
  if (error instanceof AiServiceError) return error;

  if (
    error instanceof Error &&
    ['APIConnectionTimeoutError', 'APIConnectionError', 'AbortError', 'TimeoutError'].includes(
      error.name,
    )
  ) {
    return new AiServiceError('AI_TIMEOUT', '识别超时，可重试一次', 504, error);
  }

  if (error instanceof APIError) {
    const status = error.status ?? 0;
    if (status === 401 || status === 403) {
      return new AiServiceError('AI_AUTH', 'API Key 无效或已过期，请到设置中检查', status, error);
    }
    if (status === 429) {
      return new AiServiceError('AI_RATE_LIMIT', '请求过于频繁，稍后会自动重试', status, error);
    }
    if (status === 408 || status === 504) {
      return new AiServiceError('AI_TIMEOUT', '识别超时，可重试一次', status, error);
    }
    return new AiServiceError(
      'AI_HTTP',
      '模型服务返回错误（' + (status || '未知') + '）',
      status,
      error,
    );
  }

  if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
    return new AiServiceError('AI_TIMEOUT', '识别超时，可重试一次', 504, error);
  }

  return new AiServiceError('AI_HTTP', '调用模型服务失败', 502, error);
}

/** 把 baseURL 补成 .../v1/chat/completions（用户常只填到域名或 .../v1） */
export function chatCompletionsUrl(baseURL: string): string {
  const base = baseURL.trim().replace(/\/+$/, '');
  if (/\/chat\/completions$/.test(base)) return base;
  if (/\/v\d+$/.test(base)) return base + '/chat/completions';
  return base + '/v1/chat/completions';
}

async function postChat(
  config: AiConfigInternal,
  body: Record<string, unknown>,
  signal: AbortSignal,
): Promise<ChatCompletionResponse> {
  let response: Response;
  try {
    response = await fetch(chatCompletionsUrl(config.baseURL), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (signal.aborted) {
      throw error instanceof Error && error.name === 'AbortError'
        ? error
        : new APIConnectionTimeoutError('请求被取消');
    }
    if (error instanceof Error && error.name === 'AbortError') throw error;
    throw new APIConnectionError(error instanceof Error ? error.message : '网络请求失败');
  }

  const text = await response.text();
  let payload: ChatCompletionResponse | null = null;
  try {
    payload = text ? (JSON.parse(text) as ChatCompletionResponse) : null;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const message =
      payload?.error?.message ||
      (text ? text.slice(0, 300) : `模型服务返回 ${response.status}`);
    throw new APIError(
      response.status,
      message,
      payload?.error?.param ?? null,
      payload?.error?.code ?? null,
    );
  }

  if (!payload) {
    throw new APIError(response.status, '模型服务返回的不是 JSON');
  }
  return payload;
}

export async function analyzeImage(params: AnalyzeImageParams): Promise<AnalyzeImageResult> {
  const { config, imageBase64, mimeType } = params;
  const timeoutMs = params.timeoutMs ?? 60000;
  const scoreOnly = params.mode === 'score';

  const promptText = scoreOnly
    ? SCORE_USER_PROMPT
    : buildAnalyzePrompt({
        hasImage: Boolean(imageBase64),
        userDescription: params.userDescription,
        style: params.style,
        batchHint: params.batchHint,
        rhythmRules: params.rhythmRules,
      });
  const systemPrompt = scoreOnly ? buildJudgeSystemPrompt(params.judge) : SYSTEM_PROMPT;
  const jsonSchema = scoreOnly ? SCORE_JSON_SCHEMA : PROMPT_JSON_SCHEMA;
  const jsonSchemaName = scoreOnly ? SCORE_JSON_SCHEMA_NAME : PROMPT_JSON_SCHEMA_NAME;

  const userContent: ChatContentPart[] = imageBase64
    ? [
        { type: 'text', text: promptText },
        {
          type: 'image_url',
          image_url: {
            url: 'data:' + (mimeType ?? 'image/jpeg') + ';base64,' + imageBase64,
            detail: config.imageDetail,
          },
        },
      ]
    : [{ type: 'text', text: promptText }];

  const modes: ResponseFormatMode[] = ['json_schema', 'json_object', 'text'];
  const startedAt = Date.now();

  const controller = new AbortController();
  const onAbort = (): void => controller.abort(params.signal?.reason);
  params.signal?.addEventListener('abort', onAbort, { once: true });
  if (params.signal?.aborted) onAbort();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const checkAbort = (): void => {
    if (params.signal?.aborted) throw new AiServiceError('INTERRUPTED', '生成已取消', 499);
    if (controller.signal.aborted) throw new AiServiceError('AI_TIMEOUT', '识别超时，可重试一次', 504);
  };
  const usage: AnalyzeUsage = {};
  let lastError: unknown = null;

  try {
    for (const mode of modes) {
      try {
        let thinkingEnabled =
          (config.provider === 'deepseek' || config.baseURL.includes('api.deepseek.com')) &&
          config.reasoning !== 'off';
        let tokenScale = 1;
        let completion: ChatCompletionResponse | null = null;

        for (let attempt = 0; attempt < 3; attempt += 1) {
          const effectiveReasoning = thinkingEnabled ? config.reasoning : 'off';

          checkAbort();
          completion = await postChat(
            config,
            {
              model: config.model,
              temperature: config.temperature,
              max_tokens: Math.round(
                (thinkingEnabled ? Math.max(config.maxTokens, 4096) : config.maxTokens) * tokenScale,
              ),
              messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userContent },
              ],
              response_format: buildResponseFormat(mode, jsonSchema, jsonSchemaName),
              ...thinkingParams({ ...config, reasoning: effectiveReasoning }),
              stream: false,
            },
            controller.signal,
          );

          checkAbort();
          for (const [key, value] of [
            ['promptTokens', completion.usage?.prompt_tokens],
            ['completionTokens', completion.usage?.completion_tokens],
            ['totalTokens', completion.usage?.total_tokens],
          ] as const) {
            if (value !== undefined) usage[key] = (usage[key] ?? 0) + value;
          }

          const text = completion.choices?.[0]?.message?.content ?? '';
          const finish = completion.choices?.[0]?.finish_reason ?? null;

          if (finish === 'length') {
            if (thinkingEnabled) {
              thinkingEnabled = false;
              continue;
            }
            if (tokenScale < 2) {
              tokenScale = 2;
              continue;
            }
            throw new AiServiceError(
              'AI_HTTP',
              '模型输出被长度上限截断（这条照片的文字太长），已重试两次仍不够，请重试或把故事长度调短',
              502,
            );
          }

          if (text.trim()) break;

          if (thinkingEnabled) {
            thinkingEnabled = false;
            continue;
          }
          throw new AiServiceError('AI_HTTP', '模型返回了空内容', 502);
        }

        const raw = completion?.choices?.[0]?.message?.content ?? '';
        if (!raw.trim()) throw new AiServiceError('AI_HTTP', '模型返回了空内容', 502);

        return {
          raw,
          usage,
          latencyMs: Date.now() - startedAt,
          model: completion?.model || config.model,
          temperature: config.temperature,
          responseFormat: mode,
        };
      } catch (error) {
        checkAbort();
        lastError = error;
        if (mode !== 'text' && isFormatUnsupported(error)) continue;
        throw mapUpstreamError(error);
      }
    }

    throw mapUpstreamError(lastError);
  } finally {
    clearTimeout(timer);
    params.signal?.removeEventListener('abort', onAbort);
  }
}

export interface ChatCompletionParams {
  model: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: unknown }>;
  temperature?: number;
  max_tokens?: number;
  response_format?: unknown;
  [key: string]: unknown;
}

export interface ChatCompletionResult {
  model?: string;
  choices: Array<{ message: { content: string | null }; finish_reason?: string | null }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
}

/**
 * 桌面版 `createClient()` 的最小子集。
 *
 * export-audit.ts / layout-review.ts 里写的是 `client.chat.completions.create(params, { signal })`，
 * 这两个文件是「和宿主无关的业务逻辑」，不该为了换平台重写一遍；
 * 所以这里保留同样的形状，内部换成 fetch。返回类型也刻意做成一样的结构，
 * 让那两个文件里的 `Awaited<ReturnType<typeof client.chat.completions.create>>` 原样成立。
 */
export function createClient(config: AiConfigInternal, timeoutMs = SDK_FALLBACK_TIMEOUT_MS) {
  return {
    chat: {
      completions: {
        create: async (
          params: ChatCompletionParams,
          options?: { signal?: AbortSignal },
        ): Promise<ChatCompletionResult> => {
          const controller = new AbortController();
          const onAbort = (): void => controller.abort(options?.signal?.reason);
          options?.signal?.addEventListener('abort', onAbort, { once: true });
          if (options?.signal?.aborted) onAbort();
          const timer = setTimeout(() => controller.abort(), timeoutMs);
          try {
            const payload = await postChat(
              config,
              { ...params, stream: false },
              controller.signal,
            );
            const choices = (payload.choices ?? []).map((choice) => ({
              message: { content: choice.message?.content ?? null },
              finish_reason: choice.finish_reason ?? null,
            }));
            return { model: payload.model, choices, usage: payload.usage };
          } catch (error) {
            if (options?.signal?.aborted) {
              throw new APIConnectionTimeoutError('请求已取消');
            }
            if (controller.signal.aborted) {
              throw new APIConnectionTimeoutError('请求超时');
            }
            throw error;
          } finally {
            clearTimeout(timer);
            options?.signal?.removeEventListener('abort', onAbort);
          }
        },
      },
    },
  };
}

/**
 * 连通性自检：只发一条极短的文本请求，不消耗图片 token。
 * 桌面版对应 /api/settings/test。
 */
export async function testConnection(
  config: AiConfigInternal,
  timeoutMs = 20000,
): Promise<{ ok: boolean; latencyMs?: number; model?: string; message?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();
  try {
    const payload = await postChat(
      config,
      {
        model: config.model,
        max_tokens: 16,
        temperature: 0,
        messages: [{ role: 'user', content: '回复一个字：好' }],
        ...thinkingParams({ ...config, reasoning: 'off' }),
        stream: false,
      },
      controller.signal,
    );
    return {
      ok: true,
      latencyMs: Date.now() - startedAt,
      model: payload.model || config.model,
      message: '连接正常',
    };
  } catch (error) {
    const mapped = mapUpstreamError(error);
    return { ok: false, latencyMs: Date.now() - startedAt, message: mapped.message };
  } finally {
    clearTimeout(timer);
  }
}
