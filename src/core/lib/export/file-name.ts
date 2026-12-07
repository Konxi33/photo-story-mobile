// src/lib/export/file-name.ts
// 0.9.0：导出文件名模板。
//
// 以前三个格式各自拼文件名（`照片故事_2025-01-02 10-30.docx`、`照片故事_1699999.pptx`），
// 一次导几个格式就是几个对不上的名字，导完在文件夹里还得逐个点开认。
// 现在一套模板管三种格式，{格式} 负责区分，{项目名}/{日期}/{张数} 负责让人一眼认出是哪次导出。
//
// 纯函数：不碰 DOM、不碰 kv，UI 里实时预览和真正导出用的是同一个 renderFileName。

export type FileNameFormat = 'docx' | 'pptx' | 'pdf';

/** 默认模板：项目名 + 日期，格式靠扩展名区分 */
export const DEFAULT_FILE_NAME_TEMPLATE = '{项目名}_{日期}';

/** 文件名总长上限（Windows 常见 255，但路径 + 扩展名要留余量） */
const MAX_BASE_LEN = 80;

/**
 * 0.1.1.0.m：判断一个名字里有没有「实义字符」。
 *
 * 以前用 Unicode property escape（反斜杠 p 加大括号那种）判断，但它需要 Chrome 64+，
 * 而且带该转义的正则**字面量在解析阶段**就会让老 WebView 抛 SyntaxError，
 * 整个 bundle 不执行（红米 8A 这类机器上表现为白屏）。
 * 这里改成纯码点区间判断，行为一致：字母、数字、以及中文等非 ASCII 文字都算实义字符；
 * 只剩符号（「—」「·」「....」）才判为否。
 */
function hasMeaningfulChar(text: string): boolean {
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x80) {
      // ASCII：字母或数字
      if ((code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122)) {
        return true;
      }
      continue;
    }
    // 非 ASCII 的文字区段（中日韩、假名、谚文、全角字母数字）都算实义字符
    if (
      (code >= 0x2e80 && code <= 0x9fff) || // CJK 部首、假名、统一汉字
      (code >= 0xac00 && code <= 0xd7af) || // 谚文
      (code >= 0xf900 && code <= 0xfaff) || // CJK 兼容汉字
      (code >= 0xff10 && code <= 0xff5a) || // 全角数字字母
      (code >= 0x20000 && code <= 0x3ffff) // 扩展区汉字
    ) {
      return true;
    }
  }
  return false;
}

/** Windows / macOS / Linux 通吃的非法字符 */
// eslint-disable-next-line no-control-regex
const ILLEGAL = /[\\/:*?"<>|\u0000-\u001f]/g;

/** 模板里能用的占位符（顺带用于校验与提示） */
export const FILE_NAME_TOKENS = [
  { id: '{项目名}', label: '项目名', hint: '这次导出的项目叫什么' },
  { id: '{日期}', label: '日期', hint: '导出当天，形如 2026-03-05' },
  { id: '{格式}', label: '格式', hint: 'Word / PPT / PDF，一次导多个格式时靠它区分' },
  { id: '{张数}', label: '张数', hint: '这一册印了多少张照片' },
] as const;

export const FORMAT_LABEL: Record<FileNameFormat, string> = {
  docx: 'Word',
  pptx: 'PPT',
  pdf: 'PDF',
};

/** 本地日期 → 2026-03-05（用本地时区，不用 toISOString，否则晚上导出的会算成前一天） */
export function formatDateStamp(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * 把任意字符串收拾成能落盘的文件名片段：
 * 非法字符换成「-」、控制字符去掉、首尾空白与点去掉、连续空白压成一个。
 */
export function sanitizeFilePart(text: string): string {
  return (text ?? '')
    .replace(ILLEGAL, '-')
    // 连着两个非法字符只留一个分隔符，别出现「A--B」
    .replace(/-{2,}/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '');
}

export interface RenderFileNameOptions {
  template?: string;
  projectName: string;
  /** 导出时间，默认 now */
  date?: Date;
  format: FileNameFormat;
  photoCount: number;
}

/** 没填占位符、或者本来就没有扩展名时，扩展名由这里补上 */
function stripKnownExt(name: string): string {
  return name.replace(/\.(docx|pptx|pdf)$/i, '');
}

/**
 * 渲染最终文件名（含扩展名）。
 * - 模板为空 → 默认模板；模板只写了项目名等，没有 {格式} 时靠扩展名区分
 * - 项目名里的 `/ \ : * ? " < > |` 一律换成「-」
 * - 渲染结果为空（比如模板是「..」）→ 退回默认模板，绝不返回空名
 */
export function renderFileName({
  template,
  projectName,
  date,
  format,
  photoCount,
}: RenderFileNameOptions): string {
  const tpl = (template ?? '').trim() || DEFAULT_FILE_NAME_TEMPLATE;
  // 项目名可能一个字都没有（用户新建后没改名，或者名字里全是 / * 这类字符），
  // 这时用「照片故事」兜底，别产出「-_2026-03-05.pdf」这种认不出的名字。
  const rawProject = sanitizeFilePart(projectName);
  const project = hasMeaningfulChar(rawProject) ? rawProject : '照片故事';
  const stamp = formatDateStamp(date ?? new Date());
  const count = String(Math.max(0, Math.round(photoCount)));

  let base = tpl
    .replace(/\{项目名\}/g, project)
    .replace(/\{日期\}/g, stamp)
    .replace(/\{格式\}/g, FORMAT_LABEL[format])
    .replace(/\{张数\}/g, count);
  base = stripKnownExt(sanitizeFilePart(base)).slice(0, MAX_BASE_LEN);
  // 模板渲染完只剩符号（「—」「·」「....」）→ 退回默认，绝不产出认不出的名字
  if (!hasMeaningfulChar(base)) {
    base = sanitizeFilePart(
      DEFAULT_FILE_NAME_TEMPLATE.replace('{项目名}', project).replace('{日期}', stamp),
    ).slice(0, MAX_BASE_LEN);
  }
  return `${base}.${format}`;
}

/** 模板里不认识的 {xxx} —— 只在 UI 里提示用，渲染时原样保留 */
export function unknownTokens(template: string): string[] {
  const found = (template ?? '').match(/\{[^{}]*\}/g) ?? [];
  const known = new Set<string>(FILE_NAME_TOKENS.map((token) => token.id));
  return Array.from(new Set(found.filter((token) => !known.has(token))));
}

/**
 * 名字在同一次多格式导出里撞了怎么办：同名不同格式靠扩展名区分，
 * 同格式重复（重试）由调用方加 (2)。这里只负责判断「是否只差扩展名」。
 */
export function sameBase(a: string, b: string): boolean {
  return stripKnownExt(a) === stripKnownExt(b);
}
