// src/mobile/support/polyfills.ts
//
// 安卓 9 那批机器（红米 8A 等）出厂的系统 WebView 版本可能很旧：
// Chrome 6x 缺 matchAll / flatMap / Object.fromEntries / replaceAll / .at，
// 而这几样在核心代码里用得很自然。语法层由 vite 的 target: es2017 转译，
// 内置方法则只能在这里补 —— 否则页面一进来就 TypeError，表现就是「白屏打不开」。
//
// 这里只补真正会被执行到的少量方法，不引 core-js 整包（体积 100KB+ 不值）。

type AnyFn = (...args: never[]) => unknown;

function define(target: object, name: string, value: unknown): void {
  if (Object.prototype.hasOwnProperty.call(target, name)) return;
  Object.defineProperty(target, name, { value, writable: true, configurable: true });
}

/** [].flatMap —— Chrome 69 */
export function polyfillArrayFlat(): void {
  const proto = Array.prototype as unknown as Record<string, unknown>;
  if (typeof proto['flatMap'] !== 'function') {
    define(proto, 'flatMap', function flatMap<T, R>(this: T[], cb: (v: T, i: number, a: T[]) => R | R[]): R[] {
      const out: R[] = [];
      for (let i = 0; i < this.length; i += 1) {
        const mapped = cb(this[i] as T, i, this);
        if (Array.isArray(mapped)) out.push(...(mapped as R[]));
        else out.push(mapped as R);
      }
      return out;
    });
  }
  if (typeof proto['flat'] !== 'function') {
    define(proto, 'flat', function flat<T>(this: T[]): T[] {
      const out: T[] = [];
      const walk = (arr: unknown[]): void => {
        for (const item of arr) {
          if (Array.isArray(item)) walk(item);
          else out.push(item as T);
        }
      };
      walk(this as unknown[]);
      return out;
    });
  }
  if (typeof proto['at'] !== 'function') {
    define(proto, 'at', function at<T>(this: T[], index: number): T | undefined {
      const i = Math.trunc(index) || 0;
      return i < 0 ? this[this.length + i] : this[i];
    });
  }
}

/** String.prototype.matchAll —— Chrome 73；replaceAll —— Chrome 85 */
export function polyfillString(): void {
  const proto = String.prototype as unknown as Record<string, unknown>;
  if (typeof proto['matchAll'] !== 'function') {
    define(proto, 'matchAll', function matchAll(this: string, re: RegExp) {
      const flags = re.flags.includes('g') ? re.flags : re.flags + 'g';
      const regex = new RegExp(re.source, flags);
      const matches: RegExpExecArray[] = [];
      let m: RegExpExecArray | null;
      while ((m = regex.exec(this)) !== null) {
        matches.push(m);
        if (m[0] === '') regex.lastIndex += 1;
      }
      return matches[Symbol.iterator]();
    });
  }
  if (typeof proto['replaceAll'] !== 'function') {
    define(proto, 'replaceAll', function replaceAll(
      this: string,
      search: string | RegExp,
      replacement: string,
    ): string {
      if (typeof search === 'string') return this.split(search).join(replacement);
      const flags = search.flags.includes('g') ? search.flags : search.flags + 'g';
      return this.replace(new RegExp(search.source, flags), replacement);
    });
  }
  if (typeof proto['at'] !== 'function') {
    define(proto, 'at', function at(this: string, index: number): string | undefined {
      const i = Math.trunc(index) || 0;
      return i < 0 ? this[this.length + i] : this[i];
    });
  }
}

/** Object.fromEntries —— Chrome 73 */
export function polyfillObject(): void {
  const obj = Object as unknown as Record<string, unknown>;
  if (typeof obj['fromEntries'] !== 'function') {
    define(Object, 'fromEntries', function fromEntries(entries: Iterable<[string, unknown]>) {
      const out: Record<string, unknown> = {};
      for (const [k, v] of entries) out[k] = v;
      return out;
    });
  }
}

/** Promise.allSettled —— Chrome 76 */
export function polyfillPromise(): void {
  const proto = Promise as unknown as Record<string, unknown>;
  if (typeof proto['allSettled'] !== 'function') {
    define(Promise, 'allSettled', function allSettled<T>(items: Iterable<T | Promise<T>>) {
      return Promise.all(
        Array.from(items).map((item) =>
          Promise.resolve(item).then(
            (value) => ({ status: 'fulfilled', value }),
            (reason) => ({ status: 'rejected', reason }),
          ),
        ),
      );
    });
  }
}

/** queueMicrotask —— Chrome 71 */
export function polyfillMicrotask(): void {
  if (typeof globalThis.queueMicrotask === 'function') return;
  (globalThis as unknown as Record<string, unknown>)['queueMicrotask'] = (fn: () => void): void => {
    Promise.resolve().then(fn);
  };
}

