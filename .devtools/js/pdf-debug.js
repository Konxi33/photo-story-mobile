(async () => {
  const db = await import('/src/core/lib/db/index.ts');
  const exp = await import('/src/core/lib/export/index.ts');
  const { ProjectRepository, PhotoRepository } = db;
  const project = (await ProjectRepository.list()).find(p => p.id === 'test-project-1');
  const photos = await PhotoRepository.listByProject(project.id);
  const settings = { ...(project.exportSettings || {}) };
  const clicks = [];
  const real = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function(){ clicks.push({name:this.download, href:String(this.href).slice(0,26)}); };

  // 直接看 buildAlbumHtml 里有几页
  const pdfMod = await import('/src/core/lib/export/pdf.ts');
  let pageCount = -1;
  try {
    const html = await pdfMod.buildAlbumHtml({ project, photos, settings, onProgress: () => {} });
    pageCount = (html.match(/class="page/g) || []).length;
  } catch (e) { pageCount = 'ERR ' + e.message; }

  const stages = [];
  const r = await exp.exportToPdf({ project, photos, settings, onStage: (s,m) => stages.push(s + ':' + m), onProgress: (d,t) => stages.push('p' + d + '/' + t) });
  HTMLAnchorElement.prototype.click = real;
  return { pageCount, result: r, stages: stages.slice(0, 8), clicks };
})()
