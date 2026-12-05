package radio.wx0mik.tracker;

import android.content.Context;
import java.io.File;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import radio.wx0mik.tracker.aprs.BeaconSettings;

/**
 * Persists beacon settings and send status. The passcode is encrypted with a Keystore-backed key
 * (see {@link SecretBox}); everything else is plain app-private storage.
 *
 * <p>The tracking service runs in its own process, so this uses files that are re-read on every
 * access (see {@link FileKeyValueStore}) instead of SharedPreferences. Settings are written only by
 * the UI process and status only by the service process, so neither file has two writers.
 */
final class TrackerPrefs {

    static final String DEFAULT_COMMENT = "SKYWARN spotter";

    private static final String K_CALLSIGN = "callsign";
    private static final String K_PASSCODE = "passcode_enc";
    private static final String K_HOST = "host";
    private static final String K_PORT = "port";
    private static final String K_SYMBOL_TABLE = "symbol_table";
    private static final String K_SYMBOL_CODE = "symbol_code";
    private static final String K_COMMENT = "comment";
    private static final String K_INTERVAL = "interval_minutes";
    private static final String K_KEEP_SCREEN_ON = "keep_screen_on";
    private static final String K_LAST_SENT_AT = "last_sent_at";
    private static final String K_LAST_ERROR = "last_error";
    private static final String K_APRS_ENABLED = "aprs_enabled";
    private static final String K_SN_ENABLED = "sn_enabled";
    private static final String K_SN_ID = "sn_application_id_enc";
    private static final String K_SN_USERNAME = "sn_username";
    private static final String K_SN_MARKER = "sn_marker";
    private static final String K_SN_LAST_SENT_AT = "sn_last_sent_at";
    private static final String K_SN_LAST_ERROR = "sn_last_error";
    private static final String K_FIX_LAT = "fix_lat";
    private static final String K_FIX_LON = "fix_lon";
    private static final String K_FIX_ACC = "fix_accuracy";
    private static final String K_FIX_AT = "fix_at";

    private final FileKeyValueStore settingsStore;
    private final FileKeyValueStore statusStore;
    private final SecretBox secretBox = new SecretBox();

    TrackerPrefs(Context context) {
        File dir = context.getApplicationContext().getFilesDir();
        settingsStore = new FileKeyValueStore(new File(dir, "tracker_settings.properties"));
        statusStore = new FileKeyValueStore(new File(dir, "tracker_status.properties"));
    }

    // ---- settings (raw values for the UI; may be incomplete or invalid) ---------------------

    String callsign() {
        return settingsStore.getString(K_CALLSIGN, "");
    }

    String host() {
        return settingsStore.getString(K_HOST, BeaconSettings.DEFAULT_HOST);
    }

    int port() {
        return settingsStore.getInt(K_PORT, BeaconSettings.DEFAULT_PORT);
    }

    char symbolTable() {
        return firstChar(settingsStore.getString(K_SYMBOL_TABLE, "/"), '/');
    }

    char symbolCode() {
        return firstChar(settingsStore.getString(K_SYMBOL_CODE, ">"), '>');
    }

    String comment() {
        return settingsStore.getString(K_COMMENT, DEFAULT_COMMENT);
    }

    int intervalMinutes() {
        return settingsStore.getInt(K_INTERVAL, BeaconSettings.DEFAULT_INTERVAL_MINUTES);
    }

    boolean hasPasscode() {
        return settingsStore.contains(K_PASSCODE);
    }

    /** The stored passcode, or null if none is stored or it cannot be decrypted. */
    String passcodeOrNull() {
        String encoded = settingsStore.getString(K_PASSCODE, null);
        return encoded == null ? null : secretBox.decrypt(encoded);
    }

    /** APRS-IS is on by default; Spotter Network is off until the user logs in and turns it on. */
    boolean aprsEnabled() {
        return !"false".equals(settingsStore.getString(K_APRS_ENABLED, "true"));
    }

    boolean snEnabled() {
        return "true".equals(settingsStore.getString(K_SN_ENABLED, "false"));
    }

    void saveEnabled(boolean aprs, boolean sn) {
        Map<String, String> values = new HashMap<>();
        values.put(K_APRS_ENABLED, String.valueOf(aprs));
        values.put(K_SN_ENABLED, String.valueOf(sn));
        settingsStore.edit(values, Collections.<String>emptyList());
    }

    /** Keep the screen on while the app is open. Off by default (it uses battery). */
    boolean keepScreenOn() {
        return "true".equals(settingsStore.getString(K_KEEP_SCREEN_ON, "false"));
    }

    void saveKeepScreenOn(boolean enabled) {
        settingsStore.put(K_KEEP_SCREEN_ON, String.valueOf(enabled));
    }

    void saveInterval(int minutes) {
        settingsStore.put(K_INTERVAL, String.valueOf(minutes));
    }

    /** Send interval in milliseconds, falling back to the default if the stored value is not allowed. */
    long intervalMs() {
        int minutes = intervalMinutes();
        if (!BeaconSettings.isAllowedInterval(minutes)) {
            minutes = BeaconSettings.DEFAULT_INTERVAL_MINUTES;
        }
        return minutes * 60L * 1000L;
    }

    // ---- Spotter Network login (only the application ID is kept, never the password) --------

    boolean snLoggedIn() {
        return settingsStore.contains(K_SN_ID);
    }

    String snUsername() {
        return settingsStore.getString(K_SN_USERNAME, "");
    }

