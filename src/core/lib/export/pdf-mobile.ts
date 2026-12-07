// src/core/lib/export/pdf.ts（手机版：追加的渲染实现）
//
// 电脑版把排版好的 HTML 交给 Electron 主进程用 Chromium printToPDF 出矢量 PDF。
// 手机上是 Capacitor 的 WebView，没有那个桥，改成：
//   1. buildAlbumHtml 照旧产出整册 HTML（页面已经是固定纸面尺寸 .page 元素）；
//   2. 把这 HTML 塞进一个同源的隐藏 iframe，等图片与字体就绪；
//   3. 用 html2canvas 逐页截图（每页一张 2x 位图），用 jsPDF 按纸面毫米尺寸铺满整页；
//   4. 落盘走 saveDocument（App 文档目录 + 系统分享）。
// 为什么退化成位图：WebView 里没有可编程的打印到 PDF 接口（window.print 在安卓上只会
// 拉起系统打印服务，用户拿不到文件）。位图 PDF 在 A4 300dpi 下仍然清晰，体积可接受。
// 分工与电脑版保持一致：排版规则全部来自 buildAlbumHtml，这里只负责「纸 → PDF」这一步。
'use client';

import { buildAlbumHtml, type ExportPdfParams, type PdfResult } from './pdf';
import { buildPdfReport } from './audit';
import { paperTintOption } from './bookStyle';
import { renderFileName } from './file-name';
import { saveDocument } from './output';
import { measureAlbumPages } from './pdf-measure';

/** 把 #rrggbb 与权重混成实色（html2canvas 不认 color-mix，必须先算成色值） */
function mix(foreground: string, background: string, foregroundPercent: number): string {
  const parse = (value: string): [number, number, number] => {
    const hex = value.replace('#', '').trim();
    const full = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex;
    return [
      parseInt(full.slice(0, 2), 16) || 0,
      parseInt(full.slice(2, 4), 16) || 0,
      parseInt(full.slice(4, 6), 16) || 0,
    ];
  };
  const [fr, fg, fb] = parse(foreground);
  const [br, bg, bb] = parse(background);
  const ratio = Math.max(0, Math.min(1, foregroundPercent / 100));
  const channel = (front: number, back: number): string =>
    Math.round(front * ratio + back * (1 - ratio))
      .toString(16)
      .padStart(2, '0');
  return `#${channel(fr, br)}${channel(fg, bg)}${channel(fb, bb)}`;
}

/**
 * 排版 HTML 里用了 `color-mix(in srgb, var(--ink) 26%, var(--paper))` 这类现代写法。
 * 打印时由 Chromium 算，没问题；但 html2canvas 的 CSS 解析器不认 color-mix，
 * 直接截图会把这些细线、浅底全部丢掉。所以在灌进 iframe 之前先算成确定的色值。
 */
function resolveColorMix(html: string, ink: string, paper: string): string {
  return html.replace(
    /color-mix\(in srgb,\s*var\(--ink\)\s*(\d+)%,\s*var\(--paper\)\s*\)/g,
    (_match, percent: string) => mix(ink, paper, Number(percent)),
  );
}

/** 把 HTML 灌进隐藏 iframe 并等待图片、字体、布局稳定 */
async function mountAlbumFrame(html: string): Promise<HTMLIFrameElement> {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.position = 'fixed';
  frame.style.left = '-10000px';
  frame.style.top = '0';
  frame.style.width = '1200px';
  frame.style.height = '1600px';
  frame.style.border = '0';
  frame.style.opacity = '0';
  frame.style.pointerEvents = 'none';
  document.body.appendChild(frame);

  const doc = frame.contentDocument;
  if (!doc) throw new Error('无法创建排版画布');
  doc.open();
  doc.write(html);
  doc.close();

  await new Promise<void>((resolve) => {
    const done = (): void => resolve();
    if (doc.readyState === 'complete') {
      done();
      return;
    }
    frame.addEventListener('load', () => done(), { once: true });
    window.setTimeout(done, 8000);
  });

  // 图片是内联 dataURL，通常同步就位；字体与首次布局需要一拍
  const images = Array.from(doc.images);
  await Promise.all(
    images.map(
      (img) =>
        new Promise<void>((resolve) => {
          if (img.complete) {
            resolve();
            return;
          }
          img.addEventListener('load', () => resolve(), { once: true });
          img.addEventListener('error', () => resolve(), { once: true });
          window.setTimeout(resolve, 6000);
        }),
    ),
  );
  await new Promise((resolve) => window.setTimeout(resolve, 120));
  return frame;
}

