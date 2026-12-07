// 外观层的手机端入口：文件名与用法都跟核心一致，但多一件事 ——
// 状态栏。电脑版靠 Electron 桥同步标题栏，手机端靠 Capacitor 的 StatusBar。

import {
  applyAppearance,
  readStoredAppearance,
  resolveDark,
  systemPrefersDark,
  type Appearance,
} from '@/core/lib/appearance';

export type { Appearance };
export { applyAppearance, resolveDark, systemPrefersDark };

export const DEFAULT_APPEARANCE: Appearance = {
  darkMode: false,
  themeMode: 'system',
  glass: false,
  glassBlur: 24,
  fontFamily: 'round',
};

export function readAppearance(): Appearance {
  return readStoredAppearance();
}
