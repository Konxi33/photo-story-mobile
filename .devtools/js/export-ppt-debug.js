(async () => {
  const db = await import('/src/core/lib/db/index.ts');
  const exp = await import('/src/core/lib/export/index.ts');
  const { ProjectRepository, PhotoRepository } = db;
  const project = (await ProjectRepository.list()).find(p => p.id === 'test-project-1');
  const photos = await PhotoRepository.listByProject(project.id);
  const out = {};
  try {
    const r = await exp.exportToPptx({ project, photos, settings: project.exportSettings });
    out.pptx = { ok: true, bytes: r.bytes };
  } catch (e) {
    out.pptx = { message: e.message, stack: String(e.stack).split('\n').slice(0, 14) };
  }
  const clicks = [];
  const real = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function(){ clicks.push({name:this.download, href:String(this.href).slice(0,30)}); };
  try {
    const r = await exp.exportToPdf({ project, photos, settings: project.exportSettings });
    out.pdf = { keys: Object.keys(r), r };
  } catch (e) { out.pdf = { message: e.message, stack: String(e.stack).split('\n').slice(0,10) }; }
  HTMLAnchorElement.prototype.click = real;
  out.clicks = clicks;
  return out;
})()
