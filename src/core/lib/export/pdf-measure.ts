// src/core/lib/export/pdf-measure.ts
// 手机端在合成 PDF 之前，先在排版画布（隐藏 iframe）里把每一页量一遍。
//
// 电脑版这一段在主进程里做（electron/page-audit.cjs，用 executeJavaScript 注入脚本），
// 手机上没有主进程，改成直接对着 DOM 调同一套算法：两者的数字口径必须一致，
// 否则「体检」在两端的结论会互相矛盾。
//
// 只量不猜：所有数字都来自 getBoundingClientRect / scrollHeight，不读配置。

import type { MeasuredDocument, MeasuredPage } from './audit';

/** CSS 像素与毫米的换算：96dpi 下 1in = 96px */
const MM = 96 / 25.4;

/** 2px 以内算抗锯齿误差，不算压边 */
const TOLERANCE_PX = 2;
/** 两块重叠面积超过小块的 18% 才算「压住了」 */
const OVERLAP_RATIO = 0.18;

interface LeafBlock {
  el: Element;
  rect: DOMRect;
  text: string;
  img: boolean;
  block: boolean;
}

function kindOf(el: Element): string {
  const c = el.classList;
  if (c.contains('cover')) return 'cover';
  if (c.contains('ov')) return 'overview';
  if (c.contains('figure-page')) return 'figure';
  // 积木版（画布/网格）的照片页没有 figure-page，只有 gpage-sheet
  if (c.contains('gpage-sheet') || c.contains('gpage')) return 'figure';
  if (c.contains('pg-chapter-page')) return 'chapter';
  if (c.contains('chapter-break') || c.contains('chapter-inline')) return 'chapter';
  if (c.contains('prose')) return 'prose';
  if (c.contains('blank') || c.contains('pad')) return 'blank';
  // 单张照片页 / 积木页在 pdf-design 里只有 .pg
  if (c.contains('pg')) return 'figure';
  return 'page';
}

function padOf(el: Element): { top: number; right: number; bottom: number; left: number } {
  const s = getComputedStyle(el);
  return {
    top: parseFloat(s.paddingTop) || 0,
    right: parseFloat(s.paddingRight) || 0,
    bottom: parseFloat(s.paddingBottom) || 0,
    left: parseFloat(s.paddingLeft) || 0,
  };
}

/** 只看叶子节点：父层是容器，量它会得到「整块」，判断不出压字 */
function leafBlocks(page: Element): LeafBlock[] {
  const out: LeafBlock[] = [];
  const nodes = page.querySelectorAll('*');
  for (const el of Array.from(nodes)) {
    if (el.children.length > 0) continue;
    const tag = el.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'BR') continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) continue;
    const text = (el.textContent ?? '').trim();
    const isImg = tag === 'IMG' || tag === 'SVG';
    if (!text && !isImg) continue;
    const display = getComputedStyle(el).display;
    out.push({ el, rect, text, img: isImg, block: display !== 'inline' && display !== 'inline-block' });
  }
  return out;
}

/**
 * 量整份排版结果。doc 是隐藏 iframe 的 contentDocument。
 * 页集合与 pdf-mobile 里取页的规则必须一致：section.page + section.pg。
 */
export function measureAlbumPages(doc: Document): MeasuredDocument {
  const pages = Array.from(doc.querySelectorAll<HTMLElement>('section.page, section.pg'));

  const measured: MeasuredPage[] = [];
  let pageWidthMm = 0;
  let pageHeightMm = 0;

  pages.forEach((page, index) => {
    const pr = page.getBoundingClientRect();
    const pad = padOf(page);
    if (index === 0) {
      pageWidthMm = Math.round((pr.width / MM) * 10) / 10;
      pageHeightMm = Math.round((pr.height / MM) * 10) / 10;
    }

    const box = {
      left: pr.left + pad.left,
      right: pr.right - pad.right,
      top: pr.top + pad.top,
      bottom: pr.bottom - pad.bottom,
    };
    // 物理纸面（含页边）：页码、页眉这类 position:absolute 的版心外装饰
    // 是按设计摆在页边里的，不能算「压出页边」，也不能算进内容高度。
    const paper = { left: pr.left, right: pr.right, top: pr.top, bottom: pr.bottom };
    const blocks = leafBlocks(page);

    let outside = 0;
    let overflowMm = 0;
    let clipped = 0;
    let chars = 0;
    let images = 0;
    let lowest = box.top;

    for (const it of blocks) {
      const r = it.rect;
      const floating = getComputedStyle(it.el).position === 'absolute';
      if (it.img) images += 1;
      chars += it.text.length;
      if (!floating && r.bottom > lowest) lowest = r.bottom;

      const frame = floating ? paper : box;
      const over = Math.max(
        frame.left - r.left,
        r.right - frame.right,
        frame.top - r.top,
        r.bottom - frame.bottom,
      );
      if (over > TOLERANCE_PX) {
        outside += 1;
        if (over > overflowMm * MM) overflowMm = over / MM;
      }

      // 被父级裁掉：自己写着应该多高，实际只有这么高
      const sh = it.el.scrollHeight;
      const ch = it.el.clientHeight;
      if (ch > 0 && sh - ch > 3 && it.el.clientWidth > 0) clipped += 1;
    }

    let overlaps = 0;
    for (let i = 0; i < blocks.length; i += 1) {
      const a = blocks[i];
      if (!a || !a.block) continue;
      for (let j = i + 1; j < blocks.length; j += 1) {
        const c = blocks[j];
        if (!c || !c.block) continue;
        const ra = a.rect;
        const rc = c.rect;
        const ox = Math.min(ra.right, rc.right) - Math.max(ra.left, rc.left);
        const oy = Math.min(ra.bottom, rc.bottom) - Math.max(ra.top, rc.top);
        if (ox <= TOLERANCE_PX || oy <= TOLERANCE_PX) continue;
        const smaller = Math.min(ra.width * ra.height, rc.width * rc.height);
        if (smaller > 0 && (ox * oy) / smaller > OVERLAP_RATIO) overlaps += 1;
      }
    }

    const contentH = Math.max(1, box.bottom - box.top);
    measured.push({
      kind: kindOf(page),
      blocks: blocks.length,
      images,
      chars,
      // 1.5 封顶：极端情况下（绝对定位置到底部之外）也不让 fill 变成天文数字
      fill: Math.max(0, Math.min(1.5, (lowest - box.top) / contentH)),
      bottomGapMm: Math.max(0, Math.round(((box.bottom - lowest) / MM) * 10) / 10),
      outside,
      overflowMm: Math.round(overflowMm * 10) / 10,
      clipped,
      overlaps,
    });
  });

  return { pageCount: measured.length, pageWidthMm, pageHeightMm, pages: measured };
}
