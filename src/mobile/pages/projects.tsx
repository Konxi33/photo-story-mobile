// 项目列表：手机上最需要的是「新建」和「找到那个项目」。
//
// 电脑版这里是一整页工具栏（搜索、排序、批量、存储条）+ 网格卡片 + 每卡右上角菜单。
// 手机版的取舍：
//   · 搜索只在项目变多时才有用，所以放在顶栏图标里，点开才占位置；
//   · 卡片菜单改成底部抽屉 —— 手指按不到右上角的 28px 小叉；
//   · 备份/导入/打包这些长尾动作收进「⋯」的抽屉里，一屏放得下。

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import { DEFAULT_EXPORT_SETTINGS, ROUTES, STORAGE_KEY_LAST_PROJECT } from '@/core/config/app';
import { ProjectRepository } from '@/core/lib/db';
import { DOMAIN_SCHEMA_VERSION } from '@/core/types/domain';
import { exportProjectBackup, importProjectBackup } from '@/core/lib/backup';
import { exportProjectToZpgs, importProjectFromZpgs } from '@/core/lib/package/zpgs';
import { getStorageUsage } from '@/core/lib/storage/usage';
import { formatBytes, randomId } from '@/core/lib/utils';
import type { Project, ProjectSummary } from '@/core/types/domain';
import { MobileHeader, PageBottom } from '@/mobile/shell/app-frame';
import { useMobileBack } from '@/mobile/shell/use-mobile-back';
import { Icon } from '@/mobile/ui/icons';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  IconButton,
  Progress,
  Sheet,
  Spinner,
  TextField,
  useToast,
} from '@/mobile/ui';
import { ListRow, ProjectCard } from '@/mobile/components/common';
import { saveExportFile } from '@/mobile/platform/files';

/** 通知侧栏与主页「项目有变化」——桌面版用同名事件，保持一致 */
function notifyProjectsChanged(): void {
  window.dispatchEvent(new Event('ps:projects-changed'));
}

