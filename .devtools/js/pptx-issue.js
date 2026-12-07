// .devtools/js/pptx-issue.js —— 打印 PPT 体检报告里的问题
(async () => {
  const mod = await import('/src/core/lib/export/index.ts?t=' + Date.now());
  const db = await import('/src/core/lib/db/index.ts');
  const project = await db.ProjectRepository.get('seed-30-photos');
  const photos = await db.PhotoRepository.listByProject('seed-30-photos');
  const orig = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {};
  const r = await mod.exportToPptx({ project, photos, settings: project.exportSettings });
  HTMLAnchorElement.prototype.click = orig;
  return {
    keys: Object.keys(r || {}),
    report: r?.report ?? null,
  };
})();
