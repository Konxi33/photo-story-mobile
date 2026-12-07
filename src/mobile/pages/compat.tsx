// 兼容性自检页。
//
// 这一页的读者通常是「手机出了点怪问题想找人问」的人，所以不做花活：
// 上面一句结论（能不能正常用），中间这台机器是谁（机型/安卓/内核/厂商），
// 下面一项一项的检查结果，不过关的直接写「怎么补救」。
//
// 最后一段是「复制诊断信息」——出问题时把这个贴给我，比截图描述准得多。
import { useMemo, useState } from 'react';

import { MobileHeader, PageBottom } from '@/mobile/shell/app-frame';
import { Button, SettingRow, useToast } from '@/mobile/ui';
import { Icon } from '@/mobile/ui/icons';
import { CardGroup } from '@/mobile/components/common';
import {
  runCompatChecks,
  summarizeChecks,
  type CheckItem,
  type CheckLevel,
} from '@/mobile/support/compat';
import { APP_VERSION_LABEL } from '@/core/config/app';
import { clearLastError, readLastError, type ErrorRecord } from '@/mobile/shell/error-boundary';

const LEVEL_STYLE: Record<CheckLevel, { dot: string; bg: string }> = {
  ok: { dot: 'var(--m-good)', bg: 'var(--m-good-a14)' },
  warn: { dot: 'var(--m-warn)', bg: 'var(--m-warn-a16)' },
  bad: { dot: 'var(--m-bad)', bg: 'var(--m-bad-a14)' },
};

const LEVEL_TEXT: Record<CheckLevel, string> = {
  ok: '正常',
  warn: '兼容',
  bad: '有问题',
};

