package radio.wx0mik.tracker;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.view.WindowManager;
import java.io.IOException;
import org.json.JSONObject;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import radio.wx0mik.tracker.aprs.BeaconSchedule;
import radio.wx0mik.tracker.aprs.BeaconSettings;
import radio.wx0mik.tracker.sn.SpotterNetworkClient;

/**
 * Bridge between the web UI and the tracking service.
 *
 * <p>JavaScript: {@code const Tracker = Capacitor.registerPlugin('Tracker');}. The passcode is never
 * returned to JavaScript, only whether one is stored.
 */
@CapacitorPlugin(
        name = "Tracker",
        permissions = {
            @Permission(
                    alias = "location",
                    strings = {Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}),
            @Permission(alias = "notifications", strings = {"android.permission.POST_NOTIFICATIONS"}),
            @Permission(alias = "backgroundLocation", strings = {"android.permission.ACCESS_BACKGROUND_LOCATION"})
        })
public class TrackerPlugin extends Plugin {

    private TrackerPrefs prefs() {
        return new TrackerPrefs(getContext());
    }

    @Override
    public void load() {
        applyKeepScreenOn(prefs().keepScreenOn());
    }

    /** Keeps the screen on (or lets it sleep) while the app window is showing. */
    private void applyKeepScreenOn(final boolean enabled) {
        final android.app.Activity activity = getActivity();
        if (activity == null) {
            return;
        }
        activity.runOnUiThread(() -> {
            if (enabled) {
                activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            } else {
                activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }
        });
    }

    @PluginMethod
    public void setKeepScreenOn(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", false);
        prefs().saveKeepScreenOn(enabled);
        applyKeepScreenOn(enabled);
        call.resolve(buildState());
    }

    @PluginMethod
    public void getState(PluginCall call) {
        call.resolve(buildState());
    }

