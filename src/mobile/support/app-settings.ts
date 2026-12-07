// 应用设置的读取与保存。
//
// 电脑版把设置拆在两处：AI 配置在服务端文件，其余在 IndexedDB 的 kv 'app:settings'。
// 手机端没有服务端，但**这个拆分原样保留** —— core 里的业务代码就是按这个契约写的，
// 复用同一套 mergeAppSettings 才能保证「保存一部分设置」不会把表单外的字段清掉。

import { useCallback, useEffect, useState } from 'react';

import { DEFAULT_APP_SETTINGS, STORAGE_KEY_APP_SETTINGS } from '@/core/config/app';
import { mergeAppSettings, saveAppSettings } from '@/core/lib/app-settings';
import { KvRepository } from '@/core/lib/db';
import type { AppSettings } from '@/core/types/domain';

export { mergeAppSettings, saveAppSettings };

/** 一次读出设置；没有存过就返回默认值 */
export async function loadSettings(): Promise<AppSettings> {
  try {
    const stored = await KvRepository.get<AppSettings>(STORAGE_KEY_APP_SETTINGS);
    return mergeAppSettings(stored, {});
  } catch {
    return DEFAULT_APP_SETTINGS;
  }
}

/** 组件里读设置：一次加载，之后可以用 reload() 主动刷新 */
export function useAppSettings(): {
  settings: AppSettings;
  loading: boolean;
  reload: () => Promise<void>;
  update: (patch: Partial<AppSettings>) => Promise<AppSettings>;
} {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    const next = await loadSettings();
    setSettings(next);
    setLoading(false);
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const update = useCallback(async (patch: Partial<AppSettings>) => {
    const next = await saveAppSettings(patch);
    setSettings(next);
    return next;
  }, []);

  return { settings, loading, reload, update };
}

/** 设置被别处保存后通知本页（设置页保存完，其它页要跟着变） */
export const SETTINGS_EVENT = 'ps:settings-saved';

export function broadcastSettings(settings: AppSettings): void {
  window.dispatchEvent(new CustomEvent(SETTINGS_EVENT, { detail: settings }));
}

export function useSettingsBroadcast(handler: (settings: AppSettings) => void): void {
  useEffect(() => {
    const listener = (event: Event): void => {
      const detail = (event as CustomEvent<AppSettings>).detail;
      if (detail) handler(detail);
    };
    window.addEventListener(SETTINGS_EVENT, listener);
    return () => window.removeEventListener(SETTINGS_EVENT, listener);
  }, [handler]);
}
