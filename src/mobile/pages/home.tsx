// 主页：每天打开看到的第一屏。
//
// 电脑版主页是「封面 + 四格读数 + 模块地图 + 书架」。手机上不能照搬：
//   · 四格读数在窄屏上挤成一行小字，没有信息量；
//   · 模块地图 12 个格子翻两屏，用户找不到最常用的那个。
// 所以手机版主页只回答三个问题，按重要性从上到下：
//   1. 上次做的项目在哪（一张大卡，直接续上）；
//   2. 我现在能做什么（新建项目 / 打开成书 / 评分 / 编排）；
//   3. 我拍了多少、最喜欢哪些（数字与最近项目）。

import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { ROUTES, STORAGE_KEY_LAST_PROJECT } from '@/core/config/app';
import { ProjectRepository } from '@/core/lib/db';
import { getStorageUsage } from '@/core/lib/storage/usage';
import { formatBytes } from '@/core/lib/utils';
import type { ProjectSummary } from '@/core/types/domain';
import { MobileHeader, PageBottom } from '@/mobile/shell/app-frame';
import { Icon } from '@/mobile/ui/icons';
import { Button, Spinner, useToast } from '@/mobile/ui';
import { ProjectCard, RatioBox, SectionTitle } from '@/mobile/components/common';
import { useAssetUrl } from '@/mobile/support/asset-url';

/** 占用超过配额的这个比例就提醒一次；手机备份/导出时会临时翻倍，留早了反而烦 */
const STORAGE_WARN_RATIO = 0.85;

