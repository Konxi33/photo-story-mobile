// .devtools/js/measure-check.js — 直接调 measureAlbumPages，确认绝对定位页码不再算压边
(async () => {
  const db = await import('/src/core/lib/db/index.ts');
  const exp = await import('/src/core/lib/export/pdf.ts');
  const measure = await import('/src/core/lib/export/pdf-measure.ts?t=' + Date.now());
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

  const measured = measure.measureAlbumPages(doc);
  frame.remove();
  return {
    pageCount: measured.pageCount,
    pages: measured.pages.map((p) => ({
      kind: p.kind,
      fill: Math.round(p.fill * 100) / 100,
      gap: p.bottomGapMm,
      outside: p.outside,
      overflowMm: p.overflowMm,
      overlaps: p.overlaps,
    })),
  };
})()
