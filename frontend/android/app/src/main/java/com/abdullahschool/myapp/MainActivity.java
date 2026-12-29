package com.abdullahschool.myapp;

import com.getcapacitor.BridgeActivity;
import android.os.Bundle;
import android.os.Build;
import android.content.res.Configuration;
import android.graphics.Color;
import android.view.View;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SchoolNotificationsPlugin.class);
        registerPlugin(DeviceSecurityPlugin.class);
        registerPlugin(SchoolAppearancePlugin.class);
        super.onCreate(savedInstanceState);
        getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        View content = findViewById(android.R.id.content);
        ViewCompat.setOnApplyWindowInsetsListener(content, (view, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return insets;
        });
        ViewCompat.requestApplyInsets(content);
        applySchoolAppearance();
    }

    void setSchoolAppearance(String mode) {
        getSharedPreferences("school_appearance", MODE_PRIVATE).edit().putString("mode", mode).apply();
        applySchoolAppearance();
    }

    private void applySchoolAppearance() {
        String mode = getSharedPreferences("school_appearance", MODE_PRIVATE).getString("mode", "system");
        boolean systemDark = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
            == Configuration.UI_MODE_NIGHT_YES;
        boolean dark = "dark".equals(mode) || ("system".equals(mode) && systemDark);
        int canvas = Color.parseColor(dark ? "#101C20" : "#F5F1E8");
        View content = findViewById(android.R.id.content);
        content.setBackgroundColor(canvas);
        if (getBridge() != null && getBridge().getWebView() != null) getBridge().getWebView().setBackgroundColor(canvas);
        if (Build.VERSION.SDK_INT < 35) {
            getWindow().setStatusBarColor(canvas);
            getWindow().setNavigationBarColor(!dark && Build.VERSION.SDK_INT < 26 ? Color.parseColor("#123B40") : canvas);
        }
        WindowCompat.getInsetsController(getWindow(), content).setAppearanceLightStatusBars(!dark);
        WindowCompat.getInsetsController(getWindow(), content).setAppearanceLightNavigationBars(!dark);
    }

    @Override
    public void onConfigurationChanged(Configuration configuration) {
        super.onConfigurationChanged(configuration);
        applySchoolAppearance();
    }
}
