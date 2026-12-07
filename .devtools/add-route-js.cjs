const fs = require('fs');
const p = 'src/mobile/platform/share-in.ts';
let s = fs.readFileSync(p, 'utf8');

s = s.replace(`interface ShareReceiverPlugin {
  getPending(): Promise<{ files: IncomingFile[] }>;
}`,
`interface ShareReceiverPlugin {
  getPending(): Promise<{ files: IncomingFile[] }>;
  takePendingRoute(): Promise<{ route: string }>;
}`);

s = s.replace(`/* ------------------------------------------------------------- 交付机制 */`,
`/**
 * 取走桌面快捷方式 / 深链带来的目标路由。
 * 返回形如 '/score'；没有就返回 null。浏览器里永远是 null。
 */
export async function takePendingRoute(): Promise<string | null> {
  if (!isAndroidNative()) return null;
  try {
    const result = await ShareReceiver.takePendingRoute();
    const route = typeof result?.route === 'string' ? result.route : '';
    if (!route) return null;
    // 只接站内相对路径，防止奇怪的东西被塞进来当路由
    if (route.charAt(0) !== '/') return null;
    if (route.length > 200) return null;
    return route;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------- 交付机制 */`);

s = s.replace(`let started = false;`,
`let started = false;
let routeHandler: ((route: string) => void) | null = null;

/** App 层登记：拿到深链路由后交给它去 navigate */
export function setRouteHandler(next: ((route: string) => void) | null): void {
  routeHandler = next;
}

async function pullRouteOnce(): Promise<void> {
  const route = await takePendingRoute();
  if (!route) return;
  if (routeHandler) routeHandler(route);
}`);

s = s.replace(`  void pullOnce();

  void import('@capacitor/app').then(({ App }) => {
    void App.addListener('appStateChange', ({ isActive }) => {
      if (isActive) void pullOnce();
    });
  });`,
`  void pullOnce();
  void pullRouteOnce();

  void import('@capacitor/app').then(({ App }) => {
    void App.addListener('appStateChange', ({ isActive }) => {
      if (!isActive) return;
      void pullOnce();
      void pullRouteOnce();
    });
  });`);

fs.writeFileSync(p, s, 'utf8');
console.log('ok');
