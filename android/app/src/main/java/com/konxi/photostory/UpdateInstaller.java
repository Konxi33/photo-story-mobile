package com.konxi.photostory;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;

/**
 * 手机版的「安装 APK」桥。
 *
 * 为什么必须自己写：Capacitor 官方没有提供「调起系统安装器」的插件，
 * 而 Android 8（API 26）以后不允许随便装应用 —— 必须先拿到
 * REQUEST_INSTALL_PACKAGES，还要用户在系统设置里对本应用勾上「允许安装未知应用」。
 * WebView 里没有 Intent，这件事只能落到原生。
 *
 * 三个方法：
 *   canInstall()  → { granted, legacy, sdk }   要不要先去开权限
 *   openSettings() → 跳系统「安装未知应用」页
 *   install({ filePath }) → FileProvider 转成 content:// 后拉起安装器
 *
 * 版本分支（minSdk 23，即 Android 6）：
 *   · API 26+：Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES + PackageManager.canRequestPackageInstalls()
 *   · API 23–25：没有「未知应用」这个开关，只有全局的「未知来源」，
 *     读 Settings.Secure.INSTALL_NON_MARKET_APPS（已废弃但那时就是它），
 *     granted 恒为 true —— 让 JS 直接去装，系统会自己弹确认框。
 * 任何一条路失败都 reject，JS 侧有 try/catch 兜底，不会崩。
 */
@CapacitorPlugin(name = "UpdateInstaller")
public class UpdateInstaller extends Plugin {

    /** FileProvider 的 authority，与 AndroidManifest 里的 `${applicationId}.fileprovider` 一致 */
    private String authority() {
        Context context = getContext();
        return context.getPackageName() + ".fileprovider";
    }

    /**
     * 当前是否可以安装应用。
     * granted=false 时界面先显示「去开启权限」，打开系统设置让用户勾选。
     */
    @PluginMethod
    public void canInstall(PluginCall call) {
        JSObject result = new JSObject();
        int sdk = Build.VERSION.SDK_INT;
        result.put("sdk", sdk);

        try {
            if (sdk >= Build.VERSION_CODES.O) {
                boolean granted = getContext().getPackageManager().canRequestPackageInstalls();
                result.put("granted", granted);
                result.put("legacy", false);
            } else {
                // Android 6/7：菜单里叫「未知来源」，本应用无权查询，交给系统弹窗
                result.put("granted", true);
                result.put("legacy", true);
            }
        } catch (Exception error) {
            // 厂商 ROM 上 canRequestPackageInstalls 可能抛异常：当作「已允许」，
            // 让 install() 去试，失败时系统会给出它自己的提示，比卡在这里好。
            result.put("granted", true);
            result.put("legacy", sdk < Build.VERSION_CODES.O);
        }

        call.resolve(result);
    }

    /**
     * 跳到系统的「允许安装未知应用」授权页。
     * 有些 ROM 没有这个页面，逐级退到「应用详情」再退到「设置首页」。
     */
    @PluginMethod
    public void openSettings(PluginCall call) {
        Context context = getContext();
        Intent intent = null;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + context.getPackageName()));
        }

        if (!startIfPossible(intent, context)) {
            if (!startIfPossible(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES), context)) {
                if (!startIfPossible(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + context.getPackageName())), context)) {
                    if (!startIfPossible(new Intent(Settings.ACTION_SETTINGS), context)) {
                        call.reject("这台手机上没有可用的设置页面");
                        return;
                    }
                }
            }
        }

        call.resolve();
    }

    private boolean startIfPossible(Intent intent, Context context) {
        if (intent == null) return false;
        try {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
            return true;
        } catch (ActivityNotFoundException | SecurityException ignored) {
            return false;
        }
    }

    /**
     * 拉起系统安装器。
     *
     * filePath 来自 @capacitor/filesystem 的 downloadFile（Directory.Cache），
     * 原生端返回的是绝对路径，例如 /data/user/0/com.konxi.photostory/cache/xxx.m.apk。
     * 也兼容 file:// 前缀和「只有文件名」的写法（这时按缓存目录拼）。
     */
    @PluginMethod
    public void install(PluginCall call) {
        String filePath = call.getString("filePath");
        if (filePath == null || filePath.trim().isEmpty()) {
            call.reject("安装包路径为空");
            return;
        }

        try {
            File file = resolveFile(filePath.trim());

            if (!file.exists()) {
                call.reject("安装包不存在，可能已被系统清理，请重新下载");
                return;
            }
            if (file.length() <= 0) {
                call.reject("安装包是空的，下载可能没完成，请重新下载");
                return;
            }

            Uri uri = FileProvider.getUriForFile(getContext(), authority(), file);

            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);

            JSObject result = new JSObject();
            result.put("launched", true);
            call.resolve(result);
        } catch (ActivityNotFoundException notFound) {
            call.reject("手机上找不到安装器，可能是系统限制了应用安装", notFound);
        } catch (SecurityException unsafePath) {
            call.reject(unsafePath.getMessage() == null ? "安装包位置不安全" : unsafePath.getMessage(), unsafePath);
        } catch (IllegalArgumentException badUri) {
            // FileProvider 不认这个路径（配置没覆盖到该目录）
            call.reject("安装包位置不被系统允许：" + badUri.getMessage(), badUri);
        } catch (Exception error) {
            call.reject("拉起安装器失败：" + error.getMessage(), error);
        }
    }

    /**
     * 把 JS 传来的路径变成 File；只认应用自己的缓存目录 / 文件目录，
     * 避免被传一个任意绝对路径出去（FileProvider 虽然也会拦，但越早拒绝越好）。
     */
    private File resolveFile(String filePath) throws SecurityException {
        String cleaned = filePath;
        if (cleaned.startsWith("file://")) cleaned = cleaned.substring("file://".length());
        try {
            cleaned = Uri.decode(cleaned);
        } catch (Exception ignored) {
            // 解码失败就用原样
        }

        File direct = new File(cleaned);
        if (!direct.isAbsolute()) {
            // 只有文件名（或相对缓存目录的路径）
            return new File(getContext().getCacheDir(), cleaned);
        }

        File canonical;
        try {
            canonical = direct.getCanonicalFile();
        } catch (Exception error) {
            throw new SecurityException("安装包路径看不懂");
        }

        if (isInside(canonical, getContext().getCacheDir()) || isInside(canonical, getContext().getFilesDir())) {
            return canonical;
        }
        throw new SecurityException("安装包只能放在应用自己的缓存目录里");
    }

    /** candidate 是否在 root 之内（两侧都取规范路径，挡住 ../ 穿越和软链） */
    private boolean isInside(File candidate, File root) {
        try {
            String child = candidate.getCanonicalPath();
            String parent = root.getCanonicalPath();
            return child.equals(parent) || child.startsWith(parent + File.separator);
        } catch (Exception ignored) {
            return false;
        }
    }
}
