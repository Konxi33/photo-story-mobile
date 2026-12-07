// 「检查更新」抽屉：手机版自己从 Gitee 拉新版 APK 并调起系统安装器。
//
// 为什么要有这东西：电脑版能在设置里查 GitHub / Gitee 上的新版并下载安装，
// 手机上以前只能自己去浏览器里翻仓库 —— 这个抽屉把这件事补上。
//
// 状态机（一个 `stage` 字段走完）：
//   idle → checking → (latest | found | error)
//   found → downloading（百分比 + 可取消）→ ready（去安装 / 去开权限）
//   ready → installing（安装器已拉起，抽屉关掉，用户去系统里确认）
//
// 三条界面规则：
//   · 只显示人话，不显示 HTTP 状态码和异常栈（都收在 updater.ts 里翻译过了）；
//   · 每家状态都能「重试」或者「关掉」，不会卡死在一个空抽屉里；
//   · 浏览器里打开（不是原生包）时明确说「这里装不了」，不让用户白下载几十 MB。
//
// 样式只用 var(--m-*) 令牌，不写死颜色；组件全部来自 @/mobile/ui。

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { APP_VERSION_LABEL } from '@/core/config/app';
import { formatBytes } from '@/core/lib/utils';
import { Icon } from '@/mobile/ui/icons';
import { Button, Chip, EmptyState, Progress, Sheet, Spinner, Toggle, useToast } from '@/mobile/ui';

import {
  checkForMobileUpdate,
  checkInstallPermission,
  describeApkSize,
  describePublishedAt,
  discardApk,
  getUpdateSnapshot,
  installApk,
  isNativePlatform,
  maybeAutoCheck,
  openInstallPermissionSettings,
  readAutoCheck,
  startApkDownload,
  subscribeUpdateState,
  updateRepo,
  writeAutoCheck,
} from '@/mobile/platform/updater';
import type { ApkDownloadHandle, InstallPermission, MobileUpdateInfo, MobileUpdateOutcome } from '@/mobile/platform/updater';

type Stage = 'idle' | 'checking' | 'latest' | 'norelease' | 'found' | 'downloading' | 'ready' | 'installing' | 'error';

interface DownloadState {
  bytes: number;
  total: number;
}

