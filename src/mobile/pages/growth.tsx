// 摄影档案（手机版）。
//
// 电脑版把六块图表摊在两三栏里，横轴能同时看到月份和时段，适合坐在桌前看。
// 手机上一栏宽不到 400px，横着并排必然挤成细条，所以改成单列纵向卡片流：
// 一块卡片回答一个问题（拍了多少 / 什么时候拍 / 用什么拍 / 偏好什么参数），
// 手指往下滑就是一条完整的自我回顾。图表全部用 div 画，不引图表库——
// 六个块里只有柱子和占比条，装一个几百 KB 的库不划算。
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { ROUTES } from '@/core/config/app';
import { buildArchiveStats, formatHour, type Bucket } from '@/core/lib/archive/stats';
import { PhotoRepository } from '@/core/lib/db';
import type { Photo } from '@/core/types/domain';
import { MobileHeader, PageBottom } from '@/mobile/shell/app-frame';
import { Button, EmptyState, Spinner, useToast } from '@/mobile/ui';
import { Icon } from '@/mobile/ui/icons';
import { CardGroup, SectionTitle, StatCell } from '@/mobile/components/common';

/** 手机的六段：比 stats 里的四段更细，凌晨与清晨分开，才看得出是不是夜拍的人 */
const HOUR_SEGMENTS: Array<{ label: string; from: number; to: number }> = [
  { label: '凌晨', from: 0, to: 4 },
  { label: '清晨', from: 5, to: 8 },
  { label: '上午', from: 9, to: 11 },
  { label: '下午', from: 12, to: 17 },
  { label: '傍晚', from: 18, to: 20 },
  { label: '夜晚', from: 21, to: 23 },
];

export function GrowthPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const [photos, setPhotos] = useState<Photo[] | null>(null);

  const load = useCallback(async () => {
    try {
      setPhotos(await PhotoRepository.listAll());
    } catch (error) {
      toast('读不到照片', (error as Error).message, 'bad');
      setPhotos([]);
    }
  }, [toast]);

  useEffect(() => {
    void load();
    const listener = (): void => void load();
    window.addEventListener('ps:projects-changed', listener);
    return () => window.removeEventListener('ps:projects-changed', listener);
  }, [load]);

  const stats = useMemo(() => (photos ? buildArchiveStats(photos, 12) : null), [photos]);

  return (
    <>
      <MobileHeader large title="摄影档案" subtitle="这一年拍了什么，什么时候拍" back={false} />

      <main className="m-page-in">
        {!stats ? (
          <div className="flex justify-center py-16">
            <Spinner size={22} />
          </div>
        ) : stats.total === 0 ? (
          <EmptyState
            icon={<Icon.chart size={26} />}
            title="还没有可统计的照片"
            description="档案是由项目里的照片算出来的。先建一个项目、放几张进去。"
            action={
              <Button variant="primary" onClick={() => navigate(ROUTES.projects)}>
                去建项目
              </Button>
            }
          />
        ) : (
          <div className="flex flex-col gap-4 pt-1">
            <SectionTitle title="总览" hint={summaryOf(stats.total, stats.shootingDays, stats.selected)} />
            <CardGroup>
              <div className="grid grid-cols-2 gap-y-4 px-2 py-4">
                <StatCell label="照片" value={stats.total} />
                <StatCell label="已评分" value={stats.scored} />
                <StatCell label="拍摄天数" value={stats.shootingDays} />
                <StatCell label="已选片" value={stats.selected} tone="copper" />
                <StatCell
                  label="平均分"
                  value={stats.avgScore === null ? '—' : stats.avgScore.toFixed(1)}
                  hint={stats.scored === 0 ? '还没有评分' : undefined}
                />
                <StatCell
                  label="最高分"
                  value={stats.bestScore === null ? '—' : stats.bestScore.toFixed(1)}
                  tone="good"
                />
              </div>
            </CardGroup>

            <SectionTitle title="月度" hint={`近 12 个月 · 点柱子看当月张数`} />
            <CardGroup>
              <MonthChart months={stats.months} />
            </CardGroup>

            <SectionTitle
              title="时段"
              hint={stats.busiestHour === null ? '照片缺拍摄时间' : `最常拍在 ${formatHour(stats.busiestHour)}`}
            />
            <CardGroup>
              <HourChart hours={stats.hours} />
            </CardGroup>

            <SectionTitle title="器材" hint={stats.exifCount > 0 ? `${stats.exifCount} 张带 EXIF` : '照片里没有 EXIF'} />
            <CardGroup>
              {stats.bodies.length === 0 && stats.lenses.length === 0 ? (
                <EmptyNote text="机身和镜头信息来自 EXIF。导入时如果原图被压缩过，这部分通常是空的。" />
              ) : (
                <div className="px-4 py-3.5">
                  <BucketBlock title="机身" items={stats.bodies} total={stats.exifCount} empty="没有机身信息" />
                  <div className="h-4" />
                  <BucketBlock title="镜头" items={stats.lenses} total={stats.exifCount} empty="没有镜头信息" />
                </div>
              )}
            </CardGroup>

            <SectionTitle
              title="参数偏好"
              hint={stats.focalTop ? `最常用 ${stats.focalTop.name}` : '缺焦距信息'}
            />
            <CardGroup>
              <div className="px-4 py-3.5">
                <BucketBlock title="焦段" items={stats.focals} total={stats.exifCount} empty="没有焦距信息" />
                <div className="h-4" />
                <BucketBlock title="光圈" items={stats.apertures} total={stats.exifCount} empty="没有光圈信息" />
              </div>
            </CardGroup>

            <SectionTitle title="标签" hint={stats.tags.length > 0 ? `最常用的 ${stats.tags[0]?.name ?? ''}` : undefined} />
            <CardGroup>
              {stats.tags.length === 0 ? (
                <EmptyNote text="标签是生成文案时一起写出来的。还没写过，所以这里是空的。" />
              ) : (
                <TagCloud items={stats.tags} />
              )}
            </CardGroup>

            <p className="px-4 text-[12px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
              全部在这台设备上算出来，不联网、不花模型调用。删掉照片，数字跟着变。
            </p>
          </div>
        )}

        <PageBottom extra={8} />
      </main>
    </>
  );
}

