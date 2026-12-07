// 全局错误边界。
//
// 手机上最难受的事故是「整页白屏、什么都没说、只能卸载重装」——
// 一个页面里某个组件抛错，React 会把整棵树卸掉。
// 这里做三件事：
//   1 按页面兜底：某页炸了只有那一页显示错误卡，底栏和返回还能用
//   2 把最近一次错误留在 localStorage，重启后「兼容性自检」页能读到，
//     否则用户来反馈时你什么线索都没有
//   3 抓住 window.onerror / unhandledrejection（异步里抛的错边界拦不住）
import { Component, type ErrorInfo, type ReactNode } from 'react';

import { APP_VERSION_LABEL } from '@/core/config/app';
import { Button } from '@/mobile/ui';
import { Icon } from '@/mobile/ui/icons';

export const LAST_ERROR_KEY = 'ps:last-error';

export interface ErrorRecord {
  message: string;
  stack?: string;
  where: string;
  at: number;
  version: string;
  ua: string;
}

/** 记一笔最近的错误，供「兼容性自检」页展示与复制 */
export function recordError(record: Omit<ErrorRecord, 'at' | 'version' | 'ua'>): void {
  try {
    localStorage.setItem(
      LAST_ERROR_KEY,
      JSON.stringify({
        ...record,
        at: Date.now(),
        version: APP_VERSION_LABEL,
        ua: typeof navigator === 'undefined' ? '' : navigator.userAgent,
      } satisfies ErrorRecord),
    );
  } catch {
    // 存储满了也不能因为记录日志再炸一次
  }
}

export function readLastError(): ErrorRecord | null {
  try {
    const raw = localStorage.getItem(LAST_ERROR_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ErrorRecord;
    return typeof parsed?.message === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

export function clearLastError(): void {
  try {
    localStorage.removeItem(LAST_ERROR_KEY);
  } catch {
    // 同上
  }
}

function describe(error: unknown): { message: string; stack?: string } {
  if (error instanceof Error) return { message: error.message || error.name, stack: error.stack };
  if (typeof error === 'string') return { message: error };
  try {
    return { message: JSON.stringify(error) };
  } catch {
    return { message: String(error) };
  }
}

/** 友好提示：把内核类错误翻译成人话，其余原样给技术细节 */
function friendly(message: string): { title: string; hint: string } {
  if (/ResizeObserver loop/i.test(message)) {
    return { title: '这一页渲染时出了点问题', hint: '多半是屏幕旋转或键盘弹出时触发的，返回再进来一次通常就好。' };
  }
  if (/out of memory|allocation failed|Array buffer allocation/i.test(message)) {
    return { title: '内存不够用了', hint: '这一页的照片太多。先返回，把照片分批处理，或者到「存储与备份」清一下空间。' };
  }
  if (/is not a function|is not defined|Cannot read propert/i.test(message)) {
    return {
      title: '这台手机的系统内核可能太旧',
      hint: '界面用到了较新的网页特性。更新「Android System WebView」后重开应用，多数情况能解决。',
    };
  }
  if (/QuotaExceededError|quota/i.test(message)) {
    return { title: '手机存储空间不足', hint: '先到「存储与备份」清理回收站和残留图片，或删掉不用的项目。' };
  }
  return { title: '这一页出错了', hint: '不是你的操作问题。返回再进一次；如果每次都这样，把下面的信息发给我。' };
}

interface Props {
  children: ReactNode;
  /** 变化时自动复位（用来在切换路由后清掉上一页的错误） */
  resetKey?: string;
  /** 出错时的兜底说明，默认是通用文案 */
  label?: string;
}

interface State {
  error: { message: string; stack?: string } | null;
  copied: 'idle' | 'ok' | 'fail';
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, copied: 'idle' };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: describe(error), copied: 'idle' };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    const described = describe(error);
    recordError({
      message: described.message,
      stack: [described.stack, info.componentStack].filter(Boolean).join('\n\n'),
      where: this.props.label ?? 'page',
    });
  }

  componentDidUpdate(prev: Props): void {
    if (this.state.error && prev.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  private copyDetail = (): void => {
    const detail = [
      `版本：${APP_VERSION_LABEL}`,
      `页面：${this.props.label ?? '未知'}`,
      `错误：${this.state.error?.message ?? ''}`,
      '',
      this.state.error?.stack ?? '',
    ].join('\n');
    const done = () => this.setState({ copied: 'ok' });
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(detail).then(done, () => this.legacyCopy(detail));
      return;
    }
    this.legacyCopy(detail);
  };

  private legacyCopy(text: string): void {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.left = '-9999px';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      document.body.removeChild(area);
      this.setState({ copied: 'ok' });
    } catch {
      this.setState({ copied: 'fail' });
    }
  }

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    const text = friendly(error.message);
    return (
      <div className="px-4 py-10">
        <div className="m-card px-5 py-6">
          <div
            className="mx-auto flex h-12 w-12 items-center justify-center rounded-full"
            style={{ background: 'var(--m-bad-a12)', color: 'var(--m-bad)' }}
          >
            <Icon.warning size={22} />
          </div>
          <h2 className="m-title mt-4 text-center text-[17px]">{text.title}</h2>
          <p
            className="mt-2 text-center text-[12.5px] leading-[1.7]"
            style={{ color: 'var(--m-ink-2)' }}
          >
            {text.hint}
          </p>
          <div className="mt-4 grid gap-2">
            <Button
              variant="primary"
              block
              onClick={() => {
                if (window.history.length > 1) window.history.back();
                else window.location.hash = '#/home';
              }}
            >
              返回上一页
            </Button>
            <Button
              block
              onClick={() => {
                window.location.hash = '#/home';
                this.setState({ error: null, copied: 'idle' });
              }}
            >
              回到主页
            </Button>
            <Button variant="ghost" block onClick={this.copyDetail}>
              {this.state.copied === 'ok'
                ? '已复制，可以发给开发者'
                : this.state.copied === 'fail'
                  ? '复制失败，请截图'
                  : '复制错误信息'}
            </Button>
          </div>
          <details className="mt-4">
            <summary className="text-[12px]" style={{ color: 'var(--m-ink-3)' }}>
              技术细节
            </summary>
            <pre
              className="mt-2 overflow-auto rounded-[var(--m-r-xs)] p-2.5 text-[10.5px] leading-[1.5]"
              style={{
                background: 'var(--m-surface-2)',
                color: 'var(--m-ink-2)',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                maxHeight: 180,
              }}
            >
              {error.message}
            </pre>
          </details>
        </div>
      </div>
    );
  }
}

/** 异步里抛出的错边界接不住，这里兜一层；只记录，不打扰用户 */
export function installGlobalErrorTrap(): () => void {
  const onError = (event: ErrorEvent): void => {
    const described = describe(event.error ?? event.message);
    // 老内核里 ResizeObserver 的循环告警会刷屏，记一条就够
    if (/ResizeObserver loop/i.test(described.message)) return;
    recordError({ message: described.message, stack: described.stack, where: 'window.onerror' });
  };
  const onRejection = (event: PromiseRejectionEvent): void => {
    const described = describe(event.reason);
    if (/ResizeObserver loop/i.test(described.message)) return;
    recordError({ message: described.message, stack: described.stack, where: 'unhandledrejection' });
  };
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  return () => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
  };
}
