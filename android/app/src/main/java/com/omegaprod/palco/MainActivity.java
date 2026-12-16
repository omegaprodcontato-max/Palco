package com.omegaprod.palco;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(PalcoDisplayPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