/* ------------------------------------------------------------------ 一句话总结 */

function summaryOf(total: number, days: number, selected: number): string {
  if (total === 0) return '';
  const perDay = days > 0 ? (total / days).toFixed(1) : '—';
  return `平均每次 ${perDay} 张，选了 ${selected} 张`;
}

/* ------------------------------------------------------------------ 月度柱状 */

function MonthChart({ months }: { months: Array<{ key: string; label: string; count: number }> }) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const max = Math.max(1, ...months.map((item) => item.count));
  const open = months.find((item) => item.key === openKey) ?? null;
  // 12 个月每个月都要有位置，柱子本身可以很细，但不能让标签互相挤
  return (
    <div className="px-3 py-4">
      <div className="flex h-[104px] items-end gap-1">
        {months.map((item) => {
          const ratio = item.count / max;
          const active = item.key === openKey;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setOpenKey(active ? null : item.key)}
              aria-label={`${item.label} ${item.count} 张`}
              className="m-press flex min-w-0 flex-1 flex-col items-center justify-end self-stretch"
            >
              <span className="mb-1">
                {item.count > 0 && (
                  <span className="m-num text-[10px]" style={{ color: active ? 'var(--m-copper)' : 'var(--m-ink-3)' }}>
                    {item.count}
                  </span>
                )}
              </span>
              <span
                style={{
                  width: '100%',
                  maxWidth: 18,
                  height: Math.max(item.count > 0 ? 4 : 2, Math.round(ratio * 72)),
                  borderRadius: 4,
                  background: active ? 'var(--m-copper)' : item.count > 0 ? 'var(--m-copper-soft)' : 'var(--m-line)',
                }}
              />
            </button>
          );
        })}
      </div>
      <div className="mt-1.5 flex gap-1">
        {months.map((item) => (
          <span
            key={item.key}
            className="min-w-0 flex-1 truncate text-center text-[10px]"
            style={{ color: item.key === openKey ? 'var(--m-copper)' : 'var(--m-ink-3)' }}
          >
            {item.label}
          </span>
        ))}
      </div>
      <div className="mt-2.5 h-4 text-center text-[12px]" style={{ color: 'var(--m-ink-2)' }}>
        {open ? `${open.label}：${open.count} 张` : '点一根柱子看当月张数'}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ 时段分布 */

