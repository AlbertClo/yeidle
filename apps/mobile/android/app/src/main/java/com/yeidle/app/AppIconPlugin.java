package com.yeidle.app;

import android.content.ComponentName;
import android.content.Context;
import android.content.pm.PackageManager;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.LinkedHashMap;
import java.util.Map;

@CapacitorPlugin(name = "AppIcon")
public class AppIconPlugin extends Plugin {

    private static final String DEFAULT_ALIAS = "com.yeidle.app.LauncherDefault";
    private static final Map<String, String> THEME_ALIASES = new LinkedHashMap<>();

    static {
        THEME_ALIASES.put("default", DEFAULT_ALIAS);
        THEME_ALIASES.put("light", "com.yeidle.app.LauncherLight");
        THEME_ALIASES.put("blush", "com.yeidle.app.LauncherBlush");
        THEME_ALIASES.put("catppuccin-latte", "com.yeidle.app.LauncherCatppuccinLatte");
        THEME_ALIASES.put("gruvbox-light", "com.yeidle.app.LauncherGruvboxLight");
        THEME_ALIASES.put("solarized-light", "com.yeidle.app.LauncherSolarizedLight");
        THEME_ALIASES.put("paper", "com.yeidle.app.LauncherPaper");
        THEME_ALIASES.put("dark", "com.yeidle.app.LauncherDark");
        THEME_ALIASES.put("catppuccin-mocha", "com.yeidle.app.LauncherCatppuccinMocha");
        THEME_ALIASES.put("gruvbox-dark", "com.yeidle.app.LauncherGruvboxDark");
        THEME_ALIASES.put("tokyo-night", "com.yeidle.app.LauncherTokyoNight");
        THEME_ALIASES.put("cyberpunk", "com.yeidle.app.LauncherCyberpunk");
        THEME_ALIASES.put("nord", "com.yeidle.app.LauncherNord");
        THEME_ALIASES.put("solarized-dark", "com.yeidle.app.LauncherSolarizedDark");
        THEME_ALIASES.put("cobalt2", "com.yeidle.app.LauncherCobalt2");
        THEME_ALIASES.put("monokai", "com.yeidle.app.LauncherMonokai");
    }

    private static volatile String pendingAlias = null;

    @PluginMethod
    public void setThemeIcon(PluginCall call) {
        String theme = call.getString("theme", "default");
        String alias = THEME_ALIASES.getOrDefault(theme, DEFAULT_ALIAS);
        pendingAlias = alias;
        call.resolve();
    }

    /**
     * Applies any pending launcher icon change when the app leaves the
     * foreground so switching themes never interrupts or restarts the app.
     */
    public static void applyPendingIcon(Context context) {
        String targetAlias = pendingAlias;
        if (targetAlias == null) {
            return;
        }

        PackageManager pm = context.getPackageManager();
        String packageName = context.getPackageName();
        ComponentName target = new ComponentName(packageName, targetAlias);

        int currentState = pm.getComponentEnabledSetting(target);
        boolean alreadyActive =
            currentState == PackageManager.COMPONENT_ENABLED_STATE_ENABLED ||
            (currentState == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT &&
                DEFAULT_ALIAS.equals(targetAlias));

        if (alreadyActive) {
            // Ensure no other alias was left enabled before clearing pending state.
            boolean othersDisabled = true;
            for (String alias : THEME_ALIASES.values()) {
                if (alias.equals(targetAlias)) {
                    continue;
                }
                int state = pm.getComponentEnabledSetting(new ComponentName(packageName, alias));
                if (state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED ||
                    (state == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT &&
                        DEFAULT_ALIAS.equals(alias))) {
                    othersDisabled = false;
                    break;
                }
            }
            if (othersDisabled) {
                pendingAlias = null;
                return;
            }
        }

        // Enable the new launcher alias first so Android never sees zero launchers.
        pm.setComponentEnabledSetting(
            target,
            PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
            PackageManager.DONT_KILL_APP
        );

        for (String alias : THEME_ALIASES.values()) {
            if (alias.equals(targetAlias)) {
                continue;
            }
            pm.setComponentEnabledSetting(
                new ComponentName(packageName, alias),
                PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                PackageManager.DONT_KILL_APP
            );
        }

        pendingAlias = null;
    }
}
