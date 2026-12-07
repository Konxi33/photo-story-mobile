// 回收站：手机上误删照片的概率比电脑高得多（列表长、手指粗、没有右键菜单），
// 所以这一页的重点不是「管理」，而是「给一次后悔的机会」。
//
// 版式上把每张照片做成一行：缩略图负责让人一眼认出是哪张，
// 「项目名 · 删除于 时间」负责让人知道它原本在哪、什么时候没的。
// 恢复是常态操作，放成每行一个明确按钮；彻底删除不可逆，一律先过一次确认对话框。

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { ROUTES } from '@/core/config/app';
import { PhotoRepository, ProjectRepository } from '@/core/lib/db';
import type { Photo } from '@/core/types/domain';
import { CardGroup } from '@/mobile/components/common';
import { MobileHeader, PageBottom } from '@/mobile/shell/app-frame';
import { useAssetUrl } from '@/mobile/support/asset-url';
import { Icon } from '@/mobile/ui/icons';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  IconButton,
  Skeleton,
  useToast,
} from '@/mobile/ui';

/** `${YYYY-MM-DD HH:mm}`；回收站里精确到分钟就够，秒没有信息量 */
function formatStamp(value: number | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function TrashPage() {
  const navigate = useNavigate();
  const toast = useToast();

  const [rows, setRows] = useState<Photo[]>([]);
  const [projectNames, setProjectNames] = useState<Map<string, string>>(new Map());
  const [loading, setLoading] = useState(true);
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const [confirmClear, setConfirmClear] = useState(false);
  const [purgeTarget, setPurgeTarget] = useState<Photo | null>(null);

  const load = useCallback(async (): Promise<void> => {
    try {
      const [photos, projects] = await Promise.all([
        PhotoRepository.listDeleted(),
        ProjectRepository.list(),
      ]);
      setRows(photos);
      setProjectNames(new Map(projects.map((project) => [project.id, project.name])));
    } catch (error) {
      toast('读取回收站失败', (error as Error).message, 'bad');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const totalMb = useMemo(
    () => (rows.reduce((sum, photo) => sum + (photo.fileSize ?? 0), 0) / 1024 / 1024).toFixed(1),
    [rows],
  );

  const markBusy = (ids: string[], busy: boolean): void => {
    setBusyIds((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (busy) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };

  const restore = async (ids: string[]): Promise<void> => {
    if (ids.length === 0) return;
    markBusy(ids, true);
    try {
      await PhotoRepository.restore(ids);
      await load();
      window.dispatchEvent(new Event('ps:projects-changed'));
      toast(`已恢复 ${ids.length} 张`, '照片回到原来的项目里了', 'good');
    } catch (error) {
      toast('恢复失败', (error as Error).message, 'bad');
    } finally {
      markBusy(ids, false);
    }
  };

  const purge = async (ids: string[]): Promise<void> => {
    if (ids.length === 0) return;
    markBusy(ids, true);
    try {
      await PhotoRepository.purge(ids);
      await load();
      toast(`已彻底删除 ${ids.length} 张`, '这一步不能撤销', 'good');
    } catch (error) {
      toast('彻底删除失败', (error as Error).message, 'bad');
    } finally {
      markBusy(ids, false);
    }
  };

  if (loading) {
    return (
      <>
        <MobileHeader title="回收站" back subtitle="读取中…" />
        <div className="grid gap-2.5 px-3 py-4">
          {[0, 1, 2, 3].map((key) => (
            <Skeleton key={key} height={76} radius={16} />
          ))}
        </div>
      </>
    );
  }

  if (rows.length === 0) {
    return (
      <>
        <MobileHeader title="回收站" back />
        <EmptyState
          icon={<Icon.trash size={30} />}
          title="回收站是空的"
          description="在项目里删照片时，它们会先落到这里，8 秒内还能撤销；超过 8 秒也仍可恢复，只有「彻底删除」才会真的从手机里抹掉。"
          action={
            <Button variant="secondary" onClick={() => navigate(ROUTES.projects)}>
              去项目里看看
            </Button>
          }
        />
        <PageBottom extra={8} />
      </>
    );
  }

  return (
    <>
      <MobileHeader
        title="回收站"
        back
        subtitle={`${rows.length} 张 · ${totalMb} MB`}
        actions={
          <IconButton label="全部恢复" onClick={() => void restore(rows.map((row) => row.id))}>
            <Icon.restore size={20} />
          </IconButton>
        }
      />

      <main className="m-page-in pt-3">
        <p className="px-4 pb-3 text-[12px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
          恢复后会回到原来项目的原位置。清空才是真的从磁盘上抹掉。
        </p>

        <CardGroup title={`待处理的照片（${rows.length}）`}>
          {rows.map((photo, index) => (
            <TrashRow
              key={photo.id}
              photo={photo}
              projectName={projectNames.get(photo.projectId) ?? '已删除的项目'}
              busy={busyIds.has(photo.id)}
              last={index === rows.length - 1}
              onRestore={() => void restore([photo.id])}
              onPurge={() => setPurgeTarget(photo)}
            />
          ))}
        </CardGroup>

        <div className="px-4 pt-4">
          <Button
            block
            variant="danger"
            onClick={() => setConfirmClear(true)}
            icon={<Icon.trash size={18} />}
          >
            清空回收站
          </Button>
        </div>
      </main>

      <PageBottom extra={8} />

      <ConfirmDialog
        open={confirmClear}
        danger
        title="清空回收站？"
        description={`这会彻底删除 ${rows.length} 张照片和它们的原图、预览，无法撤销。`}
        confirmLabel="彻底删除"
        cancelLabel="再想想"
        onCancel={() => setConfirmClear(false)}
        onConfirm={() => {
          setConfirmClear(false);
          void purge(rows.map((row) => row.id));
        }}
      />

      <ConfirmDialog
        open={purgeTarget !== null}
        danger
        title="彻底删除这张？"
        description="照片和它的原图、预览会一起从手机里删掉，不能恢复。"
        confirmLabel="彻底删除"
        cancelLabel="取消"
        onCancel={() => setPurgeTarget(null)}
        onConfirm={() => {
          const target = purgeTarget;
          setPurgeTarget(null);
          if (target) void purge([target.id]);
        }}
      />
    </>
  );
}

interface TrashRowProps {
  photo: Photo;
  projectName: string;
  busy: boolean;
  last: boolean;
  onRestore: () => void;
  onPurge: () => void;
}

function TrashRow({ photo, projectName, busy, last, onRestore, onPurge }: TrashRowProps) {
  const url = useAssetUrl(photo.id, 'preview');
  const title = photo.analysis?.title?.trim() || photo.fileName;

  return (
    <div
      className="flex items-center gap-3 px-3 py-2.5"
      style={{ borderBottom: last ? 'none' : '1px solid var(--m-line)' }}
    >
      <div
        className="m-photo shrink-0 overflow-hidden"
        style={{
          width: 56,
          height: 56,
          borderRadius: 'var(--m-r-xs)',
          background: 'var(--m-surface-2)',
        }}
      >
        {url ? (
          <img src={url} alt={title} className="h-full w-full object-cover" draggable={false} />
        ) : (
          <span
            className="flex h-full w-full items-center justify-center text-[10px]"
            style={{ color: 'var(--m-ink-3)' }}
          >
            无预览
          </span>
        )}
      </div>

      <div className="min-w-0 flex-1">
        <p className="m-clamp-1 text-[14px]" style={{ color: 'var(--m-ink)' }}>
          {title}
        </p>
        <p className="m-clamp-1 mt-0.5 text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
          {projectName} · 删除于 {formatStamp(photo.deletedAt)}
        </p>
        <div className="mt-1.5 flex items-center gap-2">
          <button
            type="button"
            onClick={onRestore}
            disabled={busy}
            className="m-press flex h-8 items-center gap-1 rounded-full px-3 text-[12.5px]"
            style={{
              background: 'var(--m-copper-soft)',
              color: 'var(--m-copper-ink)',
              opacity: busy ? 0.5 : 1,
            }}
          >
            <Icon.restore size={14} />
            恢复
          </button>
          <button
            type="button"
            onClick={onPurge}
            disabled={busy}
            className="m-press flex h-8 items-center gap-1 rounded-full px-3 text-[12.5px]"
            style={{ color: 'var(--m-bad)', opacity: busy ? 0.5 : 1 }}
          >
            <Icon.trash size={14} />
            彻底删除
          </button>
        </div>
      </div>
    </div>
  );
}
