(async () => {
  const t = Date.now();
  const mod = await import('/src/core/lib/backup-all.ts?t=' + t);
  const out = [];
  const stages = [];
  const res = await mod.exportFullBackup((p) => stages.push(p.stage + ':' + p.done + '/' + p.total));
  out.push('export=' + (res ? `ok ${res.projectCount}p ${res.photoCount}ph ${res.blob.size}B ${res.fileName}` : 'null'));
  out.push('stages=' + stages.slice(0, 6).join(','));
  if (res) {
    const file = new File([res.blob], res.fileName, { type: 'application/zip' });
    const peek = await mod.peekFullBackup(file);
    out.push('peek=' + JSON.stringify(peek));
    const before = await (await import('/src/core/lib/db/repository.ts?t=' + t)).ProjectRepository.list();
    const imp = await mod.importFullBackup(file, (p) => {});
    out.push('import=' + JSON.stringify(imp));
    const after = await (await import('/src/core/lib/db/repository.ts?t=' + t)).ProjectRepository.list();
    out.push('projects ' + before.length + ' -> ' + after.length);
    const fresh = after.filter(p => !before.some(b => b.id === p.id));
    out.push('newProjects=' + fresh.map(p => p.name + '/' + p.photoCount).join(', '));
    const PR = (await import('/src/core/lib/db/repository.ts?t=' + t)).ProjectRepository;
    for (const p of fresh) await PR.delete(p.id);
    out.push('cleaned=' + fresh.length);
  }
  return out.join('\n');
})()
