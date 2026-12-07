package com.konxi.photostory;

import android.view.WindowManager;
import android.webkit.WebSettings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * 屏幕与文字微调。
 *
 * 解决两件只有原生层才管得住的事：
 *
 * 1) 系统字号。小米/OPPO/vivo/荣耀的「字体大小」会把 WebView 的文字整体放大，
 *    而应用里的盒子是按 px 写死的 —— 放大后文字撑破卡片、按钮被截断。
 *    这里把 WebView 的 textZoom 固定成应用自己的值（默认 100），
 *    系统怎么调都不影响布局；用户想放大文字，用应用内「显示字号」，
 *    那条走 textZoom，只放大文字、不动盒子，比系统缩放安全。
 *
 * 2) 批量生成时屏幕熄灭。安卓在熄屏后会掐掉后台网络，一小时的批量任务
 *    可能在第 30 秒就断了。跑任务时加 FLAG_KEEP_SCREEN_ON。
 */
@CapacitorPlugin(name = "ScreenTuning")
public class ScreenTuning extends Plugin {

    private int textZoom = 100;

    @PluginMethod
    public void getState(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("textZoom", textZoom);
        ret.put("keepAwake", keepAwakeOn);
        call.resolve(ret);
    }

    /** 只放大/缩小文字，不动盒子。范围 80–160，超出按边界处理。 */
    @PluginMethod
    public void setTextZoom(PluginCall call) {
        Integer zoom = call.getInt("zoom");
        int value = zoom == null ? 100 : zoom;
        if (value < 80) value = 80;
        if (value > 160) value = 160;
        textZoom = value;
        try {
            WebSettings settings = getBridge().getWebView().getSettings();
            settings.setTextZoom(value);
        } catch (Exception ignored) {
            // 拿不到 WebView 就算了，界面还能用，只是不跟随应用内字号
        }
        JSObject ret = new JSObject();
        ret.put("textZoom", textZoom);
        call.resolve(ret);
    }

    private boolean keepAwakeOn = false;

    @PluginMethod
    public void setKeepAwake(PluginCall call) {
        Boolean on = call.getBoolean("on");
        boolean want = on != null && on;
        if (want == keepAwakeOn) {
            call.resolve(new JSObject().put("keepAwake", keepAwakeOn));
            return;
        }
        keepAwakeOn = want;
        try {
            if (want) {
                getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            } else {
                getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }
        } catch (Exception ignored) {
            // 同上：没有 Activity 时静默，任务照跑
        }
        call.resolve(new JSObject().put("keepAwake", keepAwakeOn));
    }
}
