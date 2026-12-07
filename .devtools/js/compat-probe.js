(async () => {
  const mod = await import('/src/mobile/support/compat.ts?t=' + Date.now());
  const result = mod.runCompatChecks();
  return JSON.stringify({
    facts: result.facts,
    items: result.items.map((i) => ({ id: i.id, level: i.level, detail: i.detail })),
    summary: mod.summarizeChecks(result.items),
  });
})()
