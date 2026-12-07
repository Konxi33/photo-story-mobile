// .devtools/js/docx-report.js —— 打印 docx 体检报告
(async () => {
  const mod = await import('/src/core/lib/export/index.ts?t=' + Date.now());
  const db = await import('/src/core/lib/db/index.ts');
  const project = await db.ProjectRepository.get('seed-30-photos');
  const photos = await db.PhotoRepository.listByProject('seed-30-photos');
  const orig = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {};
  const r = await mod.exportToDocx({ project, photos, settings: project.exportSettings });
  HTMLAnchorElement.prototype.click = orig;
  return {
    pageCount: r?.report?.pageCount,
    pages: (r?.report?.pages ?? []).length,
    kinds: (r?.report?.pages ?? []).map((p) => p.kind + (p.note ? ':' + p.note : '')).slice(0, 40),
    totals: r?.report?.totals ?? null,
    issues: (r?.report?.localIssues ?? []).map((i) => i.message),
  };
})();
