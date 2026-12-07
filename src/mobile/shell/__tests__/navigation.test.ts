// 返回模型的纯函数测试：parentOf 管「上一层是谁」，decideBack 管「这次该回退还是跳父级」。
// 这两件是用户反馈「返回的上一页不是自己认为的上一页」的核心，所以单独钉住。

import { beforeEach, describe, expect, it } from 'vitest';

import {
  consumePopNavigation,
  decideBack,
  getPreviousPathname,
  goBack,
  goTab,
  hasBrowserHistory,
  isEntryInto,
  isRootTab,
  notePathname,
  notePopState,
  normalizePath,
  parentOf,
  resetNavigationMemory,
} from '@/mobile/shell/navigation';

beforeEach(() => {
  resetNavigationMemory();
});

describe('parentOf', () => {
  it('根 Tab 没有上一层', () => {
    expect(parentOf('/home')).toBeNull();
    expect(parentOf('/projects')).toBeNull();
    expect(parentOf('/gallery')).toBeNull();
    expect(parentOf('/settings')).toBeNull();
    expect(parentOf('/')).toBeNull();
  });

  it('项目内的阶段工具都回项目列表', () => {
    for (const path of ['/score', '/review', '/compare', '/lab', '/growth', '/themes', '/book']) {
      expect(parentOf(path)).toBe('/projects');
    }
  });

  it('设置下的两个页面回设置', () => {
    expect(parentOf('/trash')).toBe('/settings');
    expect(parentOf('/changelog')).toBe('/settings');
  });

  it('详情页回到它的上一层而不是根', () => {
    expect(parentOf('/projects/abc')).toBe('/projects');
    expect(parentOf('/studio/abc')).toBe('/projects/abc');
    expect(parentOf('/flip/abc')).toBe('/projects/abc');
  });

  it('未知路由回主页，不会被当成退出', () => {
    expect(parentOf('/nope/deep')).toBe('/home');
  });

  it('末尾斜杠不影响判断', () => {
    expect(parentOf('/projects/')).toBeNull();
    expect(parentOf('/trash/')).toBe('/settings');
    expect(parentOf('/studio/a%2Fb')).toBe('/projects/a%2Fb');
  });
});

describe('normalizePath / isRootTab', () => {
  it('去掉多余的末尾斜杠', () => {
    expect(normalizePath('/projects/')).toBe('/projects');
    expect(normalizePath('/projects///')).toBe('/projects');
    expect(normalizePath('/')).toBe('/');
    expect(normalizePath('')).toBe('/');
  });

  it('只有四个根 Tab 算根', () => {
    expect(isRootTab('/home')).toBe(true);
    expect(isRootTab('/gallery/')).toBe(true);
    expect(isRootTab('/score')).toBe(false);
    expect(isRootTab('/projects/abc')).toBe(false);
  });
});

describe('decideBack：路由决定落点', () => {
  it('上一页就是父级时走历史回退（保留滚动与转场）', () => {
    const decision = decideBack('/score', { previous: '/projects', hasHistory: true });
    expect(decision).toEqual({ kind: 'history' });
  });

  it('从工作台直接进评分页时，返回到项目列表而不是工作台', () => {
    // 这是用户原话里「返回的上一页不是自己认为的上一页」的典型场景
    const decision = decideBack('/score', { previous: '/projects/abc', hasHistory: true });
    expect(decision).toEqual({ kind: 'route', to: '/projects' });
  });

  it('深链/刷新进来历史只有一条时也不退出应用，落到父级', () => {
    const decision = decideBack('/trash', { previous: null, hasHistory: false });
    expect(decision).toEqual({ kind: 'route', to: '/settings' });
  });

  it('Tab 之间来回点之后按返回，不依赖历史直接回到父级', () => {
    const decision = decideBack('/projects/abc', {
      previous: '/settings',
      hasHistory: true,
    });
    expect(decision).toEqual({ kind: 'route', to: '/projects' });
  });

  it('成书/翻页允许回到它们的入口页', () => {
    expect(decideBack('/book', { previous: '/projects/abc', hasHistory: true })).toEqual({
      kind: 'history',
    });
    expect(decideBack('/flip/abc', { previous: '/book', hasHistory: true })).toEqual({
      kind: 'history',
    });
  });

  it('根 Tab 上直接退出应用，避免在设置与回收站之间打转', () => {
    expect(decideBack('/settings', { previous: '/trash', hasHistory: true })).toEqual({
      kind: 'exit',
    });
    expect(decideBack('/projects', { previous: '/gallery', hasHistory: true })).toEqual({
      kind: 'exit',
    });
    expect(decideBack('/home', { previous: null, hasHistory: false })).toEqual({ kind: 'exit' });
  });

  it('非根页永远不会直接退出应用', () => {
    for (const path of ['/score', '/studio/abc', '/projects/abc', '/trash', '/book']) {
      expect(decideBack(path, { previous: null, hasHistory: false }).kind).not.toBe('exit');
    }
  });
});

