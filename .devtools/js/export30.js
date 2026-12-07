// .devtools/js/export30.js —— 用 30 张的项目真跑三种导出，确认分批渲染等改动没打破导出
(async () => {
  const mod = await import('/src/core/lib/export/index.ts?t=' + Date.now());
  const db = await import('/src/core/lib/db/index.ts');
  const book = await import('/src/core/lib/book/store.ts');

  const projectId = 'seed-30-photos';
  const project = await db.ProjectRepository.get(projectId);
  const photos = await db.PhotoRepository.listByProject(projectId);
  const bookState = await book.readBook(projectId);
  const settings = project.exportSettings;
  const chapters = (bookState?.chapters ?? []).map((c) => ({
    id: c.id,
    title: c.title,
    note: c.note ?? '',
    photoIds: c.photoIds,
  }));

  const clicks = [];
  const realClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function patched() {
    clicks.push({ name: this.download || '(no name)' });
    return undefined;
  };
  const realCreate = URL.createObjectURL;
  URL.createObjectURL = function patched(blob) {
    clicks.push({ blob: blob.size });
    return realCreate.call(URL, blob);
  };

  const out = {};
  for (const kind of ['docx', 'pptx', 'pdf']) {
    const started = Date.now();
    try {
      const result =
        kind === 'docx'
          ? await mod.exportToDocx({ project, photos, settings })
          : kind === 'pptx'
            ? await mod.exportToPptx({ project, photos, settings })
            : await mod.exportToPdf({ project, photos, settings, chapters });
      out[kind] = {
        ms: Date.now() - started,
        ok: result.ok !== false,
        bytes: result.bytes ?? null,
        pages: result.report?.pageCount ?? null,
        fileName: result.fileName ?? null,
        failedReason: result.failedReason ?? null,
      };
    } catch (error) {
      out[kind] = { ms: Date.now() - started, error: String(error?.message ?? error) };
    }
  }

  HTMLAnchorElement.prototype.click = realClick;
  URL.createObjectURL = realCreate;
  return { out, clicks: clicks.slice(0, 8), chapters: chapters.length, photos: photos.length };
})();
