/**
 * 全局任务胶囊：批量生成 / 补评分在后台跑时，除了工作台之外的任何一页都能看见。
 *
 * 之前任务状态长在工作台组件里，用户点返回去看照片库，页面一卸载进度就没了，
 * 而且清理函数还会把任务停掉。现在任务在模块级单例里跑（`support/ai-jobs`），
 * 这个胶囊就是它的唯一可见入口：进度、剩余时间的感觉、停止按钮。
 */
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import { getJobSnapshot, stopJob, subscribeJob } from '@/mobile/support/ai-jobs';
import type { JobSnapshot } from '@/mobile/support/ai-jobs';
import { Icon } from '@/mobile/ui/icons';
import { useToast } from '@/mobile/ui';

/** 工作台自己底部工具条上有进度，不重复显示 */
const SELF_PAGES = [/^\/projects\/[^/]+$/, /^\/studio\/[^/]+$/, /^\/flip\/[^/]+$/];

function label(job: JobSnapshot): string {
  if (job.kind === 'score') return `补评分 ${job.done}/${job.total}`;
  if (job.kind === 'regen') return `重生成 ${job.done}/${job.total}`;
  return `生成中 ${job.done}/${job.total}`;
}

export function JobPill() {
  const [job, setJob] = useState<JobSnapshot>(getJobSnapshot);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const toast = useToast();

  useEffect(() => subscribeJob((next) => setJob(next)), []);

  if (job.kind === null) return null;
  if (SELF_PAGES.some((pattern) => pattern.test(pathname))) return null;

  const ratio = job.total === 0 ? 0 : job.done / job.total;

  return (
    <div
      className="fixed inset-x-0 z-[60] flex justify-center px-3"
      style={{ bottom: 'calc(var(--m-tabbar-h) + var(--m-safe-bottom) + 10px)', pointerEvents: 'none' }}
    >
      <div
        className="flex w-full max-w-[420px] items-center gap-2 px-3 py-2"
        style={{
          pointerEvents: 'auto',
          background: 'var(--m-ink)',
          color: 'var(--m-bg)',
          borderRadius: 'var(--m-r-md)',
          boxShadow: 'var(--m-shadow-3)',
          animation: 'm-pop-in 200ms var(--m-ease-out) both',
        }}
      >
        <div className="min-w-0 flex-1" style={{ minWidth: 0 }}>
          <div className="flex items-baseline gap-2">
            <span className="text-[12.5px] font-medium">{job.stopping ? '正在停止…' : label(job)}</span>
            <span className="m-num text-[11px] opacity-60">{Math.round(ratio * 100)}%</span>
          </div>
          <div
            className="mt-1.5 overflow-hidden"
            style={{ height: 3, borderRadius: 999, background: 'rgba(255,255,255,0.18)' }}
          >
            <div
              style={{
                width: `${Math.round(ratio * 100)}%`,
                height: '100%',
                background: 'var(--m-copper)',
                transition: 'width 240ms var(--m-ease)',
              }}
            />
          </div>
        </div>
        {job.projectId ? (
          <button
            type="button"
            className="m-press shrink-0 px-2 py-1 text-[12px]"
            style={{ borderRadius: 'var(--m-r-xs)' }}
            onClick={() => navigate(`/projects/${job.projectId}`)}
          >
            查看
          </button>
        ) : null}
        <button
          type="button"
          aria-label="停止任务"
          className="m-press flex h-8 w-8 shrink-0 items-center justify-center"
          style={{ borderRadius: 999 }}
          onClick={() => {
            if (stopJob()) toast('正在停止…', '已在处理的照片会完成本次请求');
          }}
        >
          <Icon.close size={16} />
        </button>
      </div>
    </div>
  );
}
