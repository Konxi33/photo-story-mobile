// 手机端基础组件。
//
// 为什么自己写一套而不是搬电脑版的 Radix：
//   · Radix 的 Dialog/Select 都是为「鼠标 + 键盘 + 悬浮」设计的，手机上真正需要的是
//     底部抽屉、全屏页和点按即选，行为和焦点管理完全不同；
//   · 触屏的两个硬要求（点击区 ≥44px、按下必须有反馈）必须由原子组件保证，
//     否则每个页面都会漏；
//   · 手机包的体积也经不起把整套 Radix 拖进来。
//
// 所有组件共用 tokens.css 的变量；颜色、圆角、动效一律从变量取，不写死。

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';

/* ------------------------------------------------------------------ 按钮 */

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'quiet';
type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps {
  children?: ReactNode;
  onClick?: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  loading?: boolean;
  block?: boolean;
  icon?: ReactNode;
  /** 只放图标时用：给出可读名称（无障碍） */
  label?: string;
  className?: string;
  type?: 'button' | 'submit';
}

const BTN_BASE =
  'm-press inline-flex items-center justify-center gap-1.5 font-medium disabled:opacity-40 disabled:pointer-events-none select-none';

const BTN_VARIANT: Record<ButtonVariant, string> = {
  primary: 'text-white',
  secondary: 'border',
  ghost: '',
  danger: 'text-white',
  quiet: '',
};

const BTN_SIZE: Record<ButtonSize, string> = {
  sm: 'h-9 px-3 text-[13px] rounded-[var(--m-r-sm)]',
  // 44px 是触屏的最小可靠点击高度：低于它拇指会频繁点空
  md: 'h-11 px-4 text-[14px] rounded-[var(--m-r-sm)]',
  lg: 'h-[52px] px-5 text-[15px] rounded-[var(--m-r-md)]',
};

export function Button({
  children,
  onClick,
  variant = 'secondary',
  size = 'md',
  disabled,
  loading,
  block,
  icon,
  label,
  className = '',
  type = 'button',
}: ButtonProps) {
  const style: CSSProperties =
    variant === 'primary'
      ? { background: 'var(--m-copper)' }
      : variant === 'danger'
        ? { background: 'var(--m-bad)' }
        : variant === 'secondary'
          ? { background: 'var(--m-surface)', borderColor: 'var(--m-line-strong)' }
          : variant === 'quiet'
            ? { background: 'var(--m-surface-2)' }
            : { background: 'transparent' };

  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled || loading}
      aria-label={label}
      aria-busy={loading || undefined}
      className={`${BTN_BASE} ${BTN_VARIANT[variant]} ${BTN_SIZE[size]} ${
        block ? 'w-full' : ''
      } ${className}`}
      style={style}
    >
      {loading ? (
        <Spinner size={size === 'sm' ? 13 : 15} tone={variant === 'primary' ? 'light' : 'ink'} />
      ) : (
        icon
      )}
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ 图标按钮 */

