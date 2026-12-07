(async () => {
  const db = await import('/src/core/lib/db/index.ts');
  const pdfMod = await import('/src/core/lib/export/pdf.ts');
  const { ProjectRepository, PhotoRepository } = db;
  const project = (await ProjectRepository.list()).find(p => p.id === 'test-project-1');
  const photos = await PhotoRepository.listByProject(project.id);
  const html = await pdfMod.buildAlbumHtml({ project, photos, settings: { ...(project.exportSettings||{}) }, onProgress: () => {} });
  const idx = html.indexOf('<section');
  return { snippet: html.slice(idx, idx + 300), sections: (html.match(/<section/g)||[]).length };
})()
