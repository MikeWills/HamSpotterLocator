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
    private static final String K_LAST_SENT_AT = "last_sent_at";
    private static final String K_LAST_ERROR = "last_error";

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

    void clearStatus() {
        statusStore.remove(K_LAST_SENT_AT, K_LAST_ERROR);
    }

    private static char firstChar(String value, char fallback) {
        return value == null || value.isEmpty() ? fallback : value.charAt(0);
    }
}