/** Object.entries / Object.values —— Chrome 54 */
export function polyfillObjectStatics(): void {
  if (typeof Object.entries !== 'function') {
    define(Object, 'entries', function entries(obj: Record<string, unknown>) {
      const out: [string, unknown][] = [];
      for (const key in obj) {
        if (Object.prototype.hasOwnProperty.call(obj, key)) out.push([key, obj[key]]);
      }
      return out;
    });
  }
  if (typeof Object.values !== 'function') {
    define(Object, 'values', function values(obj: Record<string, unknown>) {
      const out: unknown[] = [];
      for (const key in obj) {
        if (Object.prototype.hasOwnProperty.call(obj, key)) out.push(obj[key]);
      }
      return out;
    });
  }
}

/** String.prototype.padStart / padEnd —— Chrome 57 */
export function polyfillStringPad(): void {
  const proto = String.prototype as unknown as Record<string, unknown>;
  if (typeof proto['padStart'] !== 'function') {
    define(proto, 'padStart', function padStart(this: string, length: number, fill?: string) {
      const target = Math.trunc(length) || 0;
      const pad = fill === undefined ? ' ' : String(fill);
      let text = String(this);
      if (text.length >= target || pad.length === 0) return text;
      while (text.length < target) text = pad.slice(0, target - text.length) + text;
      return text;
    });
  }
  if (typeof proto['padEnd'] !== 'function') {
    define(proto, 'padEnd', function padEnd(this: string, length: number, fill?: string) {
      const target = Math.trunc(length) || 0;
      const pad = fill === undefined ? ' ' : String(fill);
      let text = String(this);
      if (text.length >= target || pad.length === 0) return text;
      while (text.length < target) text += pad.slice(0, target - text.length);
      return text;
    });
  }
}

/** NodeList.prototype.forEach —— Chrome 51；Element.matches —— 老内核用 msMatchesSelector */
export function polyfillDomBasics(): void {
  const scope = globalThis as unknown as {
    NodeList?: { prototype: Record<string, unknown> };
    Element?: { prototype: Record<string, unknown> };
  };
  const listProto = scope.NodeList?.prototype;
  if (listProto && typeof listProto['forEach'] !== 'function') {
    define(listProto, 'forEach', function forEach<T>(
      this: ArrayLike<T>,
      cb: (value: T, index: number, list: ArrayLike<T>) => void,
      thisArg?: unknown,
    ) {
      for (let i = 0; i < this.length; i += 1) cb.call(thisArg, this[i] as T, i, this);
    });
  }

  const element = scope.Element?.prototype;
  if (element && typeof element['matches'] !== 'function') {
    const legacy = element['webkitMatchesSelector'] ?? element['msMatchesSelector'];
    if (typeof legacy === 'function') define(element, 'matches', legacy);
  }
  if (element && typeof element['closest'] !== 'function' && typeof element['matches'] === 'function') {
    define(element, 'closest', function closest(this: Element, selector: string): Element | null {
      let node: Element | null = this;
      while (node && node.nodeType === 1) {
        if (node.matches(selector)) return node;
        node = node.parentElement;
      }
      return null;
    });
  }
}

/**
 * IntersectionObserver —— Chrome 51。
 * 工作台、照片库、评分页都靠它做「滚到底再续一批」；没有它这些页面会一次挂满所有照片，
 * 老机器上直接卡死。降级实现：滚到页面底部附近就把所有剩余项放出来（不追求精准）。
 */
export function polyfillIntersectionObserver(): void {
  if (typeof (globalThis as Record<string, unknown>)['IntersectionObserver'] === 'function') return;

  type Callback = (entries: IntersectionObserverEntry[], observer: unknown) => void;

  class SimpleIntersectionObserver {
    private readonly callback: Callback;
    private readonly targets: Element[] = [];
    private readonly rootMargin: number;
    private listening = false;

    constructor(callback: Callback, options?: { root?: Element | Document | null; rootMargin?: string }) {
      this.callback = callback;
      this.rootMargin = parseRootMargin(options?.rootMargin);
    }

    observe(target: Element): void {
      if (this.targets.indexOf(target) >= 0) return;
      this.targets.push(target);
      if (!this.listening) {
        this.listening = true;
        window.addEventListener('scroll', this.check, { passive: true });
        window.addEventListener('resize', this.check);
        setTimeout(this.check, 0);
      }
    }

    unobserve(target: Element): void {
      const index = this.targets.indexOf(target);
      if (index >= 0) this.targets.splice(index, 1);
    }

    disconnect(): void {
      this.targets.length = 0;
      if (this.listening) {
        this.listening = false;
        window.removeEventListener('scroll', this.check);
        window.removeEventListener('resize', this.check);
      }
    }

    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }

    private check = (): void => {
      const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
      const limit = viewportHeight + this.rootMargin;
      const entries = this.targets
        .filter((target) => target.isConnected !== false)
        .map((target) => {
          const rect = target.getBoundingClientRect();
          const ratio = rect.bottom < 0 || rect.top > viewportHeight ? 0 : 1;
          return {
            target,
            isIntersecting: rect.top <= limit && rect.bottom >= -this.rootMargin,
            intersectionRatio: ratio,
            boundingClientRect: rect,
            intersectionRect: rect,
            rootBounds: null,
            time: Date.now(),
          } as unknown as IntersectionObserverEntry;
        });
      if (entries.length > 0) this.callback(entries, this);
    };
  }

  (globalThis as unknown as Record<string, unknown>)['IntersectionObserver'] =
    SimpleIntersectionObserver;
}

