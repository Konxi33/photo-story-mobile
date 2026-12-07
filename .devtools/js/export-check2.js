// .devtools/js/export-check2.js —— 三格式各跑一次，记录结果
(async () => {
  const mod = await import('/src/core/lib/export/index.ts?t=' + Date.now());
  const db = await import('/src/core/lib/db/index.ts');
  const projectId = 'seed-30-photos';
  const project = await db.ProjectRepository.get(projectId);
  const photos = await db.PhotoRepository.listByProject(projectId);
  const clicks = [];
  const proto = HTMLAnchorElement.prototype;
  const orig = proto.click;
  proto.click = function () {
    clicks.push({ name: this.download, href: String(this.href).slice(0, 20) });
    return undefined;
  };
  const out = [];
  const runs = [
    ['docx', () => mod.exportToDocx({ project, photos, settings: project.exportSettings })],
    ['pptx', () => mod.exportToPptx({ project, photos, settings: project.exportSettings })],
    ['pdf', () => mod.exportToPdf({ project, photos, settings: project.exportSettings })],
  ];
  for (const [name, run] of runs) {
    const t0 = performance.now();
    try {
      const r = await run();
      out.push({
        name,
        ms: Math.round(performance.now() - t0),
        ok: r?.ok !== false,
        bytes: r?.bytes ?? null,
        fileName: r?.fileName ?? null,
        pages: r?.report?.pageCount ?? null,
        issues: r?.report?.localIssues?.length ?? null,
      });
    } catch (e) {
      out.push({ name, ms: Math.round(performance.now() - t0), ok: false, error: String(e?.message), stack: String(e?.stack || '').split('\n')[1] });
    }
  }
  proto.click = orig;
  return { photos: photos.length, out, clicks };
})();