export function UpdateSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const [stage, setStage] = useState<Stage>('idle');
  const [info, setInfo] = useState<MobileUpdateInfo | null>(null);
  const [error, setError] = useState<{ title: string; description: string } | null>(null);
  const [progress, setProgress] = useState<DownloadState>({ bytes: 0, total: 0 });
  const [permission, setPermission] = useState<InstallPermission | null>(null);
  const [apkPath, setApkPath] = useState<string | undefined>(undefined);
  const [notesOpen, setNotesOpen] = useState(false);

  const downloadRef = useRef<ApkDownloadHandle | null>(null);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const runCheck = useCallback(async () => {
    setStage('checking');
    setError(null);
    const outcome: MobileUpdateOutcome = await checkForMobileUpdate({ force: true });
    if (!aliveRef.current) return;

    if (!outcome.ok) {
      setError(outcome.error ? { title: outcome.error.title, description: outcome.error.description } : null);
      setStage('error');
      return;
    }

    setInfo(outcome.info ?? null);
    if (outcome.hasUpdate && outcome.info) {
      setStage(outcome.info.asset ? 'found' : 'error');
      // 版本比本机高、却没有 .m.apk：发布方漏传了手机包，得说清楚而不是让按钮点下去下个空
      if (!outcome.info.asset) {
        const version = outcome.info.latest;
        setError({
          title: '发现 ' + outcome.info.latestLabel + '，但还没有手机安装包',
          description:
            'Gitee 上这一条发布是手机版的，但附件里只有电脑版安装包。请等发布方补上安卓包（文件名形如「照片故事-' +
            version +
            '.m.apk」）后再点一次「检查更新」。',
        });
      }
      return;
    }
    // 从来没发过手机版：不能说「已是最新」，那会让用户以为手机版一直在更新
    setStage(outcome.noMobileRelease === true ? 'norelease' : 'latest');
  }, []);

  // 每次打开都重新检查一次：用户点「检查更新」就是为了知道现在有没有新版
  useEffect(() => {
    if (!open) {
      // 关掉时把没在用的缓存包删掉，别让缓存目录越堆越大
      if (stage === 'ready' || stage === 'found') {
        const orphan = apkPath;
        setApkPath(undefined);
        void discardApk(orphan);
      }
      setStage('idle');
      setProgress({ bytes: 0, total: 0 });
      setNotesOpen(false);
      return;
    }
    void runCheck();
    // 只跟 open 走：runCheck 是稳定的
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, runCheck]);

  const startDownload = useCallback(async () => {
    if (!info?.asset) return;
    if (!isNativePlatform()) {
      setError({
        title: '浏览器里不能安装应用',
        description: '这是网页预览版，下载下来也没法安装。请用手机上的「照片故事」打开再检查更新。',
      });
      setStage('error');
      return;
    }

    setProgress({ bytes: 0, total: info.asset.size ?? 0 });
    setStage('downloading');

    const handle = startApkDownload(info.asset, {
      onProgress: (next) => {
        if (!aliveRef.current) return;
        setProgress({ bytes: next.bytes, total: next.total });
      },
    });
    downloadRef.current = handle;

    const result = await handle.promise;
    downloadRef.current = null;
    if (!aliveRef.current) return;

    if (result.cancelled) {
      setStage('found');
      setProgress({ bytes: 0, total: 0 });
      return;
    }
    if (!result.ok) {
      setError({ title: '下载没成功', description: result.error ?? '原因不明，重试一次看看。' });
      setStage('error');
      return;
    }

    setApkPath(result.filePath);
    const next = await checkInstallPermission();
    if (!aliveRef.current) return;
    setPermission(next);
    setStage('ready');
  }, [info]);

  const cancelDownload = useCallback(() => {
    downloadRef.current?.cancel();
    downloadRef.current = null;
    setStage('found');
    setProgress({ bytes: 0, total: 0 });
  }, []);

  const doInstall = useCallback(async () => {
    if (!apkPath) return;

    if (permission?.needsPermission) {
      const opened = await openInstallPermissionSettings();
      if (!opened) {
        toast('打不开系统设置', '请到「设置 → 应用 → 照片故事 → 安装未知应用」里手动允许', 'bad');
        return;
      }
      toast('请打开允许开关', '允许「照片故事」安装应用后，回到这里点「去安装」', 'info');
      return;
    }

    setStage('installing');
    const result = await installApk(apkPath);
    if (!aliveRef.current) return;

    if (!result.ok) {
      setError({ title: '没能拉起安装器', description: result.error ?? '系统没有响应，重启手机后再试。' });
      setStage('error');
      return;
    }
    toast('已打开安装界面', '在系统弹窗里点「安装」就完成了', 'good');
    onClose();
  }, [apkPath, permission, toast, onClose]);

  const ratio = progress.total > 0 ? Math.min(1, progress.bytes / progress.total) : 0;
  const percent = Math.round(ratio * 100);
  const published = describePublishedAt(info?.publishedAt ?? null);
  const apkSize = describeApkSize(info?.asset ?? null);

  const footer = useMemo(() => {
    if (stage === 'found') {
      return (
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} block>
            以后再说
          </Button>
          <Button onClick={() => void startDownload()} block>
            下载并安装
          </Button>
        </div>
      );
    }
    if (stage === 'ready') {
      return (
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} block>
            稍后
          </Button>
          <Button onClick={() => void doInstall()} block>
            {permission?.needsPermission ? '去开启权限' : '去安装'}
          </Button>
        </div>
      );
    }
    if (stage === 'error') {
      return (
        <div className="flex gap-2">
          <Button variant="secondary" onClick={onClose} block>
            关闭
          </Button>
          <Button onClick={() => void runCheck()} block>
            重试
          </Button>
        </div>
      );
    }
    if (stage === 'latest' || stage === 'norelease') {
      return (
        <Button variant="secondary" onClick={onClose} block>
          知道了
        </Button>
      );
    }
    return null;
  }, [stage, onClose, startDownload, doInstall, permission, runCheck]);

  return (
    <Sheet open={open} onClose={onClose} title="检查更新" subtitle={`直接查 ${updateRepo.label} 上的手机版发布`} footer={footer}>
      {stage === 'idle' || stage === 'checking' ? (
        <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
          <Spinner size={26} tone="copper" />
          <div className="m-title mt-4 text-[16px]">正在问 Gitee…</div>
          <p className="mt-1.5 text-[12.5px]" style={{ color: 'var(--m-ink-3)' }}>
            当前 {APP_VERSION_LABEL}，最多等 15 秒
          </p>
        </div>
      ) : null}

      {stage === 'latest' ? (
        <EmptyState
          icon={<Icon.check size={30} color="var(--m-good)" />}
          title="已经是最新版本"
          description={`当前 ${APP_VERSION_LABEL}，Gitee 上没有更新的手机版。有新版本时这里会直接显示，不用自己去翻仓库。`}
        />
      ) : null}

      {stage === 'norelease' ? (
        <EmptyState
          icon={<Icon.info size={28} color="var(--m-ink-3)" />}
          title="Gitee 上还没有手机版安装包"
          description={
            `本机是 ${APP_VERSION_LABEL}。仓库里目前只有电脑版的发布，手机版还没往上传过 APK —— ` +
            '所以这次查不到新版本，不是检查失败。等发布了手机版，这里会自动显示出来。'
          }
        />
      ) : null}

      {stage === 'error' && error ? (
        <EmptyState
          icon={<Icon.warning size={28} color="var(--m-warn)" />}
          title={error.title}
          description={error.description}
        />
      ) : null}

      {stage === 'found' || stage === 'downloading' || stage === 'ready' || stage === 'installing' ? (
        <div className="pb-2">
          <div className="flex items-center gap-2">
            <span className="m-num text-[26px] leading-none" style={{ color: 'var(--m-copper-ink)' }}>
              {info?.latestLabel ?? ''}
            </span>
            <Chip tone="copper">有新版本</Chip>
          </div>
          <p className="mt-2 text-[12.5px]" style={{ color: 'var(--m-ink-3)' }}>
            当前 {info?.currentLabel ?? APP_VERSION_LABEL} → 最新 {info?.latestLabel ?? ''}
          </p>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Chip tone="neutral">来源 {updateRepo.label}</Chip>
            {apkSize ? <Chip tone="neutral">{apkSize}</Chip> : <Chip tone="neutral">大小待发布方补</Chip>}
            {published ? <Chip tone="neutral">{published}</Chip> : null}
          </div>

          {stage === 'downloading' ? (
            <div className="mt-5">
              <div className="mb-2 flex items-baseline justify-between">
                <span className="text-[13px]" style={{ color: 'var(--m-ink-2)' }}>
                  {progress.total > 0 ? `下载中 ${percent}%` : '下载中…'}
                </span>
                <span className="m-num text-[12px]" style={{ color: 'var(--m-ink-3)' }}>
                  {progress.total > 0
                    ? `${formatBytes(progress.bytes)} / ${formatBytes(progress.total)}`
                    : formatBytes(progress.bytes)}
                </span>
              </div>
              <Progress value={ratio} />
              <Button variant="secondary" block className="mt-4" onClick={cancelDownload}>
                取消下载
              </Button>
            </div>
          ) : null}

          {stage === 'ready' ? (
            <div
              className="mt-5 rounded-xl px-3.5 py-3"
              style={{ background: 'var(--m-surface-2)', border: '1px solid var(--m-line)' }}
            >
              <div className="text-[13.5px] font-medium" style={{ color: 'var(--m-ink)' }}>
                {permission?.needsPermission ? '还差一步：允许安装' : '安装包已下载好'}
              </div>
              <p className="mt-1 text-[12.5px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
                {permission?.needsPermission
                  ? permission.legacy
                    ? '这台手机的安卓版本没有单独的授权页，点「去安装」后系统会自己弹窗问你「是否允许安装」。'
                    : '安卓要求你在系统里允许「照片故事」安装应用。点下面的按钮会直接跳到那个开关，打开后回来再点一次。'
                  : '点「去安装」会打开系统安装界面；装完新版本覆盖原来的，照片和项目都不会丢。'}
              </p>
            </div>
          ) : null}

          {stage === 'installing' ? (
            <div className="mt-5 flex items-center gap-2.5">
              <Spinner size={18} />
              <span className="text-[13px]" style={{ color: 'var(--m-ink-2)' }}>
                正在打开系统安装界面…
              </span>
            </div>
          ) : null}

          <button
            type="button"
            onClick={() => setNotesOpen((prev) => !prev)}
            className="m-press mt-5 flex w-full items-center justify-between py-2 text-left"
            style={{ borderTop: '1px solid var(--m-line)' }}
            aria-expanded={notesOpen}
          >
            <span className="text-[13.5px] font-medium" style={{ color: 'var(--m-ink)' }}>
              更新说明
            </span>
            <Icon.chevronDown
              size={16}
              color="var(--m-ink-3)"
              style={{ transform: notesOpen ? 'rotate(180deg)' : 'none', transition: 'transform var(--m-dur-2) var(--m-ease)' }}
            />
          </button>
          {notesOpen ? (
            <pre
              className="m-scroll max-h-56 overflow-auto whitespace-pre-wrap break-words text-[12.5px] leading-relaxed"
              style={{ color: 'var(--m-ink-2)', fontFamily: 'inherit' }}
            >
              {info?.notes ? info.notes : '这一版没有写更新说明。'}
            </pre>
          ) : null}
        </div>
      ) : null}
    </Sheet>
  );
}

