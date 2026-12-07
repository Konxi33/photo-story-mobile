// 在真实浏览器里把三种导出各跑一遍，只看「能不能真的产出字节」。
// 不下载文件：把 <a download> 的点击拦掉，只记录 blob 大小。
(async () => {
  const db = await import('/src/core/lib/db/index.ts');
  const exp = await import('/src/core/lib/export/index.ts');
  const { ProjectRepository, PhotoRepository } = db;

  const projects = await ProjectRepository.list();
  const project = projects.find((p) => p.id === 'test-project-1') || projects[0];
  if (!project) return { error: '没有项目' };
  const photos = await PhotoRepository.listByProject(project.id);

  // 拦掉真实下载
  const clicks = [];
  const realClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    clicks.push({ href: String(this.href).slice(0, 40), name: this.download });
  };

  const settings = { ...(project.exportSettings || {}) };
  const out = {};
  const time = async (label, fn) => {
    const t0 = Date.now();
    try {
      const r = await fn();
      out[label] = { ok: true, ms: Date.now() - t0, bytes: r.bytes, fileName: r.fileName, pages: r.report?.pageCount };
    } catch (e) {
      out[label] = { ok: false, ms: Date.now() - t0, error: String(e && e.message ? e.message : e) };
    }
  };

  await time('docx', () => exp.exportToDocx({ project, photos, settings }));
  await time('pptx', () => exp.exportToPptx({ project, photos, settings }));
  await time('pdf', () => exp.exportToPdf({ project, photos, settings }));

  HTMLAnchorElement.prototype.click = realClick;
  return { project: project.name, photoCount: photos.length, out, clicks };
})()
