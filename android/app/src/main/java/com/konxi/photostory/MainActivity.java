package com.konxi.photostory;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private static final String TAG = "PhotoStory";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // 必须在 super.onCreate 之前注册：BridgeActivity.onCreate 里会立刻 load()，
        // load() 把 bridgeBuilder 里已有的插件一次性建进 bridge，之后再 registerPlugin 就晚了。
        registerPlugin(UpdateInstaller.class);
        registerPlugin(ShareReceiver.class);
        registerPlugin(ScreenTuning.class);
        logWebViewInfo();
        super.onCreate(savedInstanceState);
        // 冷启动时由「分享到」拉起来的 Intent
        ShareReceiver.acceptIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        // 应用已经在后台/在前台时，用户再从相册分享进来走这里（launchMode=singleTask）
        setIntent(intent);
        ShareReceiver.acceptIntent(intent);
    }

    /**
     * 线上「白屏」只能靠 logcat 定位，而白屏的根因几乎都在 WebView 内核版本上：
     * 同一台 OPPO 机器上 com.oppo.webview（Chrome 43）和 com.google.android.webview
     * （Chrome 62）可能同时装着，实际用哪个由系统决定，界面上看不出来。
     * 这里在启动时把「设备型号 + Android 版本 + 真正在用的 WebView 包名/版本」一次打全，
     * 用户重装后再反馈「还是白屏」，看一眼日志就能判断是不是内核没更新。
     */
    private void logWebViewInfo() {
        String pkg = "unknown";
        String ver = "unknown";
        String provider;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                PackageInfo info = WebView.getCurrentWebViewPackage();
                if (info != null) {
                    pkg = info.packageName;
                    ver = info.versionName;
                }
            }
            provider = pkg;
        } catch (Throwable t) {
            provider = "lookup-failed:" + t.getClass().getSimpleName();
        }
        // 同时列出所有候选 WebView 包，便于发现「装了两个、用的是旧的那个」
        StringBuilder candidates = new StringBuilder();
        String[] known = {"com.google.android.webview", "com.android.webview", "com.oppo.webview", "com.huawei.webview"};
        for (String name : known) {
            try {
                PackageInfo pi = getPackageManager().getPackageInfo(name, 0);
                candidates.append(' ').append(name).append('=').append(pi.versionName);
            } catch (Throwable ignored) {
                // 没装就是没装，不需要记录
            }
        }
        Log.i(TAG, "device=" + Build.MANUFACTURER + "/" + Build.MODEL
                + " android=" + Build.VERSION.RELEASE + " sdk=" + Build.VERSION.SDK_INT
                + " webviewProvider=" + provider + " webviewVersion=" + ver
                + " candidates=[" + candidates.toString().trim() + "]");
    }
}
