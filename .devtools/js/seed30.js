// .devtools/js/seed30.js —— 灌一个 30 张照片的项目（走 uploadOnePhoto，和真实导入同一条路径）
(async () => {
  const db = await import('/src/core/lib/db/index.ts');
  const upload = await import('/src/core/lib/upload/index.ts');
  const book = await import('/src/core/lib/book/store.ts');
  const { ProjectRepository, PhotoRepository } = db;

  const now = Date.now();
  const projectId = 'seed-30-photos';
  try {
    await ProjectRepository.delete(projectId);
  } catch {
    /* 没有就算了 */
  }

  await ProjectRepository.create({
    id: projectId,
    name: '三十张的测试本',
    createdAt: now - 86400000 * 2,
    updatedAt: now,
    exportSettings: {
      includeCover: true,
      includeOverview: true,
      includeAppendix: true,
      format: 'pdf',
      paper: 'a4',
      margin: 'normal',
      frame: 'none',
      editions: {},
    },
    schemaVersion: 1,
  });

  const makeJpeg = (index) =>
    new Promise((resolve) => {
      const canvas = document.createElement('canvas');
      canvas.width = 1200;
      canvas.height = 1600;
      const ctx = canvas.getContext('2d');
      const hue = (index * 37) % 360;
      const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
      grad.addColorStop(0, `hsl(${hue} 52% 74%)`);
      grad.addColorStop(0.62, `hsl(${(hue + 26) % 360} 44% 56%)`);
      grad.addColorStop(1, `hsl(${(hue + 58) % 360} 32% 26%)`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = 'rgba(255,250,236,0.9)';
      ctx.beginPath();
      ctx.arc(canvas.width * 0.7, canvas.height * 0.24, 46, 0, Math.PI * 2);
      ctx.fill();
      canvas.toBlob((blob) => resolve(blob), 'image/jpeg', 0.86);
    });

  const ids = [];
  for (let index = 0; index < 30; index += 1) {
    const blob = await makeJpeg(index);
    const file = new File([blob], `p${index + 1}.jpg`, { type: 'image/jpeg' });
    const photo = await upload.uploadOnePhoto(file, projectId);
    const failed = index % 7 === 3;
    await PhotoRepository.update(photo.id, {
      status: failed ? 'failed' : 'success',
      selected: index % 3 === 0,
      analysis: failed
        ? undefined
        : {
            title: `试片 ${index + 1}`,
            story: `这是第 ${index + 1} 张测试照片的故事占位文字，用来检查列表排版与导出是否正常。`,
            tags: ['测试', '占位'],
            mood: '平静',
            colorGrade: '暖调',
            score: { overall: 60 + (index % 35), breakdown: { composition: 70, lighting: 72, color: 68, subject: 65, timing: 60, technique: 74 } },
          },
      error: failed
        ? { code: 'AI_TIMEOUT', message: '模型超时', retryable: true, attempts: 1, at: Date.now() }
        : undefined,
      updatedAt: Date.now(),
    });
    ids.push(photo.id);
  }

  await book.writeBook({
    projectId,
    chapters: [
      { id: 'ch-1', title: '一、前半', note: '', photoIds: ids.slice(0, 12) },
      { id: 'ch-2', title: '二、后半', note: '', photoIds: ids.slice(12, 24) },
    ],
    updatedAt: Date.now(),
  });

  localStorage.setItem('ps:last-project', projectId);
  return { ok: true, projectId, photos: ids.length };
})();
