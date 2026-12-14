package com.alokbangur.atewithme;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Our own plugins have to be registered before the bridge starts.
        registerPlugin(FoodPhotosPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
