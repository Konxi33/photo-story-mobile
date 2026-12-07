// .devtools/js/pptx-debug.js —— 抓 PPT 导出的完整堆栈
(async () => {
  const mod = await import('/src/core/lib/export/index.ts?t=' + Date.now());
  const db = await import('/src/core/lib/db/index.ts');
  const projectId = 'seed-30-photos';
  const project = await db.ProjectRepository.get(projectId);
  const photos = await db.PhotoRepository.listByProject(projectId);
  try {
    const result = await mod.exportToPptx({ project, photos, settings: project.exportSettings });
    return { ok: true, result: { bytes: result.bytes, fileName: result.fileName } };
  } catch (error) {
    return { ok: false, message: String(error?.message), stack: String(error?.stack ?? '').split('\n').slice(0, 8) };
  }
})();