    String snMarker() {
        return settingsStore.getString(K_SN_MARKER, "");
    }

    /** The stored application ID, or null if not logged in or it cannot be decrypted. */
    String snApplicationIdOrNull() {
        String encoded = settingsStore.getString(K_SN_ID, null);
        return encoded == null ? null : secretBox.decrypt(encoded);
    }

    void saveSnLogin(String username, String marker, String applicationId) {
        Map<String, String> values = new HashMap<>();
        values.put(K_SN_USERNAME, username);
        values.put(K_SN_MARKER, marker == null ? "" : marker);
        values.put(K_SN_ID, secretBox.encrypt(applicationId));
        settingsStore.edit(values, Collections.<String>emptyList());
    }

    /** Forgets the login and turns Spotter Network off. */
    void clearSnLogin() {
        settingsStore.put(K_SN_ENABLED, "false");
        settingsStore.remove(K_SN_ID, K_SN_USERNAME, K_SN_MARKER);
    }

    /** Persists already-validated settings in one atomic write. */
    void save(BeaconSettings settings) {
        Map<String, String> values = new HashMap<>();
        values.put(K_CALLSIGN, settings.getCallsign());
        values.put(K_PASSCODE, secretBox.encrypt(settings.getPasscode()));
        values.put(K_HOST, settings.getHost());
        values.put(K_PORT, String.valueOf(settings.getPort()));
        values.put(K_SYMBOL_TABLE, String.valueOf(settings.getSymbolTable()));
        values.put(K_SYMBOL_CODE, String.valueOf(settings.getSymbolCode()));
        values.put(K_COMMENT, settings.getComment());
        values.put(K_INTERVAL, String.valueOf(settings.getIntervalMinutes()));
        settingsStore.edit(values, Collections.<String>emptyList());
    }

    /** Builds validated settings from storage. */
    BeaconSettings loadValidated() {
        String passcode = passcodeOrNull();
        if (passcode == null) {
            throw new IllegalArgumentException("Passcode is not set");
        }
        return BeaconSettings.create(
                callsign(), passcode, host(), port(), symbolTable(), symbolCode(), comment(), intervalMinutes());
    }

    // ---- status (written by the service process) --------------------------------------------

    /** Wall-clock time of the last successful send, or -1. */
    long lastSentAt() {
        return statusStore.getLong(K_LAST_SENT_AT, -1L);
    }

    String lastError() {
        return statusStore.getString(K_LAST_ERROR, null);
    }

    void recordSent(long wallClockMs) {
        statusStore.edit(
                Collections.singletonMap(K_LAST_SENT_AT, String.valueOf(wallClockMs)),
                Collections.singletonList(K_LAST_ERROR));
    }

    void recordError(String message) {
        statusStore.put(K_LAST_ERROR, message == null ? "Unknown error" : message);
    }

    long snLastSentAt() {
        return statusStore.getLong(K_SN_LAST_SENT_AT, -1L);
    }

    String snLastError() {
        return statusStore.getString(K_SN_LAST_ERROR, null);
    }

    void recordSnSent(long wallClockMs) {
        statusStore.edit(
                Collections.singletonMap(K_SN_LAST_SENT_AT, String.valueOf(wallClockMs)),
                Collections.singletonList(K_SN_LAST_ERROR));
    }

    void recordSnError(String message) {
        statusStore.put(K_SN_LAST_ERROR, message == null ? "Unknown error" : message);
    }

    void clearStatus() {
        statusStore.remove(K_LAST_SENT_AT, K_LAST_ERROR, K_SN_LAST_SENT_AT, K_SN_LAST_ERROR,
                K_FIX_LAT, K_FIX_LON, K_FIX_ACC, K_FIX_AT);
    }

    /**
     * Keeps only the latest position the service received, so the page can show it while
     * broadcasting. It is replaced on every fix (no history) and removed by {@link #clearStatus()}.
     */
    void recordFix(double latitude, double longitude, float accuracyMeters, long wallClockMs) {
        Map<String, String> values = new HashMap<>();
        values.put(K_FIX_LAT, String.valueOf(latitude));
        values.put(K_FIX_LON, String.valueOf(longitude));
        values.put(K_FIX_ACC, String.valueOf(accuracyMeters));
        values.put(K_FIX_AT, String.valueOf(wallClockMs));
        statusStore.edit(values, Collections.<String>emptyList());
    }

    /** Forgets the stored position, so a stopped service leaves no position behind. */
    void clearFix() {
        statusStore.remove(K_FIX_LAT, K_FIX_LON, K_FIX_ACC, K_FIX_AT);
    }

    /** Wall-clock time of the latest fix, or -1 if there is none. */
    long fixAt() {
        return statusStore.getLong(K_FIX_AT, -1L);
    }

    double fixLatitude() {
        return parseDouble(statusStore.getString(K_FIX_LAT, null));
    }

    double fixLongitude() {
        return parseDouble(statusStore.getString(K_FIX_LON, null));
    }

    double fixAccuracy() {
        return parseDouble(statusStore.getString(K_FIX_ACC, null));
    }

    private static double parseDouble(String value) {
        try {
            return value == null ? 0.0 : Double.parseDouble(value);
        } catch (NumberFormatException e) {
            return 0.0;
        }
    }

    private static char firstChar(String value, char fallback) {
        return value == null || value.isEmpty() ? fallback : value.charAt(0);
    }
}
