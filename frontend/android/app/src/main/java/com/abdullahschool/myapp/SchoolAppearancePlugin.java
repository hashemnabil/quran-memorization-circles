package com.abdullahschool.myapp;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "SchoolAppearance")
public class SchoolAppearancePlugin extends Plugin {
    @PluginMethod
    public void setTheme(PluginCall call) {
        String mode = call.getString("mode", "system");
        if (!"system".equals(mode) && !"light".equals(mode) && !"dark".equals(mode)) {
            call.reject("Unknown appearance mode");
            return;
        }
        MainActivity activity = (MainActivity) getActivity();
        activity.runOnUiThread(() -> {
            activity.setSchoolAppearance(mode);
            call.resolve();
        });
    }
}
