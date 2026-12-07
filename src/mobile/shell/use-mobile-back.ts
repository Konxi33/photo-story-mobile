// 返回事件的接线（只在 App 层挂一次）。
//
// 以前的链法是：AppFrame 里 useEffect 挂 backButton，而 AppFrame 在嵌套 Routes 里，
// 每次路由切换都会重新挂载 → 反复 add/remove 监听；三个全屏页（工作台/排版台/翻页）
// 根本不套 AppFrame，于是安卓返回键在全屏页上要么没反应要么被系统直接退出应用。
// 现在统一提到 App 层：一个监听、覆盖全部路由，页面只需要按需注册「关弹层」。
//
// 顺序与原生一致：先让最上层的页面/弹层消费（registerBackHandler 注册的 LIFO），
// 没有页面消费才按「父级模型」退页；根 Tab 上连按两次才退出。

import { useCallback, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { App } from '@capacitor/app';

import { exitApp, isNative, registerBackHandler, runBackHandlers } from '@/mobile/platform/native';
import { useToast } from '@/mobile/ui';

import { decideBack, notePopState, notePathname, type BackDecision } from './navigation';

/** 连按两次返回才退出应用的窗口 */
const EXIT_WINDOW_MS = 3000;

/**
 * 页面里注册「返回键先关什么」。
 *
 * handler 存在 ref 里，所以传内联箭头函数也不会每次 render 重新注册；
 * enabled 为 false 时不注册（例如弹层没打开）。
 * 返回 true 表示这次返回已被消费。
 */
export function useMobileBack(handler: () => boolean, enabled = true): void {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!enabled) return;
    return registerBackHandler(() => handlerRef.current());
  }, [enabled]);
}

/**
 * App 层返回桥：安卓物理返回键 + 浏览器 popstate 记忆。
 * 必须在 Router 内部调用一次（App.tsx 里）。
 */
export function useAppBackBridge(): { back: () => BackDecision } {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const toast = useToast();

  const pathRef = useRef(pathname);
  pathRef.current = pathname;

  const toastRef = useRef(toast);
  toastRef.current = toast;

  const lastExitRef = useRef(0);

  // 记住「上一次访问的页面」，父级模型判定要用
  useEffect(() => {
    notePathname(pathname);
  }, [pathname]);

  const back = useCallback((): BackDecision => {
    if (runBackHandlers()) return { kind: 'history' };

    const decision = decideBack(pathRef.current);
    if (decision.kind === 'history') {
      navigate(-1);
      return decision;
    }
    if (decision.kind === 'route') {
      navigate(decision.to, { replace: true });
      return decision;
    }

    // 根 Tab：连按两次才退出，避免误触把应用关掉
    const now = Date.now();
    if (now - lastExitRef.current <= EXIT_WINDOW_MS) {
      void exitApp();
      lastExitRef.current = 0;
      return decision;
    }
    lastExitRef.current = now;
    toastRef.current('再按一次退出', '数据已经存好了，下次打开还是这里');
    return decision;
  }, [navigate]);

  const backRef = useRef(back);
  backRef.current = back;

  useEffect(() => {
    const onPop = (): void => notePopState();
    window.addEventListener('popstate', onPop);
    window.addEventListener('hashchange', onPop);

    let listener: { remove: () => void } | undefined;
    let disposed = false;
    void App.addListener('backButton', () => {
      backRef.current();
    })
      .then((handle) => {
        if (disposed) handle.remove();
        else listener = handle;
      })
      .catch(() => {
        /* 浏览器里没有原生返回键，忽略 */
      });

    // 浏览器里没法触发原生返回键，留一个调试入口给自动化脚本（真机不用）
    if (!isNative()) {
      (window as unknown as { __psBack?: () => string }).__psBack = () => {
        const decision = backRef.current();
        return decision.kind === 'route' ? `route:${decision.to}` : decision.kind;
      };
    }

    return () => {
      disposed = true;
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('hashchange', onPop);
      listener?.remove();
      delete (window as unknown as { __psBack?: unknown }).__psBack;
    };
  }, []);

  return { back };
}
