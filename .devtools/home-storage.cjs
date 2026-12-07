const fs = require('fs');
const p = 'src/mobile/pages/home.tsx';
let s = fs.readFileSync(p, 'utf8');

// 1) 存储告警常量 + import
s = s.replace(
"import { useAssetUrl } from '@/mobile/support/asset-url';",
"import { useAssetUrl } from '@/mobile/support/asset-url';\n\n/** 占用超过配额的这个比例就提醒一次；手机备份/导出时会临时翻倍，留早了反而烦 */\nconst STORAGE_WARN_RATIO = 0.85;");

// 2) 计算告警
s = s.replace(
"  const totalPhotoCount = projects.reduce((sum, item) => sum + item.photoCount, 0);",
"  const totalPhotoCount = projects.reduce((sum, item) => sum + item.photoCount, 0);");

s = s.replace(
`  const totalWritten = projects.reduce((sum, item) => sum + item.successCount, 0);`,
`  const totalWritten = projects.reduce((sum, item) => sum + item.successCount, 0);
  // 空间告警只在真的接近上限时出现：手机一旦写满，连数据库都打不开
  const usedRatio = usage && usage.quota > 0 ? usage.usage / usage.quota : 0;
  const lowStorage = usedRatio >= STORAGE_WARN_RATIO;`);

// 3) 在「继续上次」之后插入告警条
s = s.replace(
`            <div className="mt-5">
              <SectionTitle title="开始" hint="最常用的四件事" />`,
`            {lowStorage && (
              <div className="mt-3 px-4">
                <button
                  type="button"
                  onClick={() => navigate(ROUTES.storage)}
                  className="m-press flex w-full items-start gap-2.5 p-3 text-left"
                  style={{
                    background: 'var(--m-warn-a16)',
                    border: '1px solid var(--m-warn)',
                    borderRadius: 'var(--m-r-sm)',
                  }}
                >
                  <span className="mt-0.5 shrink-0" style={{ color: 'var(--m-warn)' }}>
                    <Icon.warning size={17} />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[13px] font-medium" style={{ color: 'var(--m-ink)' }}>
                      存储快满了（已用 {Math.round(usedRatio * 100)}%）
                    </span>
                    <span className="mt-0.5 block text-[11.5px] leading-snug" style={{ color: 'var(--m-ink-2)' }}>
                      手机写满之后连项目都打不开。点这里清回收站、清残留图片。
                    </span>
                  </span>
                </button>
              </div>
            )}

            <div className="mt-5">
              <SectionTitle title="开始" hint="最常用的四件事" />`);

fs.writeFileSync(p, s, 'utf8');
console.log('done');
