// 页面之间共用的可视组件：项目卡、照片格、统计条、分节标题。
//
// 单独抽出来的判据是「两个以上页面要用，而且样式必须一致」。
// 只在一个页面里出现的布局就直接写在那页，不要为了对称硬抽。

import type { CSSProperties, ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';

import { ROUTES } from '@/core/config/app';
import type { Photo, ProjectSummary } from '@/core/types/domain';
import { useAssetUrl } from '@/mobile/support/asset-url';
import { Icon } from '@/mobile/ui/icons';

/* ------------------------------------------------------------- 分节标题 */

export function SectionTitle({
  title,
  hint,
  action,
}: {
  title: string;
  hint?: string;
  action?: ReactNode;
}) {
  return (
    <div className="mb-2.5 flex items-baseline justify-between gap-3 px-4">
      <div className="min-w-0">
        <h2 className="m-title text-[16px]" style={{ color: 'var(--m-ink)' }}>
          {title}
        </h2>
        {hint && (
          <p className="mt-0.5 truncate text-[12px]" style={{ color: 'var(--m-ink-3)' }}>
            {hint}
          </p>
        )}
      </div>
      {action}
    </div>
  );
}

/* ------------------------------------------------------------- 比例盒 */

/**
 * 按宽高比撑高的盒子。
 *
 * 不用 CSS `aspect-ratio`：那个属性要 Chrome 88，安卓 6~8 那批机器的系统
 * WebView 是 6x/7x，属性不认识时整条样式被丢掉，盒子高度塌成 0 —— 照片和
 * 封面会直接消失。这里用老掉牙但全平台都支持的 padding-top 百分比占位
 * （padding 的百分比永远按父元素宽度算），子元素绝对定位铺满。
 */
export function RatioBox({
  ratio,
  className,
  style,
  children,
}: {
  /** 宽高比，写成 `'4 / 3'` 或数字 1.3333 */
  ratio: string | number;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
}) {
  return (
    <div
      className={'m-ratio' + (className ? ' ' + className : '')}
      style={{ ['--m-ar' as string]: toPaddingTop(ratio), ...style } as CSSProperties}
    >
      <div className="m-ratio-in">{children}</div>
    </div>
  );
}

/** `'4 / 3'` → `'75%'`；数字按「宽 / 高」理解 */
export function toPaddingTop(ratio: string | number): string {
  let w = 0;
  let h = 0;
  if (typeof ratio === 'number') {
    w = ratio;
    h = 1;
  } else {
    const parts = ratio.split('/');
    w = Number(parts[0]);
    h = Number(parts[1] ?? 1);
  }
  if (!isFinite(w) || !isFinite(h) || w <= 0 || h <= 0) return '75%';
  const pct = (h / w) * 100;
  return Math.max(1, Math.min(400, pct)).toFixed(4) + '%';
}

/* ------------------------------------------------------------- 项目卡 */

function ProjectCover({ coverPhotoId, name }: { coverPhotoId?: string; name: string }) {
  const url = useAssetUrl(coverPhotoId, 'preview');
  if (!url) {
    return (
      <div
        className="flex h-full w-full items-center justify-center"
        style={{ background: 'var(--m-surface-2)', color: 'var(--m-ink-3)' }}
      >
        <Icon.book size={26} />
      </div>
    );
  }
  return <img src={url} alt={name} className="m-photo" loading="lazy" decoding="async" />;
}

export function ProjectCard({
  project,
  onMore,
}: {
  project: ProjectSummary;
  onMore?: () => void;
}) {
  const navigate = useNavigate();
  const progress =
    project.photoCount > 0 ? Math.round((project.successCount / project.photoCount) * 100) : 0;

  return (
    <div
      className="m-card m-press relative overflow-hidden"
      style={{ borderRadius: 'var(--m-r-md)' }}
    >
      <button
        type="button"
        onClick={() => navigate(ROUTES.project(project.id))}
        className="block w-full text-left"
      >
        <RatioBox ratio="4 / 3" style={{ overflow: 'hidden' }}>
          <ProjectCover coverPhotoId={project.coverPhotoId} name={project.name} />
        </RatioBox>
        <div className="p-3">
          <div className="truncate text-[15px] font-semibold" style={{ color: 'var(--m-ink)' }}>
            {project.name}
          </div>
          <div className="mt-1 flex items-center gap-2 text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
            <span className="m-num">{project.photoCount} 张</span>
            {project.photoCount > 0 && (
              <>
                <span aria-hidden>·</span>
                <span className="m-num">已写 {project.successCount}</span>
              </>
            )}
            {project.failedCount > 0 && (
              <>
                <span aria-hidden>·</span>
                <span style={{ color: 'var(--m-bad)' }}>{project.failedCount} 失败</span>
              </>
            )}
          </div>
          {project.photoCount > 0 && (
            <div className="mt-2" style={{ height: 3, borderRadius: 999, background: 'var(--m-line)' }}>
              <div
                style={{
                  width: `${progress}%`,
                  height: '100%',
                  borderRadius: 999,
                  background: progress === 100 ? 'var(--m-good)' : 'var(--m-copper)',
                  transition: 'width var(--m-dur-3) var(--m-ease)',
                }}
              />
            </div>
          )}
        </div>
      </button>
      {onMore && (
        <button
          type="button"
          aria-label={`${project.name} 的更多操作`}
          onClick={onMore}
          className="m-press absolute right-1.5 top-1.5 flex h-9 w-9 items-center justify-center rounded-full"
          style={{ background: 'rgba(0,0,0,0.55)', color: '#fff' }}
        >
          <Icon.more size={18} color="#fff" />
        </button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------- 照片格 */

export function PhotoTile({
  photo,
  size = 108,
  aspect = '1 / 1',
  selected,
  selectMode,
  onOpen,
  onToggle,
  radius,
}: {
  photo: Photo;
  size?: number | 'auto';
  aspect?: string;
  selected?: boolean;
  selectMode?: boolean;
  onOpen?: () => void;
  onToggle?: () => void;
  radius?: string;
}) {
  const url = useAssetUrl(photo.id, 'preview');
  const score = photo.analysis?.score?.overall;

  return (
    <RatioBox
      ratio={aspect}
      style={{
        width: size === 'auto' ? '100%' : size,
        borderRadius: radius ?? 'var(--m-r-sm)',
        background: 'var(--m-surface-2)',
      }}
    >
      <button
        type="button"
        onClick={() => (selectMode && onToggle ? onToggle() : onOpen?.())}
        className="block h-full w-full"
        aria-label={photo.analysis?.title || photo.fileName}
      >
        {url ? (
          <img src={url} alt="" className="m-photo" loading="lazy" decoding="async" />
        ) : (
          <div className="h-full w-full" />
        )}
      </button>

      {/* 选中态用勾选圈，不用整块遮罩：手机上遮罩会让人看不出选中了哪张 */}
      {selectMode && (
        <span
          aria-hidden
          className="pointer-events-none absolute left-1.5 top-1.5 flex items-center justify-center rounded-full"
          style={{
            width: 22,
            height: 22,
            background: selected ? 'var(--m-copper)' : 'rgba(255,255,255,0.82)',
            border: '1.5px solid ' + (selected ? 'var(--m-copper)' : 'rgba(0,0,0,0.18)'),
          }}
        >
          {selected && <Icon.check size={13} color="#fff" />}
        </span>
      )}

      {typeof score === 'number' && (
        <span
          className="m-num pointer-events-none absolute right-1.5 top-1.5 px-1.5 text-[10.5px] font-semibold"
          style={{
            height: 19,
            lineHeight: '19px',
            borderRadius: 999,
            background: 'rgba(0,0,0,0.5)',
            color: score >= 80 ? '#ffd9a8' : '#fff',
          }}
        >
          {score}
        </span>
      )}

      {photo.status === 'processing' && (
        <span
          className="pointer-events-none absolute inset-x-0 bottom-0 px-1.5 py-1 text-[10px]"
          style={{ background: 'rgba(0,0,0,0.55)', color: '#fff' }}
        >
          正在写…
        </span>
      )}
      {photo.status === 'failed' && (
        <span
          aria-hidden
          className="pointer-events-none absolute bottom-1.5 left-1.5 flex h-[18px] items-center gap-0.5 rounded-full px-1.5"
          style={{ background: 'var(--m-bad)', color: '#fff', fontSize: 10 }}
        >
          <Icon.warning size={11} color="#fff" />
        </span>
      )}
    </RatioBox>
  );
}

/* ------------------------------------------------------------- 统计数字 */

export function StatCell({
  label,
  value,
  tone = 'ink',
  hint,
}: {
  label: string;
  value: ReactNode;
  tone?: 'ink' | 'copper' | 'good' | 'bad';
  hint?: string;
}) {
  const color =
    tone === 'copper'
      ? 'var(--m-copper)'
      : tone === 'good'
        ? 'var(--m-good)'
        : tone === 'bad'
          ? 'var(--m-bad)'
          : 'var(--m-ink)';
  return (
    <div className="min-w-0 flex-1 px-1 text-center">
      <div className="m-num text-[20px] font-bold leading-tight" style={{ color }}>
        {value}
      </div>
      <div className="mt-0.5 truncate text-[11px]" style={{ color: 'var(--m-ink-3)' }}>
        {label}
      </div>
      {hint && (
        <div className="mt-0.5 text-[10px]" style={{ color: 'var(--m-ink-3)' }}>
          {hint}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------- 列表行 */

export function ListRow({
  icon,
  title,
  subtitle,
  trailing,
  onClick,
  last,
  danger,
}: {
  icon?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  trailing?: ReactNode;
  onClick?: () => void;
  last?: boolean;
  danger?: boolean;
}) {
  const body = (
    <>
      {icon && (
        <span className="shrink-0" style={{ color: danger ? 'var(--m-bad)' : 'var(--m-ink-2)' }}>
          {icon}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span
          className="block truncate text-[15px]"
          style={{ color: danger ? 'var(--m-bad)' : 'var(--m-ink)' }}
        >
          {title}
        </span>
        {subtitle && (
          <span className="mt-0.5 block truncate text-[12px]" style={{ color: 'var(--m-ink-3)' }}>
            {subtitle}
          </span>
        )}
      </span>
      {trailing ?? (onClick ? <Icon.chevronRight size={17} color="var(--m-ink-3)" /> : null)}
    </>
  );

  const className = 'flex min-h-[52px] w-full items-center gap-3 px-4 py-2.5 text-left';
  const style = { borderBottom: last ? 'none' : '1px solid var(--m-line)' };

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={`m-press ${className}`} style={style}>
        {body}
      </button>
    );
  }
  return (
    <div className={className} style={style}>
      {body}
    </div>
  );
}

/* ------------------------------------------------------------- 分组容器 */

export function CardGroup({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <section className="px-3">
      {title && (
        <h2 className="mb-1.5 px-1 text-[12.5px] font-medium" style={{ color: 'var(--m-ink-3)' }}>
          {title}
        </h2>
      )}
      <div
        className="overflow-hidden"
        style={{
          background: 'var(--m-surface)',
          border: '1px solid var(--m-line)',
          borderRadius: 'var(--m-r-md)',
        }}
      >
        {children}
      </div>
    </section>
  );
}
