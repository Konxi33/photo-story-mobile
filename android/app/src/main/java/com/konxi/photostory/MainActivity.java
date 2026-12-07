package com.konxi.photostory;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // 必须在 super.onCreate 之前注册：BridgeActivity.onCreate 里会立刻 load()，
        // load() 把 bridgeBuilder 里已有的插件一次性建进 bridge，之后再 registerPlugin 就晚了。
        registerPlugin(UpdateInstaller.class);
        super.onCreate(savedInstanceState);
    }
}