    @PluginMethod
    public void saveSettings(PluginCall call) {
        TrackerPrefs prefs = prefs();
        boolean aprsEnabled = call.getBoolean("aprsEnabled", true);
        boolean snEnabled = call.getBoolean("snEnabled", false);
        try {
            if (snEnabled && !prefs.snLoggedIn()) {
                throw new IllegalArgumentException("Log in to Spotter Network first");
            }
            int interval = call.getInt("intervalMinutes", BeaconSettings.DEFAULT_INTERVAL_MINUTES);
            if (aprsEnabled) {
                String passcode = call.getString("passcode");
                if (passcode == null || passcode.trim().isEmpty()) {
                    passcode = prefs.passcodeOrNull();
                }
                BeaconSettings settings = BeaconSettings.create(
                        call.getString("callsign"),
                        passcode,
                        call.getString("host", BeaconSettings.DEFAULT_HOST),
                        call.getInt("port", BeaconSettings.DEFAULT_PORT),
                        firstChar(call.getString("symbolTable"), '/'),
                        firstChar(call.getString("symbolCode"), '>'),
                        call.getString("comment", ""),
                        interval);
                prefs.save(settings);
            } else {
                // APRS-IS is off, so its fields are left as they were; only the shared interval is saved.
                if (!BeaconSettings.isAllowedInterval(interval)) {
                    throw new IllegalArgumentException("Interval must be 1, 2, 5, 10 or 15 minutes");
                }
                prefs.saveInterval(interval);
            }
            prefs.saveEnabled(aprsEnabled, snEnabled);
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage());
            return;
        }
        if (TrackingService.isRunning(getContext())) {
            // Pick up the new interval or server without stopping.
            Intent reload = new Intent(getContext(), TrackingService.class).setAction(TrackingService.ACTION_RELOAD);
            ContextCompat.startForegroundService(getContext(), reload);
        }
        call.resolve(buildState());
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (!allPermissionsGranted()) {
            requestPermissionForAliases(requiredAliases(), call, "permissionsCallback");
            return;
        }
        startService(call);
    }

    @PermissionCallback
    private void permissionsCallback(PluginCall call) {
        if (getPermissionState("location") != PermissionState.GRANTED) {
            call.reject("Location permission was denied");
            return;
        }
        if (needsNotificationPermission() && getPermissionState("notifications") != PermissionState.GRANTED) {
            call.reject("Notification permission was denied; Android needs it to show that you are broadcasting");
            return;
        }
        startService(call);
    }

    /**
     * Asks for "Allow all the time". Android only allows this after the foreground location
     * permission is granted, and shows its own settings screen for it. Not required to broadcast, but
     * without it Android may refuse to restart the service after killing it.
     */
    @PluginMethod
    public void requestBackgroundLocation(PluginCall call) {
        if (backgroundLocationGranted()) {
            call.resolve(buildState());
            return;
        }
        if (getPermissionState("location") != PermissionState.GRANTED) {
            call.reject("Allow location first, then allow it all the time");
            return;
        }
        requestPermissionForAlias("backgroundLocation", call, "backgroundCallback");
    }

    @PermissionCallback
    private void backgroundCallback(PluginCall call) {
        call.resolve(buildState());
    }

    /**
     * Logs in to Spotter Network once and keeps only the application ID (encrypted); the password is
     * used for this one request and never stored. Runs on a plugin thread, so the network call is fine.
     */
    @PluginMethod
    public void snLogin(PluginCall call) {
        String username = call.getString("username");
        String password = call.getString("password");
        SpotterNetworkClient.LoginResult result;
        try {
            result = new SpotterNetworkClient(SpotterNetworkClient.DEFAULT_BASE_URL, 10_000, 10_000)
                    .login(username, password);
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage());
            return;
        } catch (IOException e) {
            call.reject("Network error: " + e.getClass().getSimpleName());
            return;
        }
        if (!result.isSuccess()) {
            call.reject(result.getMessage());
            return;
        }
        if (!result.canReport()) {
            call.reject("This Spotter Network account is not allowed to report positions");
            return;
        }
        prefs().saveSnLogin(username.trim(), result.getMarker(), result.getApplicationId());
        call.resolve(buildState());
    }

    @PluginMethod
    public void snLogout(PluginCall call) {
        prefs().clearSnLogin();
        if (TrackingService.isRunning(getContext())) {
            Intent reload = new Intent(getContext(), TrackingService.class).setAction(TrackingService.ACTION_RELOAD);
            ContextCompat.startForegroundService(getContext(), reload);
        }
        call.resolve(buildState());
    }

    @PluginMethod
    public void stop(PluginCall call) {
        Context context = getContext();
        if (TrackingService.isRunning(getContext())) {
            context.startService(new Intent(context, TrackingService.class).setAction(TrackingService.ACTION_STOP));
        }
        call.resolve(buildState());
    }

    private void startService(PluginCall call) {
        TrackerPrefs prefs = prefs();
        try {
            if (!prefs.aprsEnabled() && !prefs.snEnabled()) {
                throw new IllegalArgumentException("Turn on APRS-IS or Spotter Network first");
            }
            if (prefs.aprsEnabled()) {
                prefs.loadValidated();
            }
            if (prefs.snEnabled() && prefs.snApplicationIdOrNull() == null) {
                throw new IllegalArgumentException("Log in to Spotter Network first");
            }
        } catch (IllegalArgumentException e) {
            call.reject("Settings are not complete: " + e.getMessage());
            return;
        }
        Context context = getContext();
        ContextCompat.startForegroundService(context, new Intent(context, TrackingService.class));
        call.resolve(buildState());
    }

    private boolean backgroundLocationGranted() {
        return Build.VERSION.SDK_INT < 29 || getPermissionState("backgroundLocation") == PermissionState.GRANTED;
    }

    private boolean needsNotificationPermission() {
        return Build.VERSION.SDK_INT >= 33;
    }

    private String[] requiredAliases() {
        return needsNotificationPermission() ? new String[] {"location", "notifications"} : new String[] {"location"};
    }

    private boolean allPermissionsGranted() {
        if (getPermissionState("location") != PermissionState.GRANTED) {
            return false;
        }
        return !needsNotificationPermission() || getPermissionState("notifications") == PermissionState.GRANTED;
    }

    private JSObject buildState() {
        TrackerPrefs prefs = prefs();
        int interval = prefs.intervalMinutes();
        long intervalMs = BeaconSettings.isAllowedInterval(interval)
                ? interval * 60L * 1000L
                : BeaconSettings.DEFAULT_INTERVAL_MINUTES * 60L * 1000L;

        JSObject settings = new JSObject();
        settings.put("callsign", prefs.callsign());
        settings.put("passcodeSet", prefs.hasPasscode());
        settings.put("host", prefs.host());
        settings.put("port", prefs.port());
        settings.put("symbolTable", String.valueOf(prefs.symbolTable()));
        settings.put("symbolCode", String.valueOf(prefs.symbolCode()));
        settings.put("comment", prefs.comment());
        settings.put("intervalMinutes", interval);
        settings.put("aprsEnabled", prefs.aprsEnabled());
        settings.put("snEnabled", prefs.snEnabled());
        settings.put("snLoggedIn", prefs.snLoggedIn());
        settings.put("snUsername", prefs.snUsername());
        settings.put("snMarker", prefs.snMarker());
        settings.put("keepScreenOn", prefs.keepScreenOn());

        long lastSentAt = prefs.lastSentAt();
        long nextSendAt = BeaconSchedule.nextSendAt(lastSentAt, intervalMs);
        JSObject status = new JSObject();
        status.put("running", TrackingService.isRunning(getContext()));
        status.put("lastSentAt", lastSentAt);
        status.put("nextSendAt", nextSendAt);
        status.put("lastError", prefs.lastError());
        // The service's latest position, only while it is running (a dead service's fix is stale).
        long fixAt = prefs.fixAt();
        if (TrackingService.isRunning(getContext()) && fixAt > 0) {
            JSObject fix = new JSObject();
            fix.put("latitude", prefs.fixLatitude());
            fix.put("longitude", prefs.fixLongitude());
            fix.put("accuracy", prefs.fixAccuracy());
            fix.put("timestamp", fixAt);
            status.put("lastFix", fix);
        } else {
            status.put("lastFix", JSONObject.NULL);
        }
        long snLastSentAt = prefs.snLastSentAt();
        status.put("snLastSentAt", snLastSentAt);
        status.put("snNextSendAt", BeaconSchedule.nextSendAt(snLastSentAt, intervalMs));
        status.put("snLastError", prefs.snLastError());

        JSObject permissions = new JSObject();
        permissions.put("location", getPermissionState("location").toString());
        permissions.put("notifications", needsNotificationPermission() ? getPermissionState("notifications").toString() : "granted");
        permissions.put("backgroundLocation", backgroundLocationGranted() ? "granted" : "denied");

        JSObject state = new JSObject();
        state.put("settings", settings);
        state.put("status", status);
        state.put("permissions", permissions);
        JSArray allowed = new JSArray();
        for (int minutes : BeaconSettings.ALLOWED_INTERVAL_MINUTES) {
            allowed.put(minutes);
        }
        state.put("allowedIntervals", allowed);
        return state;
    }

    private static char firstChar(String value, char fallback) {
        return value == null || value.isEmpty() ? fallback : value.charAt(0);
    }
}
