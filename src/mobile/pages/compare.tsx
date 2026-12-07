// 选片擂台（手机版）。
//
// 电脑版打的是完整淘汰赛：n 张照片两两配对、逐轮收敛，最后排出一份名次。
// 好处是结论可靠，坏处是场次是 n(n-1)/2——放 30 张就是 435 场，手机上没人会点完。
// 所以手机版换成「随机配对、打 n×3 场就停」：每场只决定两个里更喜欢哪个，
// 单场几秒，三四十场十分钟内能打完；排名按胜场数算，够用来挑封面。
// 赛况全在内存里，只有最后两步（设封面、标选片）才写数据库。
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { ROUTES } from '@/core/config/app';
import { PhotoRepository, ProjectRepository } from '@/core/lib/db';
import type { Photo, ProjectSummary } from '@/core/types/domain';
import { MobileHeader, PageBottom } from '@/mobile/shell/app-frame';
import { useMobileBack } from '@/mobile/shell/use-mobile-back';
import {
  Button,
  EmptyState,
  Progress,
  SelectSheet,
  Sheet,
  Spinner,
  useToast,
} from '@/mobile/ui';
import { Icon } from '@/mobile/ui/icons';
import { SectionTitle } from '@/mobile/components/common';
import { tapFeedback } from '@/mobile/platform/native';
import { useAssetUrl } from '@/mobile/support/asset-url';

/** 每人要打的场次倍数：n×3 是「每张照片大约被看见三次」的下限，再多就点不完了 */
const ROUNDS_PER_PHOTO = 3;

interface Duel {
  a: string;
  b: string;
}

interface Result {
  photo: Photo;
  wins: number;
  seen: number;
}