function CheckRow({ item, last }: { item: CheckItem; last?: boolean }) {
  const style = LEVEL_STYLE[item.level];
  return (
    <div
      className="px-4 py-3.5"
      style={last ? undefined : { borderBottom: '1px solid var(--m-line)' }}
    >
      <div className="flex items-start gap-2.5">
        <span
          className="mt-[5px] h-2 w-2 shrink-0 rounded-full"
          style={{ background: style.dot }}
          aria-hidden
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 text-[14px]" style={{ color: 'var(--m-ink)' }}>
              {item.label}
            </span>
            <span
              className="shrink-0 rounded-full px-2 py-[2px] text-[10.5px]"
              style={{ background: style.bg, color: style.dot }}
            >
              {LEVEL_TEXT[item.level]}
            </span>
          </div>
          <p className="mt-1 break-words text-[12px] leading-[1.6]" style={{ color: 'var(--m-ink-2)' }}>
            {item.detail}
          </p>
          {item.fix ? (
            <p
              className="mt-1.5 rounded-[var(--m-r-sm)] px-2.5 py-2 text-[11.5px] leading-[1.65]"
              style={{ background: style.bg, color: 'var(--m-ink-2)' }}
            >
              {item.fix}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function CompatPage() {
  const toast = useToast();
  const [tick, setTick] = useState(0);

  // tick 变化 = 用户点了「重新检查」，重跑一遍全部探针
  const result = useMemo(() => {
    void tick;
    return runCompatChecks();
  }, [tick]);

  const summary = useMemo(() => summarizeChecks(result.items), [result.items]);
  const { facts } = result;

  const copyReport = async (): Promise<void> => {
    const lines: string[] = [
      `照片故事 ${APP_VERSION_LABEL} 兼容性诊断`,
      `机型：${facts.vendor} ${facts.model}`,
      `安卓：${facts.androidVersion || '未知'}`,
      `内核：${facts.chromeVersion ? `Chromium ${facts.chromeVersion}` : '未知'}`,
      `屏幕：${facts.width}×${facts.height} @${facts.dpr}x`,
      `环境：${facts.native ? '安卓 App' : '浏览器'}`,
      '',
    ];
    for (const item of result.items) {
      lines.push(`[${LEVEL_TEXT[item.level]}] ${item.label}：${item.detail}`);
    }
    lines.push('');
    lines.push(`UA：${facts.ua}`);
    const text = lines.join('\n');
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement('textarea');
        area.value = text;
        area.style.cssText = 'position:fixed;left:-9999px';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        document.body.removeChild(area);
      }
      toast('诊断信息已复制', '粘到聊天里发给我就行', 'good');
    } catch {
      toast('复制失败', '可以截图这一页给我', 'bad');
    }
  };

  // 上一次崩溃留下的记录：用户来反馈时这就是唯一的线索
  const [lastError, setLastError] = useState<ErrorRecord | null>(() => readLastError());

  const summaryStyle = LEVEL_STYLE[summary.level];

  return (
    <>
      <MobileHeader back title="兼容性自检" subtitle="这台手机能不能正常用" />

      <main className="m-page-in">
        <div className="px-4">
          <div className="m-card" style={{ background: summaryStyle.bg, padding: 18 }}>
            <div className="flex items-center gap-3">
              <span
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
                style={{ background: summaryStyle.dot, color: '#fff' }}
              >
                <Icon.check size={20} />
              </span>
              <div className="min-w-0">
                <p className="text-[15px] font-medium" style={{ color: 'var(--m-ink)' }}>
                  {summary.text}
                </p>
                <p className="mt-0.5 text-[12px]" style={{ color: 'var(--m-ink-2)' }}>
                  {facts.vendor} · 安卓 {facts.androidVersion || '?'} · Chromium{' '}
                  {facts.chromeVersion || '?'}
                </p>
              </div>
            </div>
          </div>
        </div>

        <CardGroup title="这台机器">
          <SettingRow
            title="机型"
            control={
              <span className="m-num text-[13px] text-right" style={{ color: 'var(--m-ink-2)' }}>
                {facts.model}
              </span>
            }
          />
          <SettingRow
            title="厂商"
            control={
              <span className="text-[13px]" style={{ color: 'var(--m-ink-2)' }}>
                {facts.vendor}
              </span>
            }
          />
          <SettingRow
            title="安卓版本"
            control={
              <span className="m-num text-[13px]" style={{ color: 'var(--m-ink-2)' }}>
                {facts.androidVersion || '未知'}
              </span>
            }
          />
          <SettingRow
            title="系统内核"
            control={
              <span className="m-num text-[13px]" style={{ color: 'var(--m-ink-2)' }}>
                {facts.chromeVersion ? `Chromium ${facts.chromeVersion}` : '未知'}
              </span>
            }
          />
          <SettingRow
            title="屏幕"
            control={
              <span className="m-num text-[13px]" style={{ color: 'var(--m-ink-2)' }}>
                {facts.width}×{facts.height} @{facts.dpr}x
              </span>
            }
          />
          <SettingRow
            title="运行环境"
            last
            control={
              <span className="text-[13px]" style={{ color: 'var(--m-ink-2)' }}>
                {facts.native ? '安卓 App' : '浏览器'}
              </span>
            }
          />
        </CardGroup>

        <CardGroup title="逐项检查">
          {result.items.map((item, index) => (
            <CheckRow key={item.id} item={item} last={index === result.items.length - 1} />
          ))}
        </CardGroup>

        {lastError && (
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
                    const text = [lastError.message, lastError.stack ?? '', lastError.where, lastError.ua].join('\n');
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
          <Button variant="quiet" block onClick={() => setTick((n) => n + 1)}>
            重新检查
          </Button>
          <Button block onClick={() => void copyReport()}>
            复制诊断信息
          </Button>
        </div>

        <p className="px-5 pt-4 text-[11.5px] leading-[1.7]" style={{ color: 'var(--m-ink-3)' }}>
          安卓版本只决定「能不能装」，真正决定界面顺不顺的是系统 WebView 有多新。如果这一页提示内核太旧，
          到应用商店搜「Android System WebView」更新一下，再回来点「重新检查」。
        </p>
      </main>

      <PageBottom />
    </>
  );
}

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
