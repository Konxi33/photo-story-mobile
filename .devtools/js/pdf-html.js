(async () => {
  const db = await import('/src/core/lib/db/index.ts');
  const pdfMod = await import('/src/core/lib/export/pdf.ts');
  const { ProjectRepository, PhotoRepository } = db;
  const project = (await ProjectRepository.list()).find(p => p.id === 'test-project-1');
  const photos = await PhotoRepository.listByProject(project.id);
  const settings = { ...(project.exportSettings || {}) };
  const html = await pdfMod.buildAlbumHtml({ project, photos, settings, onProgress: () => {} });
  return { len: html.length, head: html.slice(0, 600), hasSection: html.includes('<section'), pageTokens: (html.match(/class="[^"]*\bpage\b[^"]*"/g) || []).slice(0,6) };
})()
