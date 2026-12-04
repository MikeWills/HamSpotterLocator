package radio.wx0mik.tracker;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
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
            @Permission(alias = "notifications", strings = {"android.permission.POST_NOTIFICATIONS"})
        })
public class TrackerPlugin extends Plugin {

    private TrackerPrefs prefs() {
        return new TrackerPrefs(getContext());
    }

    @PluginMethod
    public void getState(PluginCall call) {
        call.resolve(buildState());
    }

    @PluginMethod
    public void saveSettings(PluginCall call) {
        TrackerPrefs prefs = prefs();
        try {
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
                    call.getInt("intervalMinutes", BeaconSettings.DEFAULT_INTERVAL_MINUTES));
            prefs.save(settings);
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage());
            return;
        }
        if (TrackingService.isRunning()) {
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

    @PluginMethod
    public void stop(PluginCall call) {
        Context context = getContext();
        if (TrackingService.isRunning()) {
            context.startService(new Intent(context, TrackingService.class).setAction(TrackingService.ACTION_STOP));
        }
        call.resolve(buildState());
    }

    private void startService(PluginCall call) {
        try {
            prefs().loadValidated();
        } catch (IllegalArgumentException e) {
            call.reject("Settings are not complete: " + e.getMessage());
            return;
        }
        Context context = getContext();
        ContextCompat.startForegroundService(context, new Intent(context, TrackingService.class));
        call.resolve(buildState());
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

        long lastSentAt = prefs.lastSentAt();
        long nextSendAt = BeaconSchedule.nextSendAt(lastSentAt, intervalMs);
        JSObject status = new JSObject();
        status.put("running", TrackingService.isRunning());
        status.put("lastSentAt", lastSentAt);
        status.put("nextSendAt", nextSendAt);
        status.put("lastError", prefs.lastError());

        JSObject permissions = new JSObject();
        permissions.put("location", getPermissionState("location").toString());
        permissions.put("notifications", needsNotificationPermission() ? getPermissionState("notifications").toString() : "granted");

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
