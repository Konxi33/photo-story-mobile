const fs = require('fs');
const p = 'src/mobile/App.tsx';
let s = fs.readFileSync(p, 'utf8');

s = s.replace(
"import { consumePopNavigation } from '@/mobile/shell/navigation';",
"import { consumePopNavigation } from '@/mobile/shell/navigation';\nimport { ErrorBoundary, installGlobalErrorTrap } from '@/mobile/shell/error-boundary';");

s = s.replace(
`/** 路由都在这里挂；返回桥必须在 Router 内、只挂一次 */
function AppRoutes() {
  useAppBackBridge();
  const navigate = useNavigate();`,
`/**
 * 给每一页套一层错误边界：某页里的组件抛错时只有那一页显示错误卡，
 * 底栏、返回、以及正在后台跑的批量任务都不受影响。
 * 用 pathname 作 resetKey —— 用户返回或换个页面，上一页的错误自动清掉。
 */
function Guarded({ label, children }: { label: string; children: React.ReactNode }) {
  const { pathname } = useLocation();
  return (
    <ErrorBoundary label={label} resetKey={pathname}>
      {children}
    </ErrorBoundary>
  );
}

/** 路由都在这里挂；返回桥必须在 Router 内、只挂一次 */
function AppRoutes() {
  useAppBackBridge();
  const navigate = useNavigate();`);

const pages = [
  ['WorkbenchPage', 'workbench', '/projects/:projectId'],
  ['StudioPage', 'studio', '/studio/:projectId'],
  ['FlipPage', 'flip', '/flip/:projectId'],
];
for (const [comp, label, path] of pages) {
  const a = `<Route path="${path}" element={<${comp} />} />`;
  const b = `<Route path="${path}" element={<Guarded label="${label}"><${comp} /></Guarded>} />`;
  if (!s.includes(a)) console.log('MISS ' + a); else s = s.split(a).join(b);
}

const inner = [
  ['/', 'HomePage', 'home'],
  ['/home', 'HomePage', 'home'],
  ['/projects', 'ProjectsPage', 'projects'],
  ['/gallery', 'GalleryPage', 'gallery'],
  ['/score', 'ScorePage', 'score'],
  ['/review', 'ReviewPage', 'review'],
  ['/book', 'BookPage', 'book'],
  ['/compare', 'ComparePage', 'compare'],
  ['/growth', 'GrowthPage', 'growth'],
  ['/lab', 'LabPage', 'lab'],
  ['/themes', 'ThemesPage', 'themes'],
  ['/trash', 'TrashPage', 'trash'],
  ['/changelog', 'ChangelogPage', 'changelog'],
  ['/compat', 'CompatPage', 'compat'],
  ['/storage', 'StoragePage', 'storage'],
  ['/settings', 'SettingsPage', 'settings'],
];
for (const [path, comp, label] of inner) {
  const indent = path === '/' || path === '/home' ? '              ' : '              ';
  const a = `<Route path="${path}" element={<${comp} />} />`;
  const b = `<Route path="${path}" element={<Guarded label="${label}"><${comp} /></Guarded>} />`;
  if (!s.includes(a)) { console.log('MISS ' + a); continue; }
  s = s.split(a).join(b);
}

s = s.replace(`    startShareInWatcher();`,
`    startShareInWatcher();
    // 异步里抛出的错 React 边界接不住，统一记一笔，供「兼容性自检」页查看
    const stopTrap = installGlobalErrorTrap();`);

s = s.replace(`    media.addEventListener('change', listener);
    return () => media.removeEventListener('change', listener);`,
`    media.addEventListener('change', listener);
    return () => {
      media.removeEventListener('change', listener);
      stopTrap();
    };`);

fs.writeFileSync(p, s, 'utf8');
console.log('ok');