export function HomePage() {
  const navigate = useNavigate();
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [usage, setUsage] = useState<{ usage: number; quota: number } | null>(null);

  const load = useCallback(async () => {
    try {
      const list = await ProjectRepository.list();
      setProjects(list);
      setUsage(await getStorageUsage());
    } catch (error) {
      toast('读取项目失败', (error as Error).message, 'bad');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
    const listener = (): void => void load();
    window.addEventListener('ps:projects-changed', listener);
    return () => window.removeEventListener('ps:projects-changed', listener);
  }, [load]);

  // 「继续上次」：优先上次打开的项目，否则最近更新的那个
  const lastId = localStorage.getItem(STORAGE_KEY_LAST_PROJECT);
  const last = projects.find((item) => item.id === lastId) ?? projects[0];
  const recent = projects.filter((item) => item.id !== last?.id).slice(0, 4);
  const totalPhotos = projects.reduce((sum, item) => sum + item.photoCount, 0);
  const totalWritten = projects.reduce((sum, item) => sum + item.successCount, 0);
  // 空间告警只在真的接近上限时出现：手机一旦写满，连数据库都打不开
  const usedRatio = usage && usage.quota > 0 ? usage.usage / usage.quota : 0;
  const lowStorage = usedRatio >= STORAGE_WARN_RATIO;

  return (
    <>
      <MobileHeader large title="照片故事" subtitle="把照片，写成一册随笔" />

      <main className="m-page-in">
        {loading ? (
          <div className="flex justify-center py-16">
            <Spinner size={22} />
          </div>
        ) : (
          <>
            {/* 继续上次：这一屏最重要的动作，给足尺寸 */}
            {last ? <ContinueCard project={last} onOpen={() => navigate(ROUTES.project(last.id))} /> : <WelcomeCard onStart={() => navigate(ROUTES.projects)} />}

            {lowStorage && (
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
              <SectionTitle title="开始" hint="最常用的四件事" />
              <div className="grid grid-cols-2 gap-2.5 px-4">
                <ActionTile
                  icon={<Icon.plus size={20} />}
                  title="新建项目"
                  hint="选一批照片，开始写"
                  primary
                  onClick={() => navigate(`${ROUTES.projects}?new=1`)}
                />
                <ActionTile
                  icon={<Icon.book size={20} />}
                  title="编排成书"
                  hint="分章、排序、写题记"
                  onClick={() => navigate(ROUTES.book)}
                />
                <ActionTile
                  icon={<Icon.chart size={20} />}
                  title="评分"
                  hint="看哪些撑得起版面"
                  onClick={() => navigate(ROUTES.score)}
                />
                <ActionTile
                  icon={<Icon.layout size={20} />}
                  title="排版台"
                  hint={last ? `调「${last.name}」的版面` : '先建一个项目'}
                  onClick={() => {
                    // 排版台是「某个项目的版面」，没有项目就没有版面可调。
                    // 以前这里直接跳 /studio（不带项目号），命中 404，用户看到的就是
                    // 「这个地址在手机版里没有对应的页面」—— 现在要么直接进上次那个项目，
                    // 要么把人带去新建项目，绝不落到 404。
                    if (last) {
                      navigate(`${ROUTES.studio}/${last.id}`);
                      return;
                    }
                    toast('还没有项目', '先建一个项目，才有版面可调');
                    navigate(`${ROUTES.projects}?new=1`);
                  }}
                />
              </div>
            </div>

            {recent.length > 0 && (
              <div className="mt-6">
                <SectionTitle
                  title="最近"
                  hint={`${projects.length} 个项目`}
                  action={
                    <Button size="sm" variant="ghost" onClick={() => navigate(ROUTES.projects)}>
                      全部
                    </Button>
                  }
                />
                <div className="grid grid-cols-2 gap-2.5 px-4">
                  {recent.map((project) => (
                    <ProjectCard
                      key={project.id}
                      project={project}
                      onMore={() => navigate(`${ROUTES.projects}?focus=${project.id}`)}
                    />
                  ))}
                </div>
              </div>
            )}

            <div className="mt-6 px-4">
              <div
                className="flex items-center justify-around px-2 py-4"
                style={{
                  background: 'var(--m-surface)',
                  border: '1px solid var(--m-line)',
                  borderRadius: 'var(--m-r-md)',
                }}
              >
                <MiniStat label="照片" value={totalPhotos} />
                <span className="h-8 w-px" style={{ background: 'var(--m-line)' }} aria-hidden />
                <MiniStat label="已写文案" value={totalWritten} />
                <span className="h-8 w-px" style={{ background: 'var(--m-line)' }} aria-hidden />
                <MiniStat
                  label="占用"
                  value={usage ? formatBytes(usage.usage) : '—'}
                  small
                />
              </div>
            </div>

            {/* 次要入口：不占首屏，但一个都不少 */}
            <div className="mt-5">
              <SectionTitle title="更多" hint="挑片、评审、档案、主题" />
              <div className="grid grid-cols-3 gap-2.5 px-4">
                <SmallEntry icon={<Icon.shuffle size={19} />} label="选片擂台" onClick={() => navigate(ROUTES.compare)} />
                <SmallEntry icon={<Icon.star size={19} />} label="评审室" onClick={() => navigate(ROUTES.review)} />
                <SmallEntry icon={<Icon.flask size={19} />} label="文案实验室" onClick={() => navigate(ROUTES.lab)} />
                <SmallEntry icon={<Icon.chart size={19} />} label="摄影档案" onClick={() => navigate(ROUTES.growth)} />
                <SmallEntry icon={<Icon.palette size={19} />} label="主题馆" onClick={() => navigate(ROUTES.themes)} />
                <SmallEntry icon={<Icon.layers size={19} />} label="更新日志" onClick={() => navigate(ROUTES.changelog)} />
              </div>
            </div>
          </>
        )}
        <PageBottom extra={8} />
      </main>
    </>
  );
}

function ContinueCard({ project, onOpen }: { project: ProjectSummary; onOpen: () => void }) {
  const url = useAssetUrl(project.coverPhotoId, 'preview');
  const progress = project.photoCount > 0 ? Math.round((project.successCount / project.photoCount) * 100) : 0;
  // 有封面照片时用照片压暗（白字），没有封面时用纸色渐变（墨字）——
  // 两种情况共用一个黑色蒙层会让「还没设封面」的项目看起来像加载失败。
  const onPhoto = Boolean(url);

  return (
    <div className="px-4 pt-2">
      <button
        type="button"
        onClick={onOpen}
        className="m-press relative block w-full overflow-hidden text-left"
        style={{ borderRadius: 'var(--m-r-lg)', boxShadow: 'var(--m-shadow-2)' }}
      >
        <RatioBox ratio="16 / 10" style={{ background: 'var(--m-surface-2)' }}>
          {onPhoto ? (
            <img src={url ?? undefined} alt="" className="m-photo" />
          ) : (
            <div
              className="flex h-full w-full items-center justify-center"
              style={{
                background: 'linear-gradient(140deg, var(--m-copper-soft), var(--m-surface-2) 72%)',
                color: 'var(--m-copper)',
              }}
            >
              <Icon.book size={40} />
            </div>
          )}
        </RatioBox>
        {/* 图片上的文字必须压一层暗，否则浅色照片上完全看不清 */}
        <div
          className="absolute inset-0 flex flex-col justify-end p-4"
          style={{
            background: onPhoto
              ? 'linear-gradient(to top, rgba(10,8,6,0.82), rgba(10,8,6,0.18) 55%, transparent)'
              : 'transparent',
          }}
        >
          <div className="m-eyebrow" style={{ color: onPhoto ? 'rgba(255,255,255,0.72)' : 'var(--m-ink-3)' }}>
            继续上次
          </div>
          <div
            className="m-title mt-1 truncate text-[22px]"
            style={{ color: onPhoto ? '#fff' : 'var(--m-ink)' }}
          >
            {project.name}
          </div>
          <div
            className="mt-1 flex items-center gap-2 text-[12px]"
            style={{ color: onPhoto ? 'rgba(255,255,255,0.78)' : 'var(--m-ink-2)' }}
          >
            <span className="m-num">{project.photoCount} 张</span>
            <span aria-hidden>·</span>
            <span className="m-num">已写 {project.successCount}</span>
            {project.photoCount > 0 && (
              <>
                <span aria-hidden>·</span>
                <span className="m-num">{progress}%</span>
              </>
            )}
          </div>
        </div>
      </button>
    </div>
  );
}

function WelcomeCard({ onStart }: { onStart: () => void }) {
  return (
    <div className="px-4 pt-2">
      <div
        className="px-5 py-7"
        style={{
          background: 'var(--m-surface)',
          border: '1px solid var(--m-line)',
          borderRadius: 'var(--m-r-lg)',
        }}
      >
        <div className="m-eyebrow">第一次来</div>
        <h2 className="m-title mt-2 text-[22px]">把一批照片写成一册</h2>
        <p className="mt-2 text-[13px] leading-relaxed" style={{ color: 'var(--m-ink-2)' }}>
          新建一个项目，丢进 20–40 张照片。AI 会给每张写标题和一段故事，
          你挑出想印的，就能导出成 Word、PPT 或 PDF。
        </p>
        <div className="mt-5">
          <Button block size="lg" variant="primary" onClick={onStart}>
            新建第一个项目
          </Button>
        </div>
        <p className="mt-3 text-center text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
          需要先在「我的 → 模型与密钥」里填一个 API Key
        </p>
      </div>
    </div>
  );
}

function ActionTile({
  icon,
  title,
  hint,
  primary,
  onClick,
}: {
  icon: React.ReactNode;
  title: string;
  hint: string;
  primary?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="m-press flex min-h-[92px] flex-col justify-between p-3.5 text-left"
      style={{
        background: primary ? 'var(--m-copper)' : 'var(--m-surface)',
        border: primary ? '1px solid var(--m-copper)' : '1px solid var(--m-line)',
        borderRadius: 'var(--m-r-md)',
        color: primary ? '#fff' : 'var(--m-ink)',
      }}
    >
      <span style={{ color: primary ? 'rgba(255,255,255,0.92)' : 'var(--m-copper)' }}>{icon}</span>
      <span>
        <span className="block text-[14.5px] font-semibold">{title}</span>
        <span
          className="mt-0.5 block text-[11.5px] leading-snug"
          style={{ color: primary ? 'rgba(255,255,255,0.78)' : 'var(--m-ink-3)' }}
        >
          {hint}
        </span>
      </span>
    </button>
  );
}

function SmallEntry({ icon, label, onClick }: { icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="m-press flex flex-col items-center gap-1.5 py-3.5"
      style={{
        background: 'var(--m-surface)',
        border: '1px solid var(--m-line)',
        borderRadius: 'var(--m-r-sm)',
        color: 'var(--m-ink)',
      }}
    >
      <span style={{ color: 'var(--m-ink-2)' }}>{icon}</span>
      <span className="text-[11.5px] leading-none">{label}</span>
    </button>
  );
}

function MiniStat({ label, value, small }: { label: string; value: number | string; small?: boolean }) {
  return (
    <div className="text-center">
      <div className={small ? 'm-num text-[15px] font-bold' : 'm-num text-[19px] font-bold'} style={{ color: 'var(--m-ink)' }}>
        {value}
      </div>
      <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--m-ink-3)' }}>
        {label}
      </div>
    </div>
  );
}
