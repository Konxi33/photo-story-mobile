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
  const signal = AbortSignal as unknown as Record<string, unknown>;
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
}
