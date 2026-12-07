// src/lib/export/index.ts

export { buildRunFont, buildRunStyle, type RunStyleOptions } from './fonts';
export {
  clearImageCache,
  encodeImageForDocx,
  fitIntoFrame,
  type DisplaySize,
  type EncodedImage,
} from './image-encode';
export {
  bodyParagraph,
  cmToTwips,
  dividerParagraph,
  headingParagraph,
  mixedBodyParagraph,
  pageBreakParagraph,
  spacerParagraph,
  type BodyOptions,
  type HeadingOptions,
  type MixedRun,
} from './paragraphs';

export { buildCoverSection, type CoverParams } from './cover';
export { buildOverviewSection, type OverviewParams } from './overview';
export { buildPhotoSection, type PhotoSectionParams } from './body';
export { buildDocument, type BuildDocumentParams } from './document';
export { exportToDocx, type ExportToDocxParams } from './exporter';
export { exportToPptx, type ExportPptxParams } from './pptx';
// 手机版：PDF 不再交给 Electron 主进程打印，改成本机逐页光栅化（pdf-mobile.ts）。
// 签名与返回类型与电脑版完全一致，所以只换实现不换调用方。
export { exportToPdf, type ExportPdfParams, type PdfResult } from './pdf-mobile';
