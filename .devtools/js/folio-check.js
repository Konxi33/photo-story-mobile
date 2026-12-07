// .devtools/js/folio-check.js — 页码到底摆在哪儿、为什么被判成压出页边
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
  const page = doc.querySelector('section.pg');
  const pr = page.getBoundingClientRect();
  const pcs = getComputedStyle(page);
  const folio = page.querySelector('.pg-folio');
  const out = {
    pageRect: [pr.left, pr.top, pr.right, pr.bottom].map((v) => Math.round(v)),
    pagePosition: pcs.position,
    pagePaddingBottom: pcs.paddingBottom,
    hasFolio: Boolean(folio),
  };
  if (folio) {
    const fr = folio.getBoundingClientRect();
    const fcs = getComputedStyle(folio);
    out.folio = {
      rect: [fr.left, fr.top, fr.right, fr.bottom].map((v) => Math.round(v)),
      position: fcs.position,
      bottomCss: fcs.bottom,
      overBottomMm: Math.round(((fr.bottom - (pr.bottom - parseFloat(pcs.paddingBottom))) / MM) * 10) / 10,
      overPaperMm: Math.round(((fr.bottom - pr.bottom) / MM) * 10) / 10,
    };
  }
  frame.remove();
  return out;
})()