/** 纸面每毫米多少 CSS 像素（用 100mm 探针量，不同纸型/缩放都准确） */
function readPxPerMm(doc: Document): number {
  const probe = doc.createElement('div');
  probe.style.width = '100mm';
  probe.style.position = 'absolute';
  probe.style.visibility = 'hidden';
  doc.body.appendChild(probe);
  const pxPerMm = probe.getBoundingClientRect().width / 100 || 3.7795;
  probe.remove();
  return pxPerMm;
}

/**
 * 手机端导出 PDF。
 * 参数与返回值完全沿用电脑版签名，调用方（导出对话框、导出历史）不用改。
 */
export async function exportToPdfMobile(params: ExportPdfParams): Promise<PdfResult> {
  const raw = await buildAlbumHtml(params);
  // 先按纸色把 color-mix 展开成实色，html2canvas 才画得出细线与浅底
  const tint = paperTintOption(params.settings.paper);
  const html = resolveColorMix(raw, tint.ink, tint.bg);
  params.onStage?.('packing', '正在合成 PDF…', '逐页光栅化后写入 PDF');

  const fileName = renderFileName({
    template: params.settings.fileNameTemplate,
    projectName: params.project.name,
    format: 'pdf',
    photoCount: params.photos.length,
  });

  let frame: HTMLIFrameElement | null = null;
  try {
    frame = await mountAlbumFrame(html);
    const doc = frame.contentDocument;
    if (!doc) throw new Error('排版画布已丢失');

    const { jsPDF } = await import('jspdf');
    const { default: html2canvas } = await import('html2canvas');

    // 先量后画：体检（压边 / 重叠 / 被裁 / 留白）必须在光栅化之前完成，
    // 量的是真实 DOM；画成图之后就只剩像素了。
    const measured = measureAlbumPages(doc);

    // 排版结果里有两套页面 class：
    //   · 总览/卷首/章节页走 pdf.ts，是 <section class="page ...">
    //   · 积木排版与单张照片页走 pdf-design.ts，是 <section class="pg">
    // 只查 '.page' 会漏掉后一种，整本只有积木页时会报「没有页面」——曾真实发生。
    const pages = Array.from(doc.querySelectorAll<HTMLElement>('section.page, section.pg'));
    if (pages.length === 0) throw new Error('排版结果里没有页面');

    // 2 倍采样：A4 下约 190dpi，文字与细线仍然锐利，文件又不会太大
    const scale = 2;
    const pxPerMm = readPxPerMm(doc);

    let pdf: import('jspdf').jsPDF | null = null;
    for (let index = 0; index < pages.length; index += 1) {
      const page = pages[index];
      if (!page) continue;
      params.onProgress?.(index, pages.length);

      const canvas = await html2canvas(page, {
        scale,
        backgroundColor: null,
        useCORS: true,
        logging: false,
        windowWidth: page.scrollWidth,
        windowHeight: page.scrollHeight,
      });

      // 每页按自己的真实纸面尺寸开页：卷首/总览是 height:auto，
      // 按固定 A4 硬塞会把超出的部分裁掉。
      const box = page.getBoundingClientRect();
      const widthMm = Math.max(10, Math.round((box.width / pxPerMm) * 10) / 10);
      const heightMm = Math.max(10, Math.round((box.height / pxPerMm) * 10) / 10);
      const orientation = widthMm > heightMm ? 'landscape' : 'portrait';

      if (!pdf) {
        pdf = new jsPDF({ orientation, unit: 'mm', format: [widthMm, heightMm], compress: true });
      } else {
        pdf.addPage([widthMm, heightMm], orientation);
      }

      const data = canvas.toDataURL('image/jpeg', 0.92);
      pdf.addImage(data, 'JPEG', 0, 0, widthMm, heightMm, undefined, 'FAST');
    }

    params.onProgress?.(pages.length, pages.length);
    params.onStage?.('packing', '正在保存…', fileName);
    if (!pdf) throw new Error('排版结果里没有页面');
    const blob = pdf.output('blob');
    const saved = await saveDocument(blob, fileName, params.outputDir);

    // 与电脑版同口径的体检单：桌面版由主进程量完返回 audit，这里自己量
    const report = buildPdfReport({
      fileName,
      photoCount: params.photos.length,
      measured,
    });

    return {
      ok: true,
      filePath: saved.filePath,
      failedReason: saved.failedReason,
      report,
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '导出 PDF 失败' };
  } finally {
    frame?.remove();
  }
}

/** 保留一个与电脑版同名同签名的入口，导出对话框只认这个 */
export { exportToPdfMobile as exportToPdf };
export type { ExportPdfParams, PdfResult };
