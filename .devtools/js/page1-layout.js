// .devtools/js/page1-layout.js — 看第一张照片页里各块的真实位置，判断底部 69.5mm 空白是谁造成的
(async () => {
  const db = await import('/src/core/lib/db/index.ts');
  const exp = await import('/src/core/lib/export/pdf.ts');
  const projects = await db.ProjectRepository.list();
  const project = projects.find((p) => p.id === 'test-project-1') || projects[0];
  const photos = await db.PhotoRepository.listByProject(project.id);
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
  const out = pages.map((page, i) => {
    const pr = page.getBoundingClientRect();
    const parts = [];
    for (const sel of ['img', 'figure', '.pg-title', '.pg-cap', '.pg-story', '.pg-meta', '.pg-head', '.pg-photo']) {
      const el = page.querySelector(sel);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      parts.push({
        sel,
        topMm: Math.round(((r.top - pr.top) / MM) * 10) / 10,
        hMm: Math.round((r.height / MM) * 10) / 10,
        wMm: Math.round((r.width / MM) * 10) / 10,
        display: cs.display,
        marginBottom: cs.marginBottom,
      });
    }
    const last = parts.reduce((acc, p) => Math.max(acc, p.topMm + p.hMm), 0);
    return { page: i + 1, cls: page.className, lastContentMm: Math.round(last * 10) / 10, paperHmm: Math.round((pr.height / MM) * 10) / 10, parts };
  });
  frame.remove();
  return out;
})()