function parseRootMargin(value?: string): number {
  if (!value) return 0;
  const first = value.trim().split(/\s+/)[0] ?? '0px';
  const px = parseFloat(first);
  return Number.isFinite(px) ? px : 0;
}

/**
 * ResizeObserver —— Chrome 64。
 * 手机端只在自定义侧栏指示条用过（本次无），但个别第三方库会探测；补一个空实现防止崩。
 */
export function polyfillResizeObserver(): void {
  if (typeof (globalThis as Record<string, unknown>)['ResizeObserver'] === 'function') return;
  class SimpleResizeObserver {
    private readonly callback: (entries: unknown[], observer: unknown) => void;
    private readonly targets: Element[] = [];

    constructor(callback: (entries: unknown[], observer: unknown) => void) {
      this.callback = callback;
    }

    observe(target: Element): void {
      if (this.targets.indexOf(target) >= 0) return;
      this.targets.push(target);
      setTimeout(() => {
        if (this.targets.indexOf(target) < 0) return;
        const rect = target.getBoundingClientRect();
        this.callback([{ target, contentRect: rect }], this);
      }, 0);
    }

    unobserve(target: Element): void {
      const index = this.targets.indexOf(target);
      if (index >= 0) this.targets.splice(index, 1);
    }

    disconnect(): void {
      this.targets.length = 0;
    }
  }
  (globalThis as unknown as Record<string, unknown>)['ResizeObserver'] = SimpleResizeObserver;
}

/** requestIdleCallback —— Chrome 47；没有就退回 setTimeout */
export function polyfillIdleCallback(): void {
  const scope = globalThis as unknown as Record<string, unknown>;
  if (typeof scope['requestIdleCallback'] !== 'function') {
    scope['requestIdleCallback'] = (fn: (deadline: { didTimeout: boolean; timeRemaining: () => number }) => void): number =>
      setTimeout(() => fn({ didTimeout: false, timeRemaining: () => 8 }), 1) as unknown as number;
  }
  if (typeof scope['cancelIdleCallback'] !== 'function') {
    scope['cancelIdleCallback'] = (handle: number): void => {
      clearTimeout(handle as unknown as ReturnType<typeof setTimeout>);
    };
  }
}

/** structuredClone —— Chrome 98；只用于纯数据（照片元信息、设置对象） */
export function polyfillStructuredClone(): void {
  if (typeof globalThis.structuredClone === 'function') return;
  (globalThis as unknown as Record<string, unknown>)['structuredClone'] = (value: unknown): unknown =>
    value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

/**
 * AbortSignal.timeout —— Chrome 103。
 * `src/core/lib/api/export-audit.ts:249` 与 `layout-review.ts:167` 靠它给模型调用兜底超时，
 * 老内核上没有这个方法会直接 TypeError，导出体检/版面评审整条链路走不通。
 */
export function polyfillAbortSignalTimeout(): void {
  // 自己也要判空：`AbortSignal` 本身在老内核上就可能不存在（Chrome 66 才有），
  // 直接 `const signal = AbortSignal` 会让补丁自己在模块初始化时抛 ReferenceError，
  // 比它要修的问题还严重。先兜住类型，再兜住方法。
  const ctor = (globalThis as unknown as Record<string, unknown>)['AbortSignal'];
  if (!ctor) return;
  const signal = ctor as Record<string, unknown>;
  if (typeof signal['timeout'] === 'function') return;
  signal['timeout'] = (ms: number): AbortSignal => {
    const controller = new AbortController();
    setTimeout(() => {
      controller.abort(new DOMException('Timed out', 'TimeoutError'));
    }, ms);
    return controller.signal;
  };
}

// 放一个没人用的导出，避免纯副作用模块被 tree-shake 掉
export const POLYFILL_TAG: AnyFn = (() => undefined) as unknown as AnyFn;

let installed = false;

/** 一次性装好全部兜底；重复调用无副作用 */
export function installPolyfills(): void {
  if (installed) return;
  installed = true;
  polyfillArrayFlat();
  polyfillString();
  polyfillObject();
  polyfillPromise();
  polyfillMicrotask();
  polyfillStructuredClone();
  polyfillAbortSignalTimeout();
  polyfillObjectStatics();
  polyfillStringPad();
  polyfillDomBasics();
  polyfillIntersectionObserver();
  polyfillResizeObserver();
  polyfillIdleCallback();
}
