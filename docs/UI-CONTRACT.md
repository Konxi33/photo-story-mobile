# 手机端 UI 契约（写页面前必读）

工程：`C:\sheyingruanjian-mobile`（Vite + React19 + TS strict + Tailwind4）。
桌面参照版：`C:\sheyingruanjian\src\app\<page>\page.tsx`（只读参考，**不要改桌面工程**）。
目标：功能 1:1 照搬，UI/排版/动效全部按手机重做（不是把桌面版缩小）。

## 硬规则

1. 只用 `src/mobile/ui` 里的组件与 `src/mobile/ui/icons.tsx` 的 `Icon.*`；不要引入 lucide-react、Radix、sonner。
2. 颜色/圆角/间距/动效**只能**用 `src/mobile/styles/tokens.css` 的 `--m-*` 变量（`var(--m-ink)` 等），不要写死十六进制。
3. 点击区 ≥ 44×44；可点元素加 `m-press`（按下缩放反馈）。
4. 动效只用 transform/opacity，时长 150–280ms，缓动 `var(--m-ease)`。
5. 业务逻辑一律调用 `src/core/...` 的现有函数，**不要重写**；类型从 `src/core/types/domain` 取。
6. 每个页面导出恰好一个组件，文件名与 `src/mobile/App.tsx` 的 import 完全对应（见下）。
7. 文案中文，语气克制、具体，不要营销腔。
8. 写完必须 `cd C:\sheyingruanjian-mobile && npx tsc -b` 通过（你自己的文件不能报错）。

## 页面清单（App.tsx 已按此 import，签名必须完全一致）

| 文件 | 导出 | 路由 |
|---|---|---|
| `src/mobile/pages/home.tsx` | `HomePage` | `/`、`/home` |
| `src/mobile/pages/projects.tsx` | `ProjectsPage` | `/projects` |
| `src/mobile/pages/workbench.tsx` | `WorkbenchPage` | `/projects/:projectId`（全屏，无底栏） |
| `src/mobile/pages/gallery.tsx` | `GalleryPage` | `/gallery` |
| `src/mobile/pages/settings.tsx` | `SettingsPage` | `/settings` |
| `src/mobile/pages/score.tsx` | `ScorePage` | `/score` |
| `src/mobile/pages/review.tsx` | `ReviewPage` | `/review` |
| `src/mobile/pages/book.tsx` | `BookPage` | `/book` |
| `src/mobile/pages/studio.tsx` | `StudioPage` | `/studio/:projectId`（全屏，无底栏） |
| `src/mobile/pages/flip.tsx` | `FlipPage` | `/flip/:projectId`（全屏，无底栏） |
| `src/mobile/pages/compare.tsx` | `ComparePage` | `/compare` |
| `src/mobile/pages/growth.tsx` | `GrowthPage` | `/growth` |
| `src/mobile/pages/lab.tsx` | `LabPage` | `/lab` |
| `src/mobile/pages/themes.tsx` | `ThemesPage` | `/themes` |
| `src/mobile/pages/trash.tsx` | `TrashPage` | `/trash` |
| `src/mobile/pages/changelog.tsx` | `ChangelogPage` | `/changelog` |
| `src/mobile/pages/not-found.tsx` | `NotFoundPage` | `*` |

## 组件 API（`@/mobile/ui`）

```ts
Button({children?, onClick?, variant?: 'primary'|'secondary'|'ghost'|'danger'|'quiet', size?: 'sm'|'md'|'lg', disabled?, loading?, block?, icon?: ReactNode, label?, className?, type?})
IconButton({children, onClick?, label: string, active?, disabled?, size?: number = 44, tone?: 'ink'|'copper'|'muted'})
Spinner({size?: number, tone?: 'ink'|'light'|'copper'})
Skeleton({height?: number|string, width?: number|string, radius?: number})
Sheet({open, onClose, title?, subtitle?, children, footer?, full?})            // 底部抽屉
ConfirmDialog({open, title, description?, confirmLabel?, cancelLabel?, danger?, onConfirm, onCancel})
Segmented<T extends string>({value, options: {value,label,disabled?}[], onChange, size?: 'sm'|'md'})
Toggle({checked, onChange, label, disabled?})
SettingRow({title, description?, control?, onClick?, last?})
TextField({value, onChange, placeholder?, label?, type?: 'text'|'password'|'number', multiline?, rows?, maxLength?, suffix?, inputMode?, autoFocus?})
EmptyState({icon?, title, description?, action?})
Chip({children, active?, onClick?, tone?: 'neutral'|'copper'|'good'|'warn'|'bad'})
Progress({value: 0..1, tone?: 'copper'|'ink'})
SelectSheet<T extends string>({open, title, value, options: {value,label,hint?,disabled?}[], onSelect, onClose})
Slider({value, min, max, step?, onChange, label?, format?: (v:number)=>string})
useToast() -> (title, description?, tone?: 'info'|'good'|'bad') => void
useMounted() / useDebounced(value, delay) / useViewportHeight() / useLongPress(fn, ms?)
```

## 布局与外壳（`@/mobile/shell/app-frame`）

```ts
MobileHeader({title, subtitle?, back?: boolean|(()=>void), actions?: ReactNode, transparent?, large?})
AppFrame({children, tabs?: boolean})   // 已由 App.tsx 包好，页面里不要再包
PageBottom({extra?: number})           // 页面底部留白，避免被底栏压住
PageBody({children, maxWidth?: number = 560})
```

## 通用块（`@/mobile/components/common`）

```ts
SectionTitle({title, hint?, action?: ReactNode})
ProjectCard({project: ProjectSummary, onMore?: () => void})
PhotoTile({photo: Photo, size?: 'auto'|number, aspect?: string, selected?, selectMode?, onOpen?: () => void, onToggle?: () => void, radius?: number})
StatCell({label, value: ReactNode, tone?: 'ink'|'copper'|'good'|'bad', hint?})
ListRow({icon?, title, subtitle?, trailing?, onClick?, last?, danger?})
CardGroup({children, title?})
```

## 数据访问（`@/core/...`）

```ts
import { ProjectRepository, PhotoRepository, AssetRepository, KvRepository } from '@/core/lib/db';
import { ROUTES, APP_VERSION, STORAGE_KEY_LAST_PROJECT, STORAGE_KEY_APP_SETTINGS } from '@/core/config/app';
import { useAssetUrl, useAssetUrls } from '@/mobile/support/asset-url';   // useAssetUrl(photoId, 'preview'|'original'|'ai'|'doc')
import { useAppSettings, loadSettings } from '@/mobile/support/app-settings';
import { saveExportFile } from '@/mobile/platform/files';                  // (blob, fileName) => Promise<{...}>
import { tapFeedback, successFeedback } from '@/mobile/platform/native';
```

Repository 的关键方法见 `C:\sheyingruanjian-mobile\src\core\lib\db\repository.ts`；
业务函数先用 `grep`/`read` 看清楚签名再调用，**不要凭猜**。

## 参考实现

`src/mobile/pages/home.tsx` 与 `src/mobile/pages/projects.tsx` 已写好，是风格与写法的样板，照着来。
