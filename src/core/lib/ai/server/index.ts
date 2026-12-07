// src/core/lib/ai/server/index.ts（手机端实现）
// 契约与桌面版一致：只 re-export 配置与调用两件事。
//
// 与桌面版唯一的差别：这里有 testConnection（手机端没有 /api/settings/test，
// 自检要走同一个 fetch 直连，不能另起一套）。

export {
  readAiConfig,
  writeAiConfig,
  getPublicConfig,
  AiServiceError,
  clampMaxTokens,
  guessProvider,
  type AiConfigInternal,
} from './config';

export {
  analyzeImage,
  chatCompletionsUrl,
  createClient,
  buildResponseFormat,
  thinkingParams,
  testConnection,
  type AnalyzeImageParams,
  type AnalyzeImageResult,
  type ChatCompletionParams,
  type ChatCompletionResult,
} from './provider';
