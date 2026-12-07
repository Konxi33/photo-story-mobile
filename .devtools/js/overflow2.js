// .devtools/js/overflow2.js — 复制 measure 逻辑但把每个压边元素都列出来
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
  const page = doc.querySelector('section.page, section.pg');
  const pr = page.getBoundingClientRect();
  const cs = getComputedStyle(page);
  const pad = {
    top: parseFloat(cs.paddingTop) || 0,
    right: parseFloat(cs.paddingRight) || 0,
    bottom: parseFloat(cs.paddingBottom) || 0,
    left: parseFloat(cs.paddingLeft) || 0,
  };
  const box = { left: pr.left + pad.left, right: pr.right - pad.right, top: pr.top + pad.top, bottom: pr.bottom - pad.bottom };
  const paper = { left: pr.left, right: pr.right, top: pr.top, bottom: pr.bottom };
  const rows = [];
  for (const el of Array.from(page.querySelectorAll('*'))) {
    if (el.children.length > 0) continue;
    const tag = el.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'BR') continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    const text = (el.textContent || '').trim();
    if (!text && tag !== 'IMG' && tag !== 'SVG') continue;
    const ecs = getComputedStyle(el);
    const floating = ecs.position === 'absolute';
    const f = floating ? paper : box;
    const over = Math.max(f.left - r.left, r.right - f.right, f.top - r.top, r.bottom - f.bottom);
    if (over > 2) {
      rows.push({
        tag,
        cls: typeof el.className === 'string' ? el.className : el.className.baseVal,
        position: ecs.position,
        floating,
        overMm: Math.round((over / MM) * 10) / 10,
        rect: [r.left, r.top, r.right, r.bottom].map((v) => Math.round(v)),
        text: text.slice(0, 16),
      });
    }
  }
  frame.remove();
  return { pageCls: page.className, box: [box.left, box.top, box.right, box.bottom].map((v) => Math.round(v)), paper: [paper.left, paper.top, paper.right, paper.bottom].map((v) => Math.round(v)), rows };
})()
