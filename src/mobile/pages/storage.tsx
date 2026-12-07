// 存储与备份页。
//
// 这一页回答两个手机上最要紧的问题：
//   1「我的空间被什么占了」——按档位给出真实字节，不猜
//   2「换手机怎么搬」——一键全量备份、一键恢复
//
// 删除类操作全部走确认；可清的项旁边写明「清掉会失去什么」，
// 而不是只写「可释放 320 MB」——后者会让人在不确定的情况下按下删除。
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { ROUTES } from '@/core/config/app';
import {
  type FullBackupProgress,
  exportFullBackup,
  importFullBackup,
  peekFullBackup,
} from '@/core/lib/backup-all';
import {
  type StorageBreakdown,
  purgeOrphanAssets,
  purgeTrash,
  readStorageBreakdown,
} from '@/core/lib/storage/manage';
import { formatBytes } from '@/core/lib/utils';
import { CardGroup } from '@/mobile/components/common';
import { saveExportFile } from '@/mobile/platform/files';
import { MobileHeader, PageBody, PageBottom } from '@/mobile/shell/app-frame';
import { Button, ConfirmDialog, Progress, SettingRow, Skeleton, useToast } from '@/mobile/ui';
import { Icon } from '@/mobile/ui/icons';

const VARIANT_LABEL: Record<string, string> = {
  original: '原图',
  preview: '缩略图',
  ai: 'AI 读图',
  doc: '排版用图',
};

/** 一句话讲清「这一档删了会怎样」 */
const VARIANT_NOTE: Record<string, string> = {
  original: '删了就没法再导出高清',
  preview: '列表与封面用的，删了会变空',
  ai: 'AI 读图用，要重新读一次才能补回',
  doc: '导出时排进去的版本，导出会自动重建',
};