export function ComparePage() {
  const navigate = useNavigate();
  const toast = useToast();

  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [projectId, setProjectId] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [photos, setPhotos] = useState<Photo[] | null>(null);

  const [queue, setQueue] = useState<Duel[]>([]);
  const [cursor, setCursor] = useState(0);
  const [wins, setWins] = useState<Record<string, number>>({});
  const [seen, setSeen] = useState<Record<string, number>>({});

  // 选片器开着的时候返回先关它
  useMobileBack(() => {
    if (pickerOpen) {
      setPickerOpen(false);
      return true;
    }
    return false;
  }, pickerOpen);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const project = projects?.find((item) => item.id === projectId);

  useEffect(() => {
    void (async () => {
      try {
        const list = await ProjectRepository.list();
        setProjects(list);
        setProjectId((current) => current || list[0]?.id || '');
      } catch (error) {
        toast('读不到项目', (error as Error).message, 'bad');
        setProjects([]);
      }
    })();
  }, [toast]);

  useEffect(() => {
    if (!projectId) {
      setPhotos([]);
      return;
    }
    let cancelled = false;
    setPhotos(null);
    void (async () => {
      try {
        const all = await PhotoRepository.listByProject(projectId);
        if (cancelled) return;
        // 只拿写完文案的：连标题都没有的照片，排出来也认不出是谁
        setPhotos(all.filter((item) => item.status === 'success' && item.analysis));
      } catch (error) {
        if (cancelled) return;
        toast('读不到这个项目的照片', (error as Error).message, 'bad');
        setPhotos([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId, toast]);

  const reset = useCallback(() => {
    setQueue([]);
    setCursor(0);
    setWins({});
    setSeen({});
    setDone(false);
  }, []);

  const start = useCallback(() => {
    if (!photos || photos.length < 2) return;
    setQueue(buildDuels(photos.map((item) => item.id), photos.length * ROUNDS_PER_PHOTO));
    setCursor(0);
    setWins({});
    setSeen({});
    setDone(false);
  }, [photos]);

  const current = queue[cursor];
  const a = photos?.find((item) => item.id === current?.a);
  const b = photos?.find((item) => item.id === current?.b);

  const choose = useCallback(
    (winnerId: string) => {
      if (!current) return;
      void tapFeedback();
      setWins((prev) => ({ ...prev, [winnerId]: (prev[winnerId] ?? 0) + 1 }));
      setSeen((prev) => ({
        ...prev,
        [current.a]: (prev[current.a] ?? 0) + 1,
        [current.b]: (prev[current.b] ?? 0) + 1,
      }));
      if (cursor + 1 >= queue.length) {
        setDone(true);
      } else {
        setCursor(cursor + 1);
      }
    },
    [current, cursor, queue.length],
  );

  // 名次：胜场数优先；同胜场比胜率（打得少但都赢的排前面），再同就用片序
  const ranking = useMemo<Result[]>(() => {
    if (!photos) return [];
    return photos
      .map((photo) => ({ photo, wins: wins[photo.id] ?? 0, seen: seen[photo.id] ?? 0 }))
      .sort((x, y) => {
        if (y.wins !== x.wins) return y.wins - x.wins;
        const rx = x.seen > 0 ? x.wins / x.seen : 0;
        const ry = y.seen > 0 ? y.wins / y.seen : 0;
        if (ry !== rx) return ry - rx;
        return x.photo.order - y.photo.order;
      });
  }, [photos, seen, wins]);

  const champions = ranking.slice(0, 3);
  const total = queue.length;

  const applyCover = useCallback(async () => {
    const first = ranking[0];
    if (!first || !projectId) return;
    setBusy(true);
    try {
      await ProjectRepository.update(projectId, { coverPhotoId: first.photo.id });
      toast('封面已换成第一名', first.photo.analysis?.title ?? first.photo.fileName, 'good');
    } catch (error) {
      toast('设置封面失败', (error as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }, [projectId, ranking, toast]);

  const applySelected = useCallback(async () => {
    if (champions.length === 0) return;
    setBusy(true);
    try {
      await PhotoRepository.updateMany(
        champions.map((item) => item.photo.id),
        { selected: true },
      );
      window.dispatchEvent(new Event('ps:projects-changed'));
      toast('前三名已标记为选片', `共 ${champions.length} 张`, 'good');
    } catch (error) {
      toast('标记失败', (error as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }, [champions, toast]);

  return (
    <>
      <MobileHeader
        large
        title="选片擂台"
        subtitle="两张里挑一张，挑到分数出来为止"
        back
        actions={
          ranking.length > 0 ? (
            <Button
              size="sm"
              variant="ghost"
              icon={<Icon.refresh size={17} />}
              onClick={() => {
                reset();
                start();
              }}
            >
              重打
            </Button>
          ) : undefined
        }
      />

      <main className="m-page-in">
        <button
          type="button"
          onClick={() => setPickerOpen(true)}
          disabled={projects !== null && projects.length === 0}
          className="m-press mx-4 mt-3 flex w-[calc(100%-2rem)] items-center gap-2 px-3.5 py-3 text-left disabled:opacity-40"
          style={{
            background: 'var(--m-surface)',
            border: '1px solid var(--m-line)',
            borderRadius: 'var(--m-r-sm)',
          }}
        >
          <span className="min-w-0 flex-1">
            <span className="block text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
              项目
            </span>
            <span className="mt-0.5 block truncate text-[14.5px] font-medium" style={{ color: 'var(--m-ink)' }}>
              {project?.name ?? (projects === null ? '读取中…' : '还没有项目')}
            </span>
          </span>
          {photos !== null && (
            <span className="shrink-0 text-[12px]" style={{ color: 'var(--m-ink-3)' }}>
              {photos.length} 张可打
            </span>
          )}
          <Icon.chevronDown size={18} />
        </button>

        {projects !== null && projects.length === 0 ? (
          <EmptyState
            icon={<Icon.shuffle size={26} />}
            title="还没有项目"
            description="擂台是在一个项目的照片里打的，先建项目、生成文案。"
            action={
              <Button variant="primary" onClick={() => navigate(ROUTES.projects)}>
                去建项目
              </Button>
            }
          />
        ) : photos === null ? (
          <div className="flex justify-center py-16">
            <Spinner size={22} />
          </div>
        ) : photos.length < 2 ? (
          <EmptyState
            icon={<Icon.shuffle size={26} />}
            title="这个项目不够两张"
            description="只有写完文案的照片能上台。至少要有两张，才比得出高下。"
          />
        ) : queue.length === 0 ? (
          <StartPanel
            count={photos.length}
            total={duelCount(photos.length, photos.length * ROUNDS_PER_PHOTO)}
            onStart={start}
          />
        ) : done ? (
          <ResultPanel
            ranking={ranking}
            champions={champions}
            busy={busy}
            onCover={() => void applyCover()}
            onSelect={() => void applySelected()}
            onAgain={start}
          />
        ) : (
          <>
            <div className="mt-4 flex items-center justify-between px-4">
              <div>
                <div className="m-eyebrow" style={{ color: 'var(--m-ink-3)' }}>
                  第 {cursor + 1} 场 / 共 {total} 场
                </div>
                <div className="mt-1 text-[12.5px]" style={{ color: 'var(--m-ink-2)' }}>
                  点你更想留下的那张
                </div>
              </div>
              <TopThree items={ranking.slice(0, 3)} />
            </div>

            <div className="mt-2 px-4">
              <Progress value={cursor / Math.max(1, total)} />
            </div>

            <div className="mt-4 flex flex-col gap-2.5 px-4">
              {a && <DuelCard photo={a} onPick={() => choose(a.id)} />}
              <div className="flex items-center gap-2">
                <span className="h-px flex-1" style={{ background: 'var(--m-line)' }} />
                <span className="text-[11px]" style={{ color: 'var(--m-ink-3)' }}>
                  或
                </span>
                <span className="h-px flex-1" style={{ background: 'var(--m-line)' }} />
              </div>
              {b && <DuelCard photo={b} onPick={() => choose(b.id)} />}
            </div>

            <div className="mt-3 px-4">
              <Button
                block
                variant="quiet"
                onClick={() => {
                  // 两张都不值得留也能跳过：跳过不计胜负，但会消耗场次，
                  // 否则「不想选」的人只能随便点一张，排名就被污染了
                  setSeen((prev) => ({
                    ...prev,
                    [current?.a ?? '']: (prev[current?.a ?? ''] ?? 0) + 1,
                    [current?.b ?? '']: (prev[current?.b ?? ''] ?? 0) + 1,
                  }));
                  if (cursor + 1 >= queue.length) setDone(true);
                  else setCursor(cursor + 1);
                }}
              >
                两张都留下，跳过这场
              </Button>
            </div>
          </>
        )}

        <PageBottom extra={8} />
      </main>

      <SelectSheet
        open={pickerOpen}
        title="选一个项目"
        value={projectId}
        options={(projects ?? []).map((item) => ({
          value: item.id,
          label: item.name,
          hint: `${item.successCount} 张写完文案 / 共 ${item.photoCount} 张`,
        }))}
        onSelect={(next) => {
          setProjectId(next);
          reset();
        }}
        onClose={() => setPickerOpen(false)}
      />
    </>
  );
}

/* ------------------------------------------------------------------ 开打前 */

function StartPanel({ count, total, onStart }: { count: number; total: number; onStart: () => void }) {
  return (
    <div className="px-4">
      <div
        className="mt-4 p-4"
        style={{
          background: 'var(--m-surface)',
          border: '1px solid var(--m-line)',
          borderRadius: 'var(--m-r-md)',
        }}
      >
        <div className="m-eyebrow" style={{ color: 'var(--m-ink-3)' }}>
          本场共 {count} 张
        </div>
        <h2 className="m-title mt-1.5 text-[19px]" style={{ color: 'var(--m-ink)' }}>
          打 {total} 场
        </h2>
        <p className="mt-2 text-[13.5px] leading-relaxed" style={{ color: 'var(--m-ink-2)' }}>
          {total >= Math.round((count * (count - 1)) / 2)
            ? `每张照片平均被看见 ${((total * 2) / count).toFixed(1)} 次。${count} 张刚好两两都碰过一次——张数不多时这是最可靠的做法。`
            : `每张照片平均被看见 ${((total * 2) / count).toFixed(1)} 次，两两随机配对、同一对不重复。不排完整淘汰赛，因为 ${count} 张全比一遍是 ${Math.round((count * (count - 1)) / 2)} 场，手机上点不完。`}
        </p>
        <p className="mt-2 text-[12.5px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
          每场只做一件事：两张里挑更想留下的一张。排名按胜场数排，不按分数——分数高的提前撞上更强的，也只能排后面。
        </p>
      </div>
      <div className="mt-4">
        <Button block size="lg" variant="primary" icon={<Icon.play size={18} />} onClick={onStart}>
          开始第 1 场
        </Button>
      </div>
      <p className="mt-3 text-center text-[12px]" style={{ color: 'var(--m-ink-3)' }}>
        赛况只在内存里，中途退出就没了；最后一步设封面、标选片才写数据库。
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ 对决卡 */

function DuelCard({ photo, onPick }: { photo: Photo; onPick: () => void }) {
  const url = useAssetUrl(photo.id, 'original');
  const title = photo.analysis?.title || photo.fileName;

  return (
    <button
      type="button"
      onClick={onPick}
      className="m-press relative block w-full overflow-hidden text-left"
      style={{ borderRadius: 'var(--m-r-md)', background: 'var(--m-surface-2)' }}
    >
      <div style={{ aspectRatio: '4 / 3' }}>
        {url ? (
          <img src={url} alt={title} className="m-photo" />
        ) : (
          <div className="flex h-full w-full items-center justify-center">
            <Spinner size={18} />
          </div>
        )}
      </div>
      {/* 图片上压字一律加暗层，否则浅色照片上的白字读不清 */}
      <div
        className="absolute inset-x-0 bottom-0 p-3"
        style={{ background: 'linear-gradient(to top, rgba(10,8,6,0.82), rgba(10,8,6,0.18) 55%, transparent)' }}
      >
        <div className="m-clamp-1 text-[15px] font-semibold" style={{ color: '#fff' }}>
          {title}
        </div>
        <div className="mt-0.5 flex items-center gap-2 text-[11.5px]" style={{ color: 'rgba(255,255,255,0.72)' }}>
          {typeof photo.analysis?.score?.overall === 'number' && (
            <span className="m-num">{photo.analysis.score.overall.toFixed(1)} 分</span>
          )}
          <span>点这张＝留下它</span>
        </div>
      </div>
    </button>
  );
}

/* ------------------------------------------------------------------ 顶部前三 */

function TopThree({ items }: { items: Result[] }) {
  if (items.length === 0) return null;
  return (
    <div className="flex items-center gap-1">
      {items.map((item, index) => (
        <MiniThumb key={item.photo.id} photo={item.photo} rank={index + 1} />
      ))}
    </div>
  );
}

function MiniThumb({ photo, rank }: { photo: Photo; rank: number }) {
  const url = useAssetUrl(photo.id, 'preview');
  return (
    <span className="relative block overflow-hidden" style={{ width: 34, height: 34, borderRadius: 8 }}>
      {url ? <img src={url} alt="" className="m-photo" /> : <span className="block h-full w-full" style={{ background: 'var(--m-surface-2)' }} />}
      <span
        className="m-num absolute left-0 top-0 flex items-center justify-center text-[9.5px] font-bold"
        style={{ width: 13, height: 13, background: rank === 1 ? 'var(--m-copper)' : 'rgba(0,0,0,0.55)', color: '#fff' }}
      >
        {rank}
      </span>
    </span>
  );
}

/* ------------------------------------------------------------------ 结果 */

function ResultPanel({
  ranking,
  champions,
  busy,
  onCover,
  onSelect,
  onAgain,
}: {
  ranking: Result[];
  champions: Result[];
  busy: boolean;
  onCover: () => void;
  onSelect: () => void;
  onAgain: () => void;
}) {
  const [detail, setDetail] = useState<Result | null>(null);

  return (
    <>
      <div className="mt-4">
        <SectionTitle title="排名" hint="按胜场数，同胜场比胜率" />
        <div className="flex flex-col gap-2 px-4">
          {ranking.map((item, index) => (
            <ResultRow key={item.photo.id} item={item} rank={index + 1} onOpen={() => setDetail(item)} />
          ))}
        </div>
      </div>

      <div className="mt-5 px-4">
        <Button
          block
          size="lg"
          variant="primary"
          loading={busy}
          disabled={champions.length === 0}
          icon={<Icon.image size={18} />}
          onClick={onCover}
        >
          把第一名设为封面
        </Button>
        <div className="mt-2">
          <Button
            block
            loading={busy}
            disabled={champions.length === 0}
            icon={<Icon.check size={17} />}
            onClick={onSelect}
          >
            把前三名标记为选片
          </Button>
        </div>
        <div className="mt-2">
          <Button block variant="quiet" icon={<Icon.refresh size={17} />} onClick={onAgain}>
            换一批场次再打
          </Button>
        </div>
      </div>

      <p className="mt-4 px-4 text-[12px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
        排名只是这一轮随机配对的结论：换个对手顺序，名次会动。它的用处是帮你从几十张里挑出封面，不是给作品定级。
      </p>

      <Sheet open={detail !== null} onClose={() => setDetail(null)} title={detail ? `第 ${ranking.indexOf(detail) + 1} 名` : ''}>
        {detail && (
          <div className="pb-4">
            <DetailImage photoId={detail.photo.id} />
            <h3 className="m-title mt-3 text-[18px]" style={{ color: 'var(--m-ink)' }}>
              {detail.photo.analysis?.title || detail.photo.fileName}
            </h3>
            <p className="mt-2 whitespace-pre-wrap text-[14px] leading-[1.75]" style={{ color: 'var(--m-ink-2)' }}>
              {detail.photo.analysis?.story ?? '这张还没有正文。'}
            </p>
            <p className="m-num mt-3 text-[12px]" style={{ color: 'var(--m-ink-3)' }}>
              胜 {detail.wins} 场 / 出场 {detail.seen} 场
            </p>
          </div>
        )}
      </Sheet>
    </>
  );
}

function DetailImage({ photoId }: { photoId: string }) {
  const url = useAssetUrl(photoId, 'original');
  return (
    <div className="overflow-hidden" style={{ borderRadius: 'var(--m-r-sm)', background: 'var(--m-surface-2)' }}>
      <div style={{ aspectRatio: '4 / 3' }}>
        {url ? <img src={url} alt="" className="m-photo" /> : <div className="h-full w-full" />}
      </div>
    </div>
  );
}

function ResultRow({ item, rank, onOpen }: { item: Result; rank: number; onOpen: () => void }) {
  const url = useAssetUrl(item.photo.id, 'preview');
  const medal = rank === 1 ? 'var(--m-copper)' : 'var(--m-ink-3)';
  return (
    <button
      type="button"
      onClick={onOpen}
      className="m-press flex items-center gap-3 p-2.5 text-left"
      style={{
        background: 'var(--m-surface)',
        border: '1px solid ' + (rank <= 3 ? 'var(--m-line-strong)' : 'var(--m-line)'),
        borderRadius: 'var(--m-r-sm)',
      }}
    >
      <span className="m-num w-5 shrink-0 text-center text-[13px] font-bold" style={{ color: medal }}>
        {rank}
      </span>
      <span className="block shrink-0 overflow-hidden" style={{ width: 52, height: 52, borderRadius: 8, background: 'var(--m-surface-2)' }}>
        {url ? <img src={url} alt="" className="m-photo" /> : null}
      </span>
      <span className="min-w-0 flex-1">
        <span className="m-clamp-1 block text-[14px]" style={{ color: 'var(--m-ink)' }}>
          {item.photo.analysis?.title || item.photo.fileName}
        </span>
        <span className="m-num mt-0.5 block text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
          胜 {item.wins} 场 · 出场 {item.seen} 场
        </span>
      </span>
      <Icon.chevronRight size={16} />
    </button>
  );
}

/* ------------------------------------------------------------------ 配对 */

/**
 * 随机配对：每场取两张不同的照片，同一对不重复出现。
 * 场次 = n×3，但封顶在 n(n-1)/2（照片少的时候全打一遍就够，不必硬凑）。
 */
/**
 * 场次 = n×rounds，封顶在「所有两两组合都打过一遍」的 n(n-1)/2。
 * 开打前那句「打 N 场」和真正生成的队列必须用同一套算法，否则会出现
 * 「说要打 6 场、实际只打 1 场」这种自相矛盾的提示。
 */
function duelCount(n: number, rounds: number): number {
  if (n < 2) return 0;
  return Math.min(rounds, Math.round((n * (n - 1)) / 2));
}

function buildDuels(ids: string[], rounds: number): Duel[] {
  const n = ids.length;
  if (n < 2) return [];
  const cap = duelCount(n, rounds);
  const used = new Set<string>();
  const duels: Duel[] = [];

  // 每个号码只用一次，所以先打乱再用：同一张照片不会连着上台
  let bag: string[] = [];
  const draw = (): string | null => {
    if (bag.length === 0) bag = shuffle(ids);
    return bag.pop() ?? null;
  };

  let guard = 0;
  while (duels.length < cap && guard < cap * 40) {
    guard += 1;
    const a = draw();
    const b = draw();
    if (!a || !b || a === b) continue;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (used.has(key)) continue;
    used.add(key);
    duels.push({ a, b });
  }
  return duels;
}

function shuffle<T>(input: readonly T[]): T[] {
  const next = [...input];
  for (let i = next.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = next[i]!;
    next[i] = next[j]!;
    next[j] = tmp;
  }
  return next;
}
