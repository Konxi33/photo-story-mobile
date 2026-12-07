package com.konxi.photostory;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;

/**
 * 接收「分享到照片故事」送进来的图片。
 *
 * 为什么必须自己写：Android 的 SEND / SEND_MULTIPLE 是 Intent 层的，
 * WebView 里完全看不到。Manifest 里声明了 intent-filter 只是让系统把应用列进
 * 分享面板，真正把 content:// 里的字节读出来、放进应用能读的目录，得在原生做。
 *
 * 流程：
 *   1. MainActivity 收到 SEND 时把 Uri 列表交给本类暂存（静态，跨 Activity 重建不丢）；
 *   2. JS 启动或回到前台时 calling getPending()；
 *   3. 本类把每个 content:// 拷进 cacheDir/shared-incoming/，返回绝对路径；
 *   4. JS 用 Capacitor.convertFileSrc(路径) + fetch 拿到字节，跟本地选图走同一条上传流水线。
 *
 * 为什么拷一份而不是直接读 content://：分享方给的临时读权限只在本次 Intent 有效，
 * 用户可能在分析过程中切走应用，权限一失效文件就读不到了。拷进自己的缓存最稳。
 */
@CapacitorPlugin(name = "ShareReceiver")
public class ShareReceiver extends Plugin {

    /** 待处理队列，由 MainActivity 写入、JS 取走清空 */
    private static final List<Uri> PENDING = new ArrayList<>();

    /** 桌面快捷方式 / photostory:// 深链带进来的目标路由，JS 取一次就清 */
    private static String PENDING_ROUTE = null;

    private static final String INCOMING_DIR = "shared-incoming";

    /** MainActivity 在 onCreate / onNewIntent 里调用 */
    public static void acceptIntent(Intent intent) {
        if (intent == null) return;

        // 桌面快捷方式走 photostory://goto?to=%2Fscore 这种链接
        captureRoute(intent);

        String action = intent.getAction();
        if (action == null) return;

        if (Intent.ACTION_SEND.equals(action)) {
            Uri single = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (single != null) PENDING.add(single);
            return;
        }

        if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            ArrayList<Uri> many = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (many != null) PENDING.addAll(many);
        }
    }

    /**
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

    /** 取走并清空待处理列表；每个文件拷进缓存后返回路径 */
    @PluginMethod
    public void getPending(PluginCall call) {
        List<Uri> batch;
        synchronized (PENDING) {
            batch = new ArrayList<>(PENDING);
            PENDING.clear();
        }

        JSArray files = new JSArray();
        for (Uri uri : batch) {
            JSObject entry = copyIntoCache(uri);
            if (entry != null) files.put(entry);
        }

        JSObject result = new JSObject();
        result.put("files", files);
        call.resolve(result);
    }

    private JSObject copyIntoCache(Uri uri) {
        Context context = getContext();
        ContentResolver resolver = context.getContentResolver();
        String displayName = queryName(resolver, uri);
        if (displayName == null || displayName.trim().isEmpty()) {
            displayName = "shared-" + System.currentTimeMillis() + guessExt(resolver, uri);
        }

        File dir = new File(context.getCacheDir(), INCOMING_DIR);
        if (!dir.exists() && !dir.mkdirs()) return null;

        // 名字里可能有斜杠或冒号（分享方传的就是完整路径），只留最后一段并清掉危险字符
        String safeName = displayName;
        int slash = Math.max(safeName.lastIndexOf('/'), safeName.lastIndexOf('\\'));
        if (slash >= 0) safeName = safeName.substring(slash + 1);
        safeName = safeName.replaceAll("[\\\\:*?\"<>|]", "_");
        if (safeName.length() > 120) safeName = safeName.substring(safeName.length() - 120);

        File target = new File(dir, System.currentTimeMillis() + "-" + safeName);

        InputStream input = null;
        FileOutputStream output = null;
        try {
            input = resolver.openInputStream(uri);
            if (input == null) return null;
            output = new FileOutputStream(target);
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = input.read(buffer)) > 0) {
                output.write(buffer, 0, read);
            }
            output.flush();

            JSObject entry = new JSObject();
            entry.put("path", target.getAbsolutePath());
            entry.put("name", safeName);
            entry.put("mime", resolver.getType(uri) == null ? "image/*" : resolver.getType(uri));
            entry.put("size", target.length());
            return entry;
        } catch (Exception error) {
            // 单个文件失败不影响其它文件
            if (target.exists()) target.delete();
            return null;
        } finally {
            if (input != null) {
                try { input.close(); } catch (Exception ignored) { }
            }
            if (output != null) {
                try { output.close(); } catch (Exception ignored) { }
            }
        }
    }

    private String queryName(ContentResolver resolver, Uri uri) {
        Cursor cursor = null;
        try {
            cursor = resolver.query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null);
            if (cursor != null && cursor.moveToFirst()) {
                int index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (index >= 0) return cursor.getString(index);
            }
        } catch (Exception ignored) {
            // 有些分享方不实现 query，退回用路径猜
        } finally {
            if (cursor != null) {
                try { cursor.close(); } catch (Exception ignored) { }
            }
        }
        String path = uri.getLastPathSegment();
        return path == null ? null : path;
    }

    private String guessExt(ContentResolver resolver, Uri uri) {
        String type = resolver.getType(uri);
        if (type == null) return ".jpg";
        if (type.contains("png")) return ".png";
        if (type.contains("webp")) return ".webp";
        if (type.contains("heic") || type.contains("heif")) return ".heic";
        if (type.contains("gif")) return ".gif";
        return ".jpg";
    }
}
