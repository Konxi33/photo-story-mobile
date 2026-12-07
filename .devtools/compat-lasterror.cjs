const fs = require('fs');
const p = 'src/mobile/pages/compat.tsx';
let s = fs.readFileSync(p, 'utf8');

// import
s = s.replace("import { runCompatChecks, summarizeChecks, type CheckItem, type CheckLevel } from '@/mobile/support/compat';",
"import { clearLastError, readLastError, type ErrorRecord } from '@/mobile/shell/error-boundary';\nimport { runCompatChecks, summarizeChecks, type CheckItem, type CheckLevel } from '@/mobile/support/compat';");

// state
s = s.replace(`  const summaryStyle = LEVEL_STYLE[summary.level];`,
`  // 上一次崩溃留下的记录：用户来反馈时这就是唯一的线索
  const [lastError, setLastError] = useState<ErrorRecord | null>(() => readLastError());

  const summaryStyle = LEVEL_STYLE[summary.level];`);

// 在「逐项检查」之后插入「上次的异常」卡
s = s.replace(`        <div className="flex gap-2.5 px-4 pt-1">
          <Button variant="quiet" block onClick={() => setTick((n) => n + 1)}>`,
`        {lastError && (
          <CardGroup title="上次的异常">
            <div className="px-4 py-3.5">
              <p className="text-[13px] leading-[1.6]" style={{ color: 'var(--m-ink)' }}>
                {lastError.message}
              </p>
              <p className="mt-1.5 text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
                {lastError.where} · {describeWhen(lastError.at)} · {lastError.version}
              </p>
              <div className="mt-3 flex gap-2">
                <Button
                  size="sm"
                  variant="quiet"
                  onClick={() => {
                    clearLastError();
                    setLastError(null);
                    toast('已清掉这条记录', undefined, 'good');
                  }}
                >
                  清掉
                </Button>
                <Button
                  size="sm"
                  onClick={async () => {
                    const text = [lastError.message, lastError.stack ?? '', lastError.where, lastError.ua].join('\\n');
                    try {
                      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
                      else {
                        const area = document.createElement('textarea');
                        area.value = text;
                        area.style.cssText = 'position:fixed;left:-9999px';
                        document.body.appendChild(area);
                        area.select();
                        document.execCommand('copy');
                        document.body.removeChild(area);
                      }
                      toast('已复制', '发给我就能定位到问题', 'good');
                    } catch {
                      toast('复制失败', '截图这一页也行', 'bad');
                    }
                  }}
                >
                  复制详情
                </Button>
              </div>
            </div>
          </CardGroup>
        )}

        <div className="flex gap-2.5 px-4 pt-1">
          <Button variant="quiet" block onClick={() => setTick((n) => n + 1)}>`);

// 辅助函数追加到文件末尾
s += `
/** 把时间戳说成「几小时前」这类人话；不用相对时间库，自己算 */
function describeWhen(at: number): string {
  const diff = Date.now() - at;
  if (!Number.isFinite(diff) || diff < 0) return '刚刚';
  const minutes = Math.round(diff / 60000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return minutes + ' 分钟前';
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours + ' 小时前';
  const days = Math.round(hours / 24);
  return days + ' 天前';
}
`;
fs.writeFileSync(p, s, 'utf8');
console.log('ok');