describe('goBack / goTab 把决策落到 navigate', () => {
  it('history 决策调用 navigate(-1)', () => {
    const calls: unknown[][] = [];
    const navigate = ((...args: unknown[]) => {
      calls.push(args);
    }) as never;

    notePathname('/projects');
    notePathname('/score');
    const decision = goBack(navigate, '/score', true);

    expect(decision).toEqual({ kind: 'history' });
    expect(calls).toEqual([[-1]]);
  });

  it('route 决策用 replace 跳到父级，不堆历史', () => {
    const calls: unknown[][] = [];
    const navigate = ((...args: unknown[]) => {
      calls.push(args);
    }) as never;

    notePathname('/projects/abc');
    notePathname('/score');
    const decision = goBack(navigate, '/score', true);

    expect(decision).toEqual({ kind: 'route', to: '/projects' });
    expect(calls).toEqual([['/projects', { replace: true }]]);
  });

  it('根 Tab 上退出决策不会调用 navigate', () => {
    const calls: unknown[][] = [];
    const navigate = ((...args: unknown[]) => {
      calls.push(args);
    }) as never;

    notePathname('/home');
    const decision = goBack(navigate, '/home', false);

    expect(decision).toEqual({ kind: 'exit' });
    expect(calls).toEqual([]);
  });

  it('Tab 切到根 Tab 用 replace，切到子页保留历史', () => {
    const calls: unknown[][] = [];
    const navigate = ((...args: unknown[]) => {
      calls.push(args);
    }) as never;

    goTab(navigate, '/gallery', '/projects');
    goTab(navigate, '/projects/abc', '/gallery');
    goTab(navigate, '/gallery', '/gallery');

    expect(calls).toEqual([
      ['/gallery', { replace: true }],
      ['/projects/abc', { replace: false }],
    ]);
  });
});

describe('记忆与 popstate', () => {
  it('notePathname 记住的是「当前页之前停在哪」', () => {
    notePathname('/projects');
    // 第一个页面没有上一页
    expect(getPreviousPathname()).toBeNull();
    notePathname('/score');
    expect(getPreviousPathname()).toBe('/projects');
    notePathname('/projects/abc');
    expect(getPreviousPathname()).toBe('/score');
  });

  it('重复记录同一路径不会推进记忆', () => {
    notePathname('/projects');
    notePathname('/score');
    notePathname('/score');
    notePathname('/score/');
    expect(getPreviousPathname()).toBe('/projects');
  });

  it('popstate 标记只被消费一次', () => {
    expect(consumePopNavigation()).toBe(false);
    notePopState();
    expect(consumePopNavigation()).toBe(true);
    expect(consumePopNavigation()).toBe(false);
  });

  it('没有 history.state.idx 时用内部层数判断能否回退', () => {
    // jsdom 的 history.state 默认是 null，走内部计数分支
    expect(hasBrowserHistory()).toBe(false);
    notePathname('/projects');
    notePathname('/score');
    expect(hasBrowserHistory()).toBe(true);
  });

  it('isEntryInto 只对入口页成立', () => {
    expect(isEntryInto('/book', '/projects/abc')).toBe(true);
    expect(isEntryInto('/book', '/gallery')).toBe(false);
    expect(isEntryInto('/score', '/projects/abc')).toBe(false);
    expect(isEntryInto('/studio/abc', '/home')).toBe(true);
  });
});
