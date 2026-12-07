// src/core/lib/ai/server/config.ts（手机端实现）
//
// 与桌面版 src/lib/ai/server/config.ts 同一套契约（类型、函数名、错误码完全一致），
// 只换「存在哪里」：
//   · 桌面：node:fs 写 <数据目录>/ai-config.json
//   · 手机：Capacitor Preferences（原生 SharedPreferences / iOS UserDefaults）
//
// 之所以不直接写 localStorage：Android WebView 的 localStorage 会被系统在
// 「存储空间不足」时清掉，API Key 一丢，用户就得重新去平台复制一次。
// Preferences 走原生存储，不会被清缓存清掉，也不会随 WebView 数据一起被删。
//
// 注意：这个文件里不许 import 任何 Node 内置模块。契约层（api/*、ai/*）只认
// 这里的函数签名，所以换实现不影响任何业务代码。

import { Preferences } from '@capacitor/preferences';

import {
  DEFAULT_AI_API_KEY,
  DEFAULT_AI_BASE_URL,
  DEFAULT_AI_MODEL,
  DEFAULT_AI_PROVIDER,
  DEFAULT_IMAGE_DETAIL,
  DEFAULT_MAX_TOKENS,
  DEFAULT_REASONING,
  DEFAULT_TEMPERATURE,
} from '@/core/config/app';
import type {
  AiConfigPublic,
  AiProvider,
  ImageDetailLevel,
  PhotoErrorCode,
  ReasoningLevel,
  SettingsUpdateRequest,
} from '@/core/types/domain';

export interface AiConfigInternal {
  provider: AiProvider;
  baseURL: string;
  model: string;
  temperature: number;
  maxTokens: number;
  visionEnabled: boolean;
  reasoning: ReasoningLevel;
  imageDetail: ImageDetailLevel;
  apiKey: string;
  updatedAt: number;
}

export class AiServiceError extends Error {
  readonly code: PhotoErrorCode;
  readonly httpStatus?: number;