export function ProjectsPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const [params, setParams] = useSearchParams();

  const [loading, setLoading] = useState(true);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [usage, setUsage] = useState<{ usage: number; quota: number } | null>(null);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);

  const [createOpen, setCreateOpen] = useState(params.get('new') === '1');
  const [draftName, setDraftName] = useState('');
  const [busy, setBusy] = useState(false);

  const [menuTarget, setMenuTarget] = useState<ProjectSummary | null>(null);
  const [renameTarget, setRenameTarget] = useState<ProjectSummary | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<ProjectSummary | null>(null);

  // 项目页上开着的都是弹层：搜索 → 新建 → 更多菜单 → 重命名 → 删除确认，
  // 按返回要一层层关掉，而不是直接退出应用（项目页是根 Tab）。
  useMobileBack(
    () => {
      if (deleteTarget) {
        setDeleteTarget(null);
        return true;
      }
      if (renameTarget) {
        setRenameTarget(null);
        return true;
      }
      if (menuTarget) {
        setMenuTarget(null);
        return true;
      }
      if (createOpen) {
        setCreateOpen(false);
        return true;
      }
      if (searchOpen) {
        setSearchOpen(false);
        return true;
      }
      return false;
    },
    Boolean(deleteTarget || renameTarget || menuTarget || createOpen || searchOpen),
  );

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
  }, [load]);

  // 从主页带 ?new=1 进来时直接弹新建
  useEffect(() => {
    if (params.get('new') === '1') {
      setCreateOpen(true);
      params.delete('new');
      setParams(params, { replace: true });
    }
  }, [params, setParams]);

  const filtered = useMemo(() => {
    const word = query.trim().toLowerCase();
    if (!word) return projects;
    return projects.filter((item) => item.name.toLowerCase().includes(word));
  }, [projects, query]);

  const handleCreate = async (): Promise<void> => {
    if (busy) return;
    const name = draftName.trim();
    if (!name) {
      toast('请输入项目名', undefined, 'bad');
      return;
    }
    setBusy(true);
    try {
      const project: Project = {
        id: randomId(),
        name,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        exportSettings: { ...DEFAULT_EXPORT_SETTINGS },
        schemaVersion: DOMAIN_SCHEMA_VERSION,
      };
      await ProjectRepository.create(project);
      localStorage.setItem(STORAGE_KEY_LAST_PROJECT, project.id);
      notifyProjectsChanged();
      setCreateOpen(false);
      setDraftName('');
      navigate(ROUTES.project(project.id));
    } catch (error) {
      toast('创建项目失败', (error as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const handleRename = async (): Promise<void> => {
    if (!renameTarget || busy) return;
    const name = renameDraft.trim();
    if (!name) {
      toast('请输入项目名', undefined, 'bad');
      return;
    }
    setBusy(true);
    try {
      await ProjectRepository.rename(renameTarget.id, name);
      setRenameTarget(null);
      await load();
      notifyProjectsChanged();
      toast('已重命名', undefined, 'good');
    } catch (error) {
      toast('重命名失败', (error as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (): Promise<void> => {
    if (!deleteTarget || busy) return;
    setBusy(true);
    try {
      await ProjectRepository.delete(deleteTarget.id);
      setDeleteTarget(null);
      await load();
      notifyProjectsChanged();
      toast('项目已删除', '照片与图片资源已一并清理', 'good');
    } catch (error) {
      toast('删除失败', (error as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  };

  const handleBackup = async (target: ProjectSummary): Promise<void> => {
    setMenuTarget(null);
    try {
      const json = await exportProjectBackup(target.id);
      if (!json) throw new Error('项目不存在');
      await saveExportFile(new Blob([json], { type: 'application/json' }), `${target.name}-备份.json`);
      toast('备份已生成', `含 ${target.photoCount} 张照片的原图与文案`, 'good');
    } catch (error) {
      toast('备份失败', (error as Error).message, 'bad');
    }
  };

  const handlePack = async (target: ProjectSummary): Promise<void> => {
    setMenuTarget(null);
    try {
      const result = await exportProjectToZpgs(target.id);
      if (!result) throw new Error('项目不存在');
      await saveExportFile(result.blob, result.fileName);
      toast('打包完成', result.fileName, 'good');
    } catch (error) {
      toast('打包失败', (error as Error).message, 'bad');
    }
  };

  const handleImport = async (file: File): Promise<void> => {
    setMenuTarget(null);
    try {
      if (/\.zpgs$/i.test(file.name)) {
        await importProjectFromZpgs(file);
      } else {
        const text = await file.text();
        await importProjectBackup(text);
      }
      await load();
      notifyProjectsChanged();
      toast('导入完成', undefined, 'good');
    } catch (error) {
      toast('导入失败', (error as Error).message, 'bad');
    }
  };

  return (
    <>
      <MobileHeader
        large
        title="项目"
        subtitle={loading ? '读取中…' : `${projects.length} 个项目 · ${formatBytes(usage?.usage ?? 0)}`}
        actions={
          <>
            <IconButton label="搜索项目" onClick={() => setSearchOpen((prev) => !prev)} active={searchOpen}>
              <Icon.search size={21} />
            </IconButton>
          </>
        }
      />

      {searchOpen && (
        <div className="px-4 pb-2 pt-1">
          <div
            className="flex items-center gap-2 px-3"
            style={{
              height: 44,
              background: 'var(--m-surface)',
              border: '1px solid var(--m-line-strong)',
              borderRadius: 'var(--m-r-sm)',
            }}
          >
            <Icon.search size={17} color="var(--m-ink-3)" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="按项目名搜索"
              className="w-full bg-transparent text-[15px] outline-none"
              style={{ color: 'var(--m-ink)' }}
              autoFocus
            />
            {query && (
              <button type="button" aria-label="清空" onClick={() => setQuery('')} className="m-press">
                <Icon.close size={16} color="var(--m-ink-3)" />
              </button>
            )}
          </div>
        </div>
      )}

      <main className="m-page-in">
        {loading ? (
          <div className="flex justify-center py-16">
            <Spinner size={22} />
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<Icon.folder size={36} />}
            title={query ? '没有匹配的项目' : '还没有项目'}
            description={query ? '换个词试试，或者清空搜索。' : '一个项目就是一本册子。先建一个，把照片丢进去。'}
            action={
              query ? (
                <Button onClick={() => setQuery('')}>清空搜索</Button>
              ) : (
                <Button variant="primary" onClick={() => setCreateOpen(true)}>
                  新建项目
                </Button>
              )
            }
          />
        ) : (
          <div className="grid grid-cols-2 gap-2.5 px-3">
            {filtered.map((project) => (
              <ProjectCard key={project.id} project={project} onMore={() => setMenuTarget(project)} />
            ))}
          </div>
        )}

        {usage && usage.quota > 0 && (
          <div className="mt-5 px-4">
            <div className="mb-1 flex items-center justify-between text-[11.5px]" style={{ color: 'var(--m-ink-3)' }}>
              <span>已用 {formatBytes(usage.usage)}</span>
              <span>可用约 {formatBytes(Math.max(0, usage.quota - usage.usage))}</span>
            </div>
            <Progress value={usage.quota > 0 ? usage.usage / usage.quota : 0} />
          </div>
        )}

        <div className="mt-5 px-4">
          <Button block variant="secondary" icon={<Icon.upload size={18} />} onClick={() => document.getElementById('ps-import-input')?.click()}>
            导入备份或打包文件
          </Button>
          <input
            id="ps-import-input"
            type="file"
            accept=".zpgs,.json"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void handleImport(file);
            }}
          />
        </div>

        <PageBottom extra={8} />
      </main>

      {/* 新建：浮动按钮比顶栏按钮更好按，也不会被滚动带走 */}
      <button
        type="button"
        aria-label="新建项目"
        onClick={() => setCreateOpen(true)}
        className="m-press fixed right-4 z-30 flex h-14 w-14 items-center justify-center rounded-full"
        style={{
          bottom: 'calc(var(--m-tabbar-h) + var(--m-safe-bottom) + 18px)',
          background: 'var(--m-copper)',
          color: '#fff',
          boxShadow: 'var(--m-shadow-2)',
        }}
      >
        <Icon.plus size={26} color="#fff" />
      </button>

      {/* 新建项目 */}
      <Sheet
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="新建项目"
        subtitle="一个项目 = 一本册子。名字之后还能改。"
        footer={
          <Button block size="lg" variant="primary" loading={busy} onClick={() => void handleCreate()}>
            创建并开始
          </Button>
        }
      >
        <div className="pb-2 pt-1">
          <TextField
            value={draftName}
            onChange={setDraftName}
            placeholder="例如：十一月的海"
            label="项目名"
            maxLength={40}
            autoFocus
          />
          <p className="mt-2 px-1 text-[12px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
            建议一次放 20–40 张：太少排不成册子，太多挑不完。
          </p>
        </div>
      </Sheet>

      {/* 项目菜单 */}
      <Sheet
        open={menuTarget !== null}
        onClose={() => setMenuTarget(null)}
        title={menuTarget?.name}
        subtitle={menuTarget ? `${menuTarget.photoCount} 张照片` : undefined}
      >
        <div className="-mx-5 pb-4">
          <ListRow
            icon={<Icon.edit size={19} />}
            title="重命名"
            onClick={() => {
              const target = menuTarget;
              setMenuTarget(null);
              if (target) {
                setRenameTarget(target);
                setRenameDraft(target.name);
              }
            }}
          />
          <ListRow
            icon={<Icon.download size={19} />}
            title="备份为 JSON"
            subtitle="含原图与文案，可在别的设备恢复"
            onClick={() => menuTarget && void handleBackup(menuTarget)}
          />
          <ListRow
            icon={<Icon.layers size={19} />}
            title="打包成 .zpgs"
            subtitle="整合归档，换机器时整包搬走"
            onClick={() => menuTarget && void handlePack(menuTarget)}
          />
          <ListRow
            icon={<Icon.trash size={19} />}
            title="删除项目"
            subtitle="照片与图片资源会一起清理"
            danger
            last
            onClick={() => {
              const target = menuTarget;
              setMenuTarget(null);
              setDeleteTarget(target);
            }}
          />
        </div>
      </Sheet>

      {/* 重命名 */}
      <Sheet
        open={renameTarget !== null}
        onClose={() => setRenameTarget(null)}
        title="重命名项目"
        footer={
          <Button block size="lg" variant="primary" loading={busy} onClick={() => void handleRename()}>
            保存
          </Button>
        }
      >
        <div className="pb-2 pt-1">
          <TextField value={renameDraft} onChange={setRenameDraft} label="项目名" maxLength={40} autoFocus />
        </div>
      </Sheet>

      <ConfirmDialog
        open={deleteTarget !== null}
        title="删除这个项目？"
        description={
          deleteTarget
            ? `「${deleteTarget.name}」及其 ${deleteTarget.photoCount} 张照片、全部文案会被删除，无法撤销。想留底可以先备份。`
            : undefined
        }
        confirmLabel="删除"
        danger
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleDelete()}
      />
    </>
  );
}
