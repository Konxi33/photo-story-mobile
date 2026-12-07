// src/core/lib/text/sentences.ts
// 0.1.1.0.m：中文整句切分，故意不用后行断言（lookbehind）。
//
// 为什么单独一个文件（而不是继续用带后行断言的正则 split）：
// 后行断言是 ES2018 特性，Chrome 62 才有。红米 8A 这类出厂 WebView 停在
// Chrome 5x 的老机器，**在解析正则字面量的那一刻就抛 SyntaxError**，
// 不是运行时某个函数失败 —— 整个 bundle 直接不执行，用户看到的就是白屏。
// 这类错误用 try/catch 也接不住（发生在解析阶段），所以只能从源头不写。
//
// 行为与旧写法完全一致：按句末标点切、标点跟着前一句、去掉空串。

const SENTENCE_END = new Set(['。', '！', '？', '…']);

/**
 * 按整句切分，保留句末标点。
 *
 * 「崖边站着十二个人。风把衣角吹起来。」→ ['崖边站着十二个人。', '风把衣角吹起来。']
 * 连着的句末标点（「……」或「？！」）留在同一句里，不会切出空串。
 */
export function splitSentences(text: string): string[] {
  const source = text ?? '';
  const out: string[] = [];
  let start = 0;
  for (let i = 0; i < source.length; i += 1) {
    if (!SENTENCE_END.has(source[i]!)) continue;
    out.push(source.slice(start, i + 1));
    start = i + 1;
  }
  // 末尾没有句末标点的残句
  if (start < source.length) out.push(source.slice(start));
  return out.map((s) => s.trim()).filter((s) => s.length > 0);
}
