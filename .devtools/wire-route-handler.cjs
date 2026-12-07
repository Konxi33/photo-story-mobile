const fs = require('fs');
const p = 'src/mobile/App.tsx';
let s = fs.readFileSync(p, 'utf8');

s = s.replace(
"import { setSharedOrphanHandler, startShareInWatcher } from '@/mobile/platform/share-in';",
"import { setRouteHandler, setSharedOrphanHandler, startShareInWatcher } from '@/mobile/platform/share-in';");

s = s.replace(`  useEffect(() => {
    setSharedOrphanHandler(() => {
      navigate('/projects', { replace: true });
    });
    return () => setSharedOrphanHandler(null);
  }, [navigate]);`,
`  useEffect(() => {
    setSharedOrphanHandler(() => {
      navigate('/projects', { replace: true });
    });
    // 桌面快捷方式 / photostory:// 深链带来的目标页
    setRouteHandler((route) => navigate(route, { replace: true }));
    return () => {
      setSharedOrphanHandler(null);
      setRouteHandler(null);
    };
  }, [navigate]);`);

fs.writeFileSync(p, s, 'utf8');
console.log('ok');