function HourChart({ hours }: { hours: number[] }) {
  const segments = useMemo(
    () =>
      HOUR_SEGMENTS.map((segment) => {
        let count = 0;
        for (let h = segment.from; h <= segment.to; h += 1) count += hours[h] ?? 0;
        return { ...segment, count };
      }),
    [hours],
  );
  const max = Math.max(1, ...segments.map((item) => item.count));
  const total = segments.reduce((sum, item) => sum + item.count, 0);

  if (total === 0) return <EmptyNote text="照片缺拍摄时间，画不出时段分布。" />;

  return (
    <div className="flex flex-col gap-2.5 px-4 py-4">
      {segments.map((segment) => (
        <div key={segment.label} className="flex items-center gap-2">
          <span className="w-9 shrink-0 text-[12px]" style={{ color: 'var(--m-ink-2)' }}>
            {segment.label}
          </span>
          <span
            className="relative min-w-0 flex-1 overflow-hidden"
            style={{ height: 8, borderRadius: 999, background: 'var(--m-surface-2)' }}
          >
            <span
              className="absolute inset-y-0 left-0 block"
              style={{
                width: `${(segment.count / max) * 100}%`,
                borderRadius: 999,
                background: 'var(--m-copper)',
                opacity: segment.count === 0 ? 0 : 0.9,
              }}
            />
          </span>
          <span className="m-num w-10 shrink-0 text-right text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
            {segment.count}
          </span>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ 名称 + 数量 + 占比条 */

function BucketBlock({
  title,
  items,
  total,
  empty,
}: {
  title: string;
  items: Bucket[];
  total: number;
  empty: string;
}) {
  const max = Math.max(1, ...items.map((item) => item.count));
  return (
    <div>
      <div className="mb-1.5 text-[12px]" style={{ color: 'var(--m-ink-3)' }}>
        {title}
      </div>
      {items.length === 0 ? (
        <p className="text-[12.5px]" style={{ color: 'var(--m-ink-3)' }}>
          {empty}
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {items.slice(0, 5).map((item) => {
            const share = total > 0 ? Math.round((item.count / total) * 100) : null;
            return (
              <div key={item.name} className="min-w-0">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="m-clamp-1 min-w-0 text-[13px]" style={{ color: 'var(--m-ink)' }}>
                    {item.name}
                  </span>
                  <span className="m-num shrink-0 text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
                    {item.count}
                    {share === null ? '' : ` · ${share}%`}
                  </span>
                </div>
                <span
                  className="mt-1 block overflow-hidden"
                  style={{ height: 4, borderRadius: 999, background: 'var(--m-surface-2)' }}
                >
                  <span
                    className="block h-full"
                    style={{
                      width: `${(item.count / max) * 100}%`,
                      borderRadius: 999,
                      background: 'var(--m-copper)',
                      opacity: 0.75,
                    }}
                  />
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ 标签云 */

function TagCloud({ items }: { items: Bucket[] }) {
  const max = Math.max(1, ...items.map((item) => item.count));
  const min = Math.min(...items.map((item) => item.count));
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2 px-4 py-4">
      {items.slice(0, 20).map((item) => {
        // 只有两级字号会显得假，按数量在 13–20px 之间连续插值更像真实的词云
        const t = max === min ? 0.5 : (item.count - min) / (max - min);
        return (
          <span
            key={item.name}
            className="m-clamp-1"
            style={{
              fontSize: 13 + Math.round(t * 7),
              color: t > 0.62 ? 'var(--m-copper)' : 'var(--m-ink-2)',
              fontWeight: t > 0.62 ? 600 : 400,
            }}
          >
            {item.name}
          </span>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ 空块说明 */

function EmptyNote({ text }: { text: string }) {
  return (
    <p className="px-4 py-5 text-[12.5px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
      {text}
    </p>
  );
}