  constructor(code: PhotoErrorCode, message: string, httpStatus?: number, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'AiServiceError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

/** 原生偏好里的键名。前缀与桌面版的 localStorage 键保持一致，便于日后迁移。 */
const CONFIG_KEY = 'ps:ai-config';

/** 构建时注入的内置 Key（没有就空串；开源构建永远为空） */
const BUILTIN_KEY = (import.meta.env?.VITE_OPENAI_API_KEY ?? DEFAULT_AI_API_KEY) || '';

type RawConfig = Partial<AiConfigInternal>;

/** 智谱的 glm-4v-flash 上限是 1024，超过会 400 */
export function clampMaxTokens(provider: AiProvider, baseURL: string, value: number): number {
  const isZhipu = provider === 'zhipu' || baseURL.includes('bigmodel.cn');
  if (isZhipu) return Math.min(1024, Math.max(64, Math.round(value)));
  return Math.min(8192, Math.max(256, Math.round(value)));
}

export function guessProvider(baseURL: string): AiProvider {
  if (!baseURL) return DEFAULT_AI_PROVIDER;
  if (baseURL.includes('bigmodel.cn')) return 'zhipu';
  if (baseURL.includes('deepseek.com')) return 'deepseek';
  return 'custom';
}

async function readRaw(): Promise<RawConfig> {
  try {
    const { value } = await Preferences.get({ key: CONFIG_KEY });
    if (!value) return {};
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === 'object' ? (parsed as RawConfig) : {};
  } catch {
    return {};
  }
}

async function writeRaw(next: RawConfig): Promise<void> {
  await Preferences.set({ key: CONFIG_KEY, value: JSON.stringify(next) });
}

/**
 * 老配置迁移（沿用桌面版 0.3.3 的规则）：
 * 没有 provider 且 baseURL 指向智谱时，切到 DeepSeek 默认并清空旧 Key。
 * 手机版是全新装的，理论上碰不到，但迁移过来的备份/老数据会有。
 */
async function ensureMigrated(raw: RawConfig): Promise<RawConfig> {
  if (raw.provider) return raw;

  const baseURL = (raw.baseURL ?? '').trim();
  if (!baseURL) return raw;

  const provider = guessProvider(baseURL);
  if (provider === 'zhipu') {
    const migrated: RawConfig = {
      provider: 'deepseek',
      baseURL: DEFAULT_AI_BASE_URL,
      model: DEFAULT_AI_MODEL,
      maxTokens: DEFAULT_MAX_TOKENS,
      temperature: raw.temperature ?? DEFAULT_TEMPERATURE,
      reasoning: DEFAULT_REASONING,
      imageDetail: DEFAULT_IMAGE_DETAIL,
      visionEnabled: true,
      apiKey: '',
      updatedAt: Date.now(),
    };
    await writeRaw(migrated);
    return migrated;
  }

  const patched: RawConfig = { ...raw, provider, updatedAt: Date.now() };
  await writeRaw(patched);
  return patched;
}

/** 手机上没有环境变量，内置 Key 是唯一的外部来源 */
function fromEnv(): RawConfig {
  return { apiKey: BUILTIN_KEY || undefined };
}

function firstNonEmpty(...values: Array<string | undefined>): string | undefined {
  for (const value of values) {
    const trimmed = (value ?? '').trim();
    if (trimmed) return trimmed;
  }
  return undefined;
}

function normalize(raw: RawConfig): AiConfigInternal {
  const baseURL = (raw.baseURL ?? '').trim().replace(/\/+$/, '');
  const model = (raw.model ?? '').trim();
  const apiKey = (raw.apiKey ?? '').trim();
  const provider = raw.provider ?? guessProvider(baseURL);

  if (!baseURL || !model || !apiKey) {
    throw new AiServiceError(
      'CONFIG_MISSING',
      '尚未配置模型与 API Key，请到设置中填写后重试',
      400,
    );
  }

  return {
    provider,
    baseURL,
    model,
    temperature: typeof raw.temperature === 'number' ? raw.temperature : DEFAULT_TEMPERATURE,
    maxTokens: clampMaxTokens(
      provider,
      baseURL,
      typeof raw.maxTokens === 'number' ? raw.maxTokens : DEFAULT_MAX_TOKENS,
    ),
    visionEnabled: raw.visionEnabled ?? true,
    reasoning: raw.reasoning ?? DEFAULT_REASONING,
    imageDetail: raw.imageDetail ?? DEFAULT_IMAGE_DETAIL,
    apiKey,
    updatedAt: raw.updatedAt ?? Date.now(),
  };
}

export async function readAiConfig(): Promise<AiConfigInternal> {
  const file = await ensureMigrated(await readRaw());
  const env = fromEnv();
  return normalize({
    provider: file.provider,
    baseURL: file.baseURL ?? env.baseURL,
    apiKey: firstNonEmpty(file.apiKey, env.apiKey),
    model: file.model ?? env.model,
    temperature: file.temperature ?? env.temperature,
    maxTokens: file.maxTokens,
    visionEnabled: file.visionEnabled,
    reasoning: file.reasoning,
    imageDetail: file.imageDetail,
    updatedAt: file.updatedAt,
  });
}

export async function writeAiConfig(patch: SettingsUpdateRequest): Promise<void> {
  const current = await ensureMigrated(await readRaw());
  const next: RawConfig = { ...current };

  if (patch.provider !== undefined) next.provider = patch.provider;
  if (patch.baseURL !== undefined) next.baseURL = patch.baseURL.trim().replace(/\/+$/, '');
  if (patch.model !== undefined) next.model = patch.model.trim();
  if (patch.temperature !== undefined) next.temperature = patch.temperature;
  if (patch.reasoning !== undefined) next.reasoning = patch.reasoning;
  if (patch.imageDetail !== undefined) next.imageDetail = patch.imageDetail;
  if (patch.visionEnabled !== undefined) next.visionEnabled = patch.visionEnabled;

  if (patch.maxTokens !== undefined) {
    next.maxTokens = clampMaxTokens(
      next.provider ?? DEFAULT_AI_PROVIDER,
      next.baseURL ?? '',
      patch.maxTokens,
    );
  }

  if (patch.apiKey !== undefined) {
    const key = patch.apiKey.trim();
    if (key) next.apiKey = key;
    else delete next.apiKey;
  }

  next.updatedAt = Date.now();
  await writeRaw(next);
}

export async function getPublicConfig(): Promise<AiConfigPublic> {
  const file = await ensureMigrated(await readRaw());
  const env = fromEnv();

  const apiKey = firstNonEmpty(file.apiKey, env.apiKey) ?? '';
  const baseURL = (file.baseURL ?? env.baseURL ?? '').trim().replace(/\/+$/, '');
  const model = (file.model ?? env.model ?? '').trim();
  const temperature =
    typeof file.temperature === 'number'
      ? file.temperature
      : typeof env.temperature === 'number'
        ? env.temperature
        : DEFAULT_TEMPERATURE;

  const provider = file.provider ?? guessProvider(baseURL);

  const source =
    file.apiKey && file.apiKey.trim()
      ? ('file' as const)
      : env.apiKey && String(env.apiKey).trim()
        ? ('builtin' as const)
        : ('none' as const);

  return {
    provider,
    baseURL: baseURL || DEFAULT_AI_BASE_URL,
    model: model || DEFAULT_AI_MODEL,
    temperature,
    maxTokens: clampMaxTokens(provider, baseURL, file.maxTokens ?? DEFAULT_MAX_TOKENS),
    visionEnabled: file.visionEnabled ?? true,
    reasoning: file.reasoning ?? DEFAULT_REASONING,
    imageDetail: file.imageDetail ?? DEFAULT_IMAGE_DETAIL,
    hasKey: Boolean(apiKey),
    keyHint: apiKey ? `${apiKey.slice(0, 3)}…${apiKey.slice(-4)}` : null,
    keySource: source,
    updatedAt: file.updatedAt ?? Date.now(),
  };
}