export function IconButton({
  children,
  onClick,
  label,
  active,
  disabled,
  size = 44,
  tone = 'ink',
}: {
  children: ReactNode;
  onClick?: () => void;
  label: string;
  active?: boolean;
  disabled?: boolean;
  size?: number;
  tone?: 'ink' | 'copper' | 'muted';
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      className="m-press inline-flex shrink-0 items-center justify-center rounded-full disabled:opacity-40"
      style={{
        width: size,
        height: size,
        color:
          tone === 'copper'
            ? 'var(--m-copper)'
            : tone === 'muted'
              ? 'var(--m-ink-3)'
              : 'var(--m-ink)',
        background: active ? 'var(--m-copper-soft)' : 'transparent',
      }}
    >
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ 加载 */

export function Spinner({
  size = 16,
  tone = 'ink',
}: {
  size?: number;
  tone?: 'ink' | 'light' | 'copper';
}) {
  const color =
    tone === 'light' ? 'rgba(255,255,255,0.9)' : tone === 'copper' ? 'var(--m-copper)' : 'var(--m-ink-2)';
  return (
    <span
      role="status"
      aria-label="加载中"
      style={{
        width: size,
        height: size,
        border: `2px solid ${color}`,
        borderTopColor: 'transparent',
        borderRadius: '50%',
        display: 'inline-block',
        animation: 'm-spin 700ms linear infinite',
      }}
    />
  );
}

export function Skeleton({ height = 16, width = '100%', radius }: { height?: number | string; width?: number | string; radius?: number }) {
  return (
    <div
      className="m-skeleton"
      style={{ height, width, borderRadius: radius ?? 'var(--m-r-sm)' }}
    />
  );
}

/* ------------------------------------------------------------------ 底部抽屉 */

/**
 * 手机上的「弹窗」应该是底部抽屉：从下往上滑出，铺满宽度，
 * 高度随内容自增（最多 88% 屏高），顶部可拖动收起的把手只是视觉提示。
 *
 * 无障碍：抽屉打开时锁滚动、Esc/点遮罩关闭、焦点移到面板上。
 */
export function Sheet({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  full,
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  /** true 时铺满整屏（大表单、长列表） */
  full?: boolean;
}) {
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panelRef.current?.focus();
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center" role="presentation">
      <div
        className="absolute inset-0"
        style={{ background: 'rgba(14,12,10,0.44)', animation: 'm-fade-in 180ms var(--m-ease) both' }}
        onClick={onClose}
      />
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
        className="relative flex w-full flex-col outline-none"
        style={{
          maxHeight: full ? '100%' : '88%',
          height: full ? '100%' : undefined,
          background: 'var(--m-surface)',
          borderTopLeftRadius: 'var(--m-r-xl)',
          borderTopRightRadius: 'var(--m-r-xl)',
          paddingBottom: 'var(--m-safe-bottom)',
          boxShadow: 'var(--m-shadow-3)',
          animation: 'm-sheet-up 260ms var(--m-ease-out) both',
        }}
      >
        <div className="flex justify-center pt-2.5">
          <span
            aria-hidden
            style={{ width: 38, height: 4, borderRadius: 999, background: 'var(--m-line-strong)' }}
          />
        </div>
        {(title || subtitle) && (
          <header className="px-5 pt-3 pb-2">
            {title && (
              <h2 className="m-title text-[19px]" style={{ color: 'var(--m-ink)' }}>
                {title}
              </h2>
            )}
            {subtitle && (
              <p className="mt-1 text-[13px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
                {subtitle}
              </p>
            )}
          </header>
        )}
        <div className="m-scroll min-h-0 flex-1 px-5 pb-3">{children}</div>
        {footer && (
          <div className="border-t px-5 py-3" style={{ borderColor: 'var(--m-line)' }}>
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ 居中确认框 */

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = '确定',
  cancelLabel = '取消',
  danger,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center px-6" role="presentation">
      <div
        className="absolute inset-0"
        style={{ background: 'rgba(14,12,10,0.5)', animation: 'm-fade-in 160ms var(--m-ease) both' }}
        onClick={onCancel}
      />
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        className="relative w-full max-w-[340px] p-5"
        style={{
          background: 'var(--m-surface)',
          borderRadius: 'var(--m-r-lg)',
          boxShadow: 'var(--m-shadow-3)',
          animation: 'm-pop-in 200ms var(--m-ease-out) both',
        }}
      >
        <h2 className="m-title text-[17px]">{title}</h2>
        {description && (
          <div className="mt-2 text-[13.5px] leading-relaxed" style={{ color: 'var(--m-ink-2)' }}>
            {description}
          </div>
        )}
        <div className="mt-5 flex gap-2">
          <Button block onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button block variant={danger ? 'danger' : 'primary'} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ 分段控件 */

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  size = 'md',
}: {
  value: T;
  options: Array<{ value: T; label: string; disabled?: boolean }>;
  onChange: (next: T) => void;
  size?: 'sm' | 'md';
}) {
  return (
    <div
      role="tablist"
      className="flex w-full gap-1 p-1"
      style={{ background: 'var(--m-surface-2)', borderRadius: 'var(--m-r-sm)' }}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            role="tab"
            aria-selected={active}
            disabled={option.disabled}
            onClick={() => onChange(option.value)}
            className="m-press flex-1 truncate font-medium disabled:opacity-40"
            style={{
              height: size === 'sm' ? 32 : 38,
              borderRadius: 'calc(var(--m-r-sm) - 3px)',
              background: active ? 'var(--m-surface)' : 'transparent',
              color: active ? 'var(--m-ink)' : 'var(--m-ink-3)',
              boxShadow: active ? 'var(--m-shadow-1)' : 'none',
              fontSize: size === 'sm' ? 12.5 : 13.5,
            }}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ 开关 */

export function Toggle({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="m-press relative shrink-0 disabled:opacity-40"
      style={{
        width: 50,
        height: 30,
        borderRadius: 999,
        background: checked ? 'var(--m-copper)' : 'var(--m-line-strong)',
        transition: 'background-color var(--m-dur-2) var(--m-ease)',
      }}
    >
      <span
        style={{
          position: 'absolute',
          top: 3,
          left: checked ? 23 : 3,
          width: 24,
          height: 24,
          borderRadius: 999,
          background: '#fff',
          boxShadow: 'var(--m-shadow-1)',
          transition: 'left var(--m-dur-2) var(--m-ease)',
        }}
      />
    </button>
  );
}

/* ------------------------------------------------------------------ 行式设置项 */

export function SettingRow({
  title,
  description,
  control,
  onClick,
  last,
}: {
  title: ReactNode;
  description?: ReactNode;
  control?: ReactNode;
  onClick?: () => void;
  last?: boolean;
}) {
  const content = (
    <>
      <div className="min-w-0 flex-1">
        <div className="text-[14.5px] font-medium leading-snug">{title}</div>
        {description && (
          <div className="mt-0.5 text-[12.5px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
            {description}
          </div>
        )}
      </div>
      {control && <div className="shrink-0 pl-3">{control}</div>}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="m-press flex w-full items-center gap-2 px-4 py-3 text-left"
        style={{ borderBottom: last ? 'none' : '1px solid var(--m-line)' }}
      >
        {content}
      </button>
    );
  }

  return (
    <div
      className="flex w-full items-center gap-2 px-4 py-3"
      style={{ borderBottom: last ? 'none' : '1px solid var(--m-line)' }}
    >
      {content}
    </div>
  );
}

/* ------------------------------------------------------------------ 输入 */

export function TextField({
  value,
  onChange,
  placeholder,
  label,
  type = 'text',
  multiline,
  rows = 4,
  maxLength,
  suffix,
  inputMode,
  autoFocus,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  label?: string;
  type?: 'text' | 'password' | 'number';
  multiline?: boolean;
  rows?: number;
  maxLength?: number;
  suffix?: ReactNode;
  inputMode?: 'text' | 'numeric' | 'decimal' | 'email' | 'url';
  autoFocus?: boolean;
}) {
  const id = useId();
  const shared = {
    id,
    value,
    placeholder,
    maxLength,
    autoFocus,
    inputMode,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      onChange(event.target.value),
    className: 'w-full min-w-0 bg-transparent text-[15px] outline-none placeholder:opacity-45',
    style: { color: 'var(--m-ink)' } as CSSProperties,
  };

  return (
    <div>
      {label && (
        <label htmlFor={id} className="mb-1.5 block text-[12.5px] font-medium" style={{ color: 'var(--m-ink-2)' }}>
          {label}
        </label>
      )}
      <div
        className="flex items-center gap-2 px-3.5"
        style={{
          minHeight: multiline ? undefined : 46,
          background: 'var(--m-surface)',
          border: '1px solid var(--m-line-strong)',
          borderRadius: 'var(--m-r-sm)',
        }}
      >
        {multiline ? (
          <textarea {...shared} rows={rows} className={shared.className + ' py-2.5 resize-none'} />
        ) : (
          <input {...shared} type={type === 'password' ? 'password' : 'text'} style={{ ...shared.style, height: 44 }} />
        )}
        {suffix}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ 空状态 */

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-8 py-14 text-center">
      {icon && <div style={{ color: 'var(--m-ink-3)' }}>{icon}</div>}
      <div className="m-title mt-3 text-[17px]">{title}</div>
      {description && (
        <p className="mt-2 max-w-[280px] text-[13px] leading-relaxed" style={{ color: 'var(--m-ink-3)' }}>
          {description}
        </p>
      )}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

/* ------------------------------------------------------------------ 标签 */

export function Chip({
  children,
  active,
  onClick,
  tone = 'neutral',
}: {
  children: ReactNode;
  active?: boolean;
  onClick?: () => void;
  tone?: 'neutral' | 'copper' | 'good' | 'warn' | 'bad';
}) {
  const palette = {
    neutral: { bg: 'var(--m-surface-2)', fg: 'var(--m-ink-2)' },
    copper: { bg: 'var(--m-copper-soft)', fg: 'var(--m-copper-ink)' },
    good: { bg: 'var(--m-good-a14)', fg: 'var(--m-good)' },
    warn: { bg: 'var(--m-warn-a16)', fg: 'var(--m-warn)' },
    bad: { bg: 'var(--m-bad-a14)', fg: 'var(--m-bad)' },
  }[tone];

  const className = 'm-press inline-flex shrink-0 items-center gap-1 whitespace-nowrap px-3 text-[12.5px] font-medium';
  const style: CSSProperties = {
    height: 32,
    borderRadius: 999,
    background: active ? 'var(--m-ink)' : palette.bg,
    color: active ? 'var(--m-bg)' : palette.fg,
  };

  if (!onClick) return <span className={className} style={style}>{children}</span>;
  return (
    <button type="button" onClick={onClick} className={className} style={style} aria-pressed={active}>
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ 进度条 */

export function Progress({ value, tone = 'copper' }: { value: number; tone?: 'copper' | 'ink' }) {
  const ratio = Math.max(0, Math.min(1, value));
  return (
    <div
      role="progressbar"
      aria-valuenow={Math.round(ratio * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
      style={{ height: 4, borderRadius: 999, background: 'var(--m-line)', overflow: 'hidden' }}
    >
      <div
        style={{
          width: `${ratio * 100}%`,
          height: '100%',
          background: tone === 'copper' ? 'var(--m-copper)' : 'var(--m-ink)',
          transition: 'width var(--m-dur-3) var(--m-ease)',
        }}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ 轻提示 */

interface ToastItem {
  id: number;
  title: string;
  description?: string;
  tone: 'info' | 'good' | 'bad';
}

const ToastContext = createContext<((title: string, description?: string, tone?: ToastItem['tone']) => void) | null>(
  null,
);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);

  const push = useCallback((title: string, description?: string, tone: ToastItem['tone'] = 'info') => {
    const id = (seq.current += 1);
    setItems((prev) => [...prev.slice(-2), { id, title, description, tone }]);
    window.setTimeout(() => {
      setItems((prev) => prev.filter((item) => item.id !== id));
    }, 3200);
  }, []);

  return (
    <ToastContext.Provider value={push}>
      {children}
      <div
        className="pointer-events-none fixed inset-x-0 z-[80] flex flex-col items-center gap-2 px-4"
        style={{ bottom: 'calc(var(--m-safe-bottom) + 78px)' }}
        aria-live="polite"
      >
        {items.map((item) => (
          <div
            key={item.id}
            className="pointer-events-auto w-full max-w-[380px] px-4 py-3"
            style={{
              background: 'var(--m-ink)',
              color: 'var(--m-bg)',
              borderRadius: 'var(--m-r-sm)',
              boxShadow: 'var(--m-shadow-3)',
              animation: 'm-pop-in 200ms var(--m-ease-out) both',
            }}
          >
            <div className="flex items-start gap-2">
              <span
                aria-hidden
                className="mt-1.5 shrink-0"
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 999,
                  background:
                    item.tone === 'good' ? 'var(--m-good)' : item.tone === 'bad' ? 'var(--m-bad)' : 'var(--m-copper)',
                }}
              />
              <div className="min-w-0">
                <div className="text-[13.5px] font-medium leading-snug">{item.title}</div>
                {item.description && (
                  <div className="mt-0.5 text-[12px] leading-snug opacity-70">{item.description}</div>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const push = useContext(ToastContext);
  if (!push) {
    return () => {
      /* 没有 Provider 时静默：提示不该让页面崩 */
    };
  }
  return push;
}

/* ------------------------------------------------------------------ 下拉选择 */

export function SelectSheet<T extends string>({
  open,
  title,
  value,
  options,
  onSelect,
  onClose,
}: {
  open: boolean;
  title: string;
  value: T;
  options: Array<{ value: T; label: string; hint?: string; disabled?: boolean }>;
  onSelect: (next: T) => void;
  onClose: () => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} title={title}>
      <div className="pb-4">
        {options.map((option) => {
          const active = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              disabled={option.disabled}
              onClick={() => {
                onSelect(option.value);
                onClose();
              }}
              className="m-press flex min-h-[52px] w-full items-center justify-between gap-3 border-b px-1 text-left disabled:opacity-40"
              style={{ borderColor: 'var(--m-line)' }}
            >
              <span className="min-w-0">
                <span className="block text-[15px]" style={{ color: active ? 'var(--m-copper)' : 'var(--m-ink)' }}>
                  {option.label}
                </span>
                {option.hint && (
                  <span className="mt-0.5 block text-[12px] leading-snug" style={{ color: 'var(--m-ink-3)' }}>
                    {option.hint}
                  </span>
                )}
              </span>
              {active && (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
                  <path d="M5 13l4 4L19 7" stroke="var(--m-copper)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
            </button>
          );
        })}
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ 滑杆 */

export function Slider({
  value,
  min,
  max,
  step = 1,
  onChange,
  label,
  format,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (next: number) => void;
  label?: string;
  format?: (value: number) => string;
}) {
  return (
    <div>
      {label && (
        <div className="mb-1 flex items-baseline justify-between">
          <span className="text-[12.5px]" style={{ color: 'var(--m-ink-2)' }}>
            {label}
          </span>
          <span className="m-num text-[12.5px]" style={{ color: 'var(--m-ink-3)' }}>
            {format ? format(value) : value}
          </span>
        </div>
      )}
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        onChange={(event) => onChange(Number(event.target.value))}
        className="w-full"
        style={{ height: 32 }}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ 工具 */

export function useMounted() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted;
}

/** 防抖：搜索框、滑杆之类连续输入只跑最后一次 */
export function useDebounced<T>(value: T, delay = 220): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

/** 视口高度：安卓软键盘弹出时 CSS 的 100vh 不会变，只能自己量 */
export function useViewportHeight(): number {
  const [height, setHeight] = useState(() =>
    typeof window === 'undefined' ? 800 : window.innerHeight,
  );
  useEffect(() => {
    const update = (): void => setHeight(window.innerHeight);
    window.addEventListener('resize', update);
    window.visualViewport?.addEventListener('resize', update);
    return () => {
      window.removeEventListener('resize', update);
      window.visualViewport?.removeEventListener('resize', update);
    };
  }, []);
  return height;
}

export function useLongPress(onLongPress: () => void, ms = 480) {
  const timer = useRef<number | null>(null);
  const clear = useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);
  const start = useCallback(() => {
    clear();
    timer.current = window.setTimeout(() => {
      timer.current = null;
      onLongPress();
    }, ms);
  }, [clear, ms, onLongPress]);
  return useMemo(() => ({ onPointerDown: start, onPointerUp: clear, onPointerLeave: clear, onPointerCancel: clear }), [start, clear]);
}