/* ------------------------------------------------------------------ 启动静默检查 */

/**
 * 启动时的静默检查（<UpdateWatcher/>）。
 *
 * 挂在 App.tsx 的最外层，只要有页面在用（包括全屏的工作台、排版台）
 * 就一定能走到；内部按 24 小时节流，失败静默，不会打扰用户。
 */
export function UpdateWatcher(): null {
  useEffect(() => {
    void maybeAutoCheck();
  }, []);
  return null;
}

/** 设置页那行「检查更新」右侧的徽标数据：有没有新版本、上次什么时候查的 */
export function useUpdateBadge(): { hasUpdate: boolean; latestLabel: string | null; checkedAt: number | null; auto: boolean } {
  const snapshot = useSyncExternalStore(subscribeUpdateState, getUpdateSnapshot, getUpdateSnapshot);
  return { hasUpdate: snapshot.hasUpdate, latestLabel: snapshot.latestLabel, checkedAt: snapshot.checkedAt, auto: snapshot.auto };
}

/** 「启动时自动检查」开关，读写 localStorage 并广播出去 */
export function AutoCheckToggle() {
  const [auto, setAuto] = useState(() => readAutoCheck());
  useEffect(() => {
    setAuto(readAutoCheck());
  }, []);
  return (
    <Toggle
      checked={auto}
      label="启动时自动检查"
      onChange={(next) => {
        setAuto(next);
        writeAutoCheck(next);
      }}
    />
  );
}
