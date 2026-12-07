package com.konxi.photostory;

import android.content.Intent;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // 必须在 super.onCreate 之前注册：BridgeActivity.onCreate 里会立刻 load()，
        // load() 把 bridgeBuilder 里已有的插件一次性建进 bridge，之后再 registerPlugin 就晚了。
        registerPlugin(UpdateInstaller.class);
        registerPlugin(ShareReceiver.class);
        registerPlugin(ScreenTuning.class);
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
}
