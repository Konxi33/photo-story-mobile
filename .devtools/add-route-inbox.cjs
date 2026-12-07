const fs = require('fs');

// ---------- ShareReceiver: 加路由收件箱 ----------
const p = 'android/app/src/main/java/com/konxi/photostory/ShareReceiver.java';
let s = fs.readFileSync(p, 'utf8');

s = s.replace(`    /** 待处理队列，由 MainActivity 写入、JS 取走清空 */
    private static final List<Uri> PENDING = new ArrayList<>();`,
`    /** 待处理队列，由 MainActivity 写入、JS 取走清空 */
    private static final List<Uri> PENDING = new ArrayList<>();

    /** 桌面快捷方式 / photostory:// 深链带进来的目标路由，JS 取一次就清 */
    private static String PENDING_ROUTE = null;`);

s = s.replace(`    /** MainActivity 在 onCreate / onNewIntent 里调用 */
    public static void acceptIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (action == null) return;
`,
`    /** MainActivity 在 onCreate / onNewIntent 里调用 */
    public static void acceptIntent(Intent intent) {
        if (intent == null) return;

        // 桌面快捷方式走 photostory://goto?to=%2Fscore 这种链接
        captureRoute(intent);

        String action = intent.getAction();
        if (action == null) return;
`);

s = s.replace(`    /** 取走并清空待处理列表；每个文件拷进缓存后返回路径 */`,
`    /**
     * 从 Intent 里取出要跳转的路由。
     * 只接受形如 photostory://goto?to=/xxx 的链接，且只接受站内相对路径，
     * 免得将来有人拿外部链接把应用带到奇怪的地方。
     */
    private static void captureRoute(Intent intent) {
        Uri data = intent.getData();
        if (data == null) return;
        if (!"photostory".equals(data.getScheme())) return;
        String host = data.getHost();
        String target = null;
        if ("goto".equals(host)) {
            target = data.getQueryParameter("to");
        } else if (host != null && host.startsWith("/")) {
            // photostory:///score 这种写法
            target = host;
        }
        if (target == null) return;
        if (target.isEmpty() || target.charAt(0) != '/') return;
        if (target.length() > 200) return;
        PENDING_ROUTE = target;
    }

    /** JS 取走待跳转的路由，没有就返回空串 */
    @PluginMethod
    public void takePendingRoute(PluginCall call) {
        String route;
        synchronized (ShareReceiver.class) {
            route = PENDING_ROUTE;
            PENDING_ROUTE = null;
        }
        JSObject result = new JSObject();
        result.put("route", route == null ? "" : route);
        call.resolve(result);
    }

    /** 取走并清空待处理列表；每个文件拷进缓存后返回路径 */`);

fs.writeFileSync(p, s, 'utf8');
console.log('ShareReceiver ok');