export function StoragePage() {
  const toast = useToast();
  const navigate = useNavigate();
  const [data, setData] = useState<StorageBreakdown | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<'backup' | 'restore' | 'trash' | 'orphan' | null>(null);
  const [confirmTrash, setConfirmTrash] = useState(false);
  const [confirmOrphan, setConfirmOrphan] = useState(false);
  const [pending, setPending] = useState<{ file: File; projectCount: number; photoCount: number } | null>(
    null,
  );
  const [progress, setProgress] = useState<FullBackupProgress | null>(null);

  const load = useCallback(async (): Promise<void> => {
    try {
      setData(await readStorageBreakdown());
    } catch (error) {
      toast('读取存储信息失败', (error as Error).message, 'bad');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const usedRatio = useMemo(() => {
    if (!data || data.usage.quota <= 0) return 0;
    return data.usage.usage / data.usage.quota;
  }, [data]);

  const runBackup = async (): Promise<void> => {
    setBusy('backup');
    setProgress({ stage: 'collect', done: 0, total: 1 });
    try {
      const result = await exportFullBackup(setProgress);
      if (!result) {
        toast('没有可备份的内容', '先建一个项目、放几张照片吧', 'bad');
        return;
      }
      setProgress({ stage: 'write', done: 0, total: 1 });
      const saved = await saveExportFile(result.blob, result.fileName);
      if (saved.error) {
        toast('备份生成失败', saved.error, 'bad');
        return;
      }
      toast(
        `已备份 ${result.projectCount} 个项目`,
        `共 ${result.photoCount} 张照片 · ${formatBytes(result.blob.size)}`,
        'good',
      );
    } catch (error) {
      toast('备份失败', (error as Error).message, 'bad');
    } finally {
      setBusy(null);
      setProgress(null);
    }
  };

  const pickRestore = (): void => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.psbk,.zip';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const info = await peekFullBackup(file);
        if (info.projectCount === 0 && info.photoCount === 0) {
          toast('这份备份是空的', '里面没有项目也没有照片', 'bad');
          return;
        }
        setPending({ file, projectCount: info.projectCount, photoCount: info.photoCount });
      } catch (error) {
        toast('打不开这份备份', (error as Error).message, 'bad');
      }
    };
    input.click();
  };

  const runRestore = async (): Promise<void> => {
    if (!pending) return;
    setBusy('restore');
    setProgress({ stage: 'read', done: 0, total: 1 });
    try {
      const result = await importFullBackup(pending.file, setProgress);
      window.dispatchEvent(new Event('ps:projects-changed'));
      window.dispatchEvent(new Event('ps:photos-changed'));
      toast(
        `恢复完成：${result.projectCount} 个项目`,
        result.skippedPhotos > 0
          ? `${result.photoCount} 张照片已恢复，${result.skippedPhotos} 张因为备份里没有图被跳过`
          : `${result.photoCount} 张照片已恢复`,
        'good',
      );
      setPending(null);
      await load();
    } catch (error) {
      toast('恢复失败', (error as Error).message, 'bad');
    } finally {
      setBusy(null);
      setProgress(null);
    }
  };

  const runPurgeTrash = async (): Promise<void> => {
    setConfirmTrash(false);
    setBusy('trash');
    try {
      const count = await purgeTrash();
      toast(`已清空回收站`, `删掉 ${count} 张照片及其图片`, 'good');
      await load();
    } catch (error) {
      toast('清空回收站失败', (error as Error).message, 'bad');
    } finally {
      setBusy(null);
    }
  };

  const runPurgeOrphan = async (): Promise<void> => {
    setConfirmOrphan(false);
    setBusy('orphan');
    try {
      const result = await purgeOrphanAssets();
      toast(
        result.count > 0 ? `清掉 ${result.count} 份残留图片` : '没有残留图片',
        result.count > 0 ? `腾出 ${formatBytes(result.bytes)}` : '库里很干净',
        'good',
      );
      await load();
    } catch (error) {
      toast('清理失败', (error as Error).message, 'bad');
    } finally {
      setBusy(null);
    }
  };

  if (loading) {
    return (
      <>
        <MobileHeader title="存储与备份" back subtitle="读取中…" />
        <div className="grid gap-3 px-3 py-4">
          {[0, 1, 2].map((key) => (
            <Skeleton key={key} height={96} radius={16} />
          ))}
        </div>
      </>
    );
  }

  const variantRows = (data?.byVariant ?? []).filter((row) => row.count > 0);

  return (
    <>
      <MobileHeader title="存储与备份" back subtitle="看清占用，换机不丢" />
      <PageBody>
        {/* -------------------------------------------------- 占用总览 */}
        <CardGroup title="这台手机">
          <div className="px-4 py-4">
            <div className="flex items-baseline justify-between">
              <span className="m-num text-[24px]" style={{ color: 'var(--m-ink)' }}>
                {formatBytes(data?.usage.usage ?? 0)}
              </span>
              <span className="m-num text-[12px]" style={{ color: 'var(--m-ink-3)' }}>
                {data && data.usage.quota > 0
                  ? `共 ${formatBytes(data.usage.quota)} · 用了 ${(usedRatio * 100).toFixed(0)}%`
                  : '系统没有给出上限'}
              </span>
            </div>
            <div className="mt-3">
              <Progress value={usedRatio} />
            </div>
            <p className="mt-2.5 text-[11.5px] leading-[1.6]" style={{ color: 'var(--m-ink-3)' }}>
              {data?.usage.persisted
                ? '已申请长期存储权限：系统清理时不会先删你的照片。'
                : '还没拿到长期存储权限：系统空间紧张时可能先清理这里的缓存。'}
            </p>
          </div>
          <SettingRow
            title="项目"
            description="照片分别来自这些项目"
            control={<span className="m-num text-[13.5px]">{data?.projectCount ?? 0} 个</span>}
          />
          <SettingRow
            title="照片"
            description="不含回收站"
            control={<span className="m-num text-[13.5px]">{data?.photoCount ?? 0} 张</span>}
          />
          <SettingRow
            title="图片占用"
            description="照片本身与各种尺寸的副本"
            control={<span className="m-num text-[13.5px]">{formatBytes(data?.liveBytes ?? 0)}</span>}
            last
          />
        </CardGroup>

        {/* -------------------------------------------------- 按档位 */}
        {variantRows.length > 0 && (
          <CardGroup title="图片都用在哪了">
            {variantRows.map((row, index) => (
              <div
                key={row.variant}
                className="px-4 py-3"
                style={
                  index === variantRows.length - 1 ? undefined : { borderBottom: '1px solid var(--m-line)' }
                }
              >
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-[14px]" style={{ color: 'var(--m-ink)' }}>
                    {VARIANT_LABEL[row.variant] ?? row.variant}
                  </span>
                  <span className="m-num shrink-0 text-[13px]" style={{ color: 'var(--m-ink-2)' }}>
                    {row.count} 份 · {formatBytes(row.bytes)}
                  </span>
                </div>
                <p className="mt-1 text-[11.5px] leading-[1.6]" style={{ color: 'var(--m-ink-3)' }}>
                  {VARIANT_NOTE[row.variant] ?? ''}
                </p>
              </div>
            ))}
          </CardGroup>
        )}

        {/* -------------------------------------------------- 可清理 */}
        <CardGroup title="能腾出来的空间">
          <SettingRow
            title="回收站"
            description={
              (data?.trashedCount ?? 0) > 0
                ? `里面还有 ${data?.trashedCount} 张，清空后无法恢复`
                : '空的，没有可清理的'
            }
            control={
              <span className="flex items-center gap-2">
                <span className="m-num text-[13.5px]" style={{ color: 'var(--m-ink-2)' }}>
                  {formatBytes(data?.trashedBytes ?? 0)}
                </span>
                <Icon.chevronRight size={16} color="var(--m-ink-3)" />
              </span>
            }
            onClick={() => ((data?.trashedCount ?? 0) > 0 ? setConfirmTrash(true) : navigate(ROUTES.trash))}
          />
          <SettingRow
            title="残留图片"
            description={
              (data?.orphanCount ?? 0) > 0
                ? `${data?.orphanCount} 份图片没有对应的照片了，可以安全清掉`
                : '没有残留，库是干净的'
            }
            control={
              (data?.orphanCount ?? 0) > 0 ? (
                <Button size="sm" variant="ghost" onClick={() => setConfirmOrphan(true)}>
                  清理
                </Button>
              ) : (
                <span className="m-num text-[13.5px]" style={{ color: 'var(--m-ink-2)' }}>
                  0
                </span>
              )
            }
            last
          />
        </CardGroup>

        {/* -------------------------------------------------- 备份与恢复 */}
        <CardGroup title="换手机 / 备份">
          <div className="px-4 py-4">
            <p className="text-[12.5px] leading-[1.7]" style={{ color: 'var(--m-ink-2)' }}>
              全量备份把这台手机上的<strong style={{ color: 'var(--m-ink)' }}>全部项目、照片、文案、章节</strong>
              打成一个文件。图片原样存，不会因为压缩掉画质；不包含 API Key。
            </p>
            {progress ? (
              <div className="mt-3">
                <Progress value={progress.total > 0 ? progress.done / progress.total : 0} />
                <p className="mt-1.5 text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
                  {progress.stage === 'collect'
                    ? `正在打包图片 ${progress.done}/${progress.total}`
                    : progress.stage === 'zip'
                      ? '正在压缩…'
                      : progress.stage === 'restore'
                        ? `正在恢复 ${progress.done}/${progress.total}`
                        : progress.stage === 'read'
                          ? '正在读取备份…'
                          : '正在写入文件…'}
                </p>
              </div>
            ) : (
              <div className="mt-3 grid grid-cols-2 gap-2">
                <Button
                  variant="primary"
                  icon={<Icon.download size={15} />}
                  loading={busy === 'backup'}
                  disabled={busy !== null}
                  onClick={() => void runBackup()}
                >
                  备份全部
                </Button>
                <Button
                  icon={<Icon.restore size={15} />}
                  loading={busy === 'restore'}
                  disabled={busy !== null}
                  onClick={pickRestore}
                >
                  从备份恢复
                </Button>
              </div>
            )}
          </div>
          <SettingRow
            title="恢复会新建项目"
            description="导进来的备份不会覆盖你现在的东西，导入后可能重名，需要你自己删掉旧的"
            last
          />
        </CardGroup>

        <p className="px-4 pb-2 text-center text-[11.5px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
          备份文件在系统「文件」里，也可以直接分享到微信或网盘。
        </p>
      </PageBody>
      <PageBottom extra={8} />

      <ConfirmDialog
        open={confirmTrash}
        title={`清空回收站？${data?.trashedCount ? ` ${data.trashedCount} 张` : ''}`}
        description={`这会彻底删除这些照片和它们的图片，腾出约 ${formatBytes(data?.trashedBytes ?? 0)}。删掉就找不回来了。`}
        confirmLabel="彻底删除"
        danger
        onConfirm={() => void runPurgeTrash()}
        onCancel={() => setConfirmTrash(false)}
      />

      <ConfirmDialog
        open={confirmOrphan}
        title="清理残留图片？"
        description={`${data?.orphanCount ?? 0} 份图片已经没有对应的照片记录了，清掉只会腾出空间，不影响现在能看到的任何照片。`}
        confirmLabel="清理"
        onConfirm={() => void runPurgeOrphan()}
        onCancel={() => setConfirmOrphan(false)}
      />

      <ConfirmDialog
        open={pending !== null}
        title="恢复到这台手机？"
        description={
          pending
            ? `这份备份里有 ${pending.projectCount} 个项目、${pending.photoCount} 张照片。恢复会新建项目，不会覆盖现有的。`
            : ''
        }
        confirmLabel="开始恢复"
        onConfirm={() => void runRestore()}
        onCancel={() => setPending(null)}
      />
    </>
  );
}
