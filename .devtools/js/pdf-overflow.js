// .devtools/js/pdf-overflow.js — 找出 PDF 排版里压出页边的到底是哪些元素
(async () => {
  const db = await import('/src/core/lib/db/index.ts');
  const exp = await import('/src/core/lib/export/pdf.ts');
  const projects = await db.ProjectRepository.list();
  const project = projects.find((p) => p.id === 'test-project-1') || projects[0];
  const photos = await db.PhotoRepository.listByProject(project.id);

  // 复制 pdf-mobile 的挂载方式：隐藏 iframe + 内联 HTML
  const raw = await exp.buildAlbumHtml({ project, photos, settings: { ...(project.exportSettings || {}) } });
  const frame = document.createElement('iframe');
  frame.style.position = 'fixed';
  frame.style.left = '-10000px';
  frame.style.top = '0';
  frame.style.width = '1200px';
  frame.style.height = '1600px';
  frame.style.border = '0';
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  doc.open();
  doc.write(raw);
  doc.close();
  await new Promise((r) => setTimeout(r, 1200));

  const MM = 96 / 25.4;
  const pages = Array.from(doc.querySelectorAll('section.page, section.pg'));
  const out = [];
  pages.forEach((page, index) => {
    const pr = page.getBoundingClientRect();
    const cs = getComputedStyle(page);
    const pad = {
      top: parseFloat(cs.paddingTop) || 0,
      right: parseFloat(cs.paddingRight) || 0,
      bottom: parseFloat(cs.paddingBottom) || 0,
      left: parseFloat(cs.paddingLeft) || 0,
    };
    const box = {
      left: pr.left + pad.left,
      right: pr.right - pad.right,
      top: pr.top + pad.top,
      bottom: pr.bottom - pad.bottom,
    };
    const bad = [];
    for (const el of Array.from(page.querySelectorAll('*'))) {
      if (el.children.length > 0) continue;
      const tag = el.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'BR') continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      const text = (el.textContent || '').trim();
      if (!text && tag !== 'IMG' && tag !== 'SVG') continue;
      const over = Math.max(box.left - r.left, r.right - box.right, box.top - r.top, r.bottom - box.bottom);
      if (over > 2) {
        bad.push({
          tag,
          cls: el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className,
          overMm: Math.round((over / MM) * 10) / 10,
          edge: over === box.left - r.left ? 'left' : over === r.right - box.right ? 'right' : over === box.top - r.top ? 'top' : 'bottom',
          text: text.slice(0, 20),
        });
      }
    }
    out.push({
      page: index + 1,
      cls: page.className,
      sizePx: [Math.round(pr.width), Math.round(pr.height)],
      pad,
      bad: bad.slice(0, 6),
      badCount: bad.length,
    });
  });
  frame.remove();
  return out;
})()
