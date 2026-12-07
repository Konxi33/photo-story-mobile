// .devtools/js/pdf-report.js — 打印 PDF 导出的体检单，确认手机端也量到了真实数字
(async () => {
  const db = await import('/src/core/lib/db/index.ts');
  const t = Date.now();
  const exp = await import(`/src/core/lib/export/index.ts?t=${t}`);
  const projects = await db.ProjectRepository.list();
  const project = projects.find((p) => p.id === 'test-project-1') || projects[0];
  const photos = await db.PhotoRepository.listByProject(project.id);
  const realClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {};
  try {
    const result = await exp.exportToPdf({ project, photos, settings: { ...(project.exportSettings || {}) } });
    return {
      ok: result.ok,
      pages: result.report?.pageCount,
      sizeMm: result.report ? [result.report.pageWidthMm, result.report.pageHeightMm] : null,
      totals: result.report?.totals,
      localIssues: result.report?.localIssues?.map((i) => i.message),
      pageKinds: result.report?.pages?.map((p) => `${p.page}:${p.kind}:fill=${p.fill}:gap=${p.bottomGapMm}`),
    };
  } finally {
    HTMLAnchorElement.prototype.click = realClick;
  }
})()
