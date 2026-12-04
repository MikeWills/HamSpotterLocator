package radio.wx0mik.tracker;

import android.content.Context;
import android.content.SharedPreferences;
import radio.wx0mik.tracker.aprs.BeaconSettings;

/**
 * Persists beacon settings and send status. Everything except the passcode is plain app-private
 * storage; the passcode is encrypted with a Keystore-backed key (see {@link SecretBox}).
 */
final class TrackerPrefs {

    static final String DEFAULT_COMMENT = "SKYWARN spotter";

    private static final String FILE = "tracker_prefs";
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

    private final SharedPreferences prefs;
    private final SecretBox secretBox = new SecretBox();

    TrackerPrefs(Context context) {
        prefs = context.getApplicationContext().getSharedPreferences(FILE, Context.MODE_PRIVATE);
    }

    // ---- settings (raw values for the UI; may be incomplete or invalid) ---------------------

    String callsign() {
        return prefs.getString(K_CALLSIGN, "");
    }

    String host() {
        return prefs.getString(K_HOST, BeaconSettings.DEFAULT_HOST);
    }

    int port() {
        return prefs.getInt(K_PORT, BeaconSettings.DEFAULT_PORT);
    }

    char symbolTable() {
        return firstChar(prefs.getString(K_SYMBOL_TABLE, "/"), '/');
    }

    char symbolCode() {
        return firstChar(prefs.getString(K_SYMBOL_CODE, ">"), '>');
    }

    String comment() {
        return prefs.getString(K_COMMENT, DEFAULT_COMMENT);
    }

    int intervalMinutes() {
        return prefs.getInt(K_INTERVAL, BeaconSettings.DEFAULT_INTERVAL_MINUTES);
    }

    boolean hasPasscode() {
        return prefs.contains(K_PASSCODE);
    }

    /** The stored passcode, or null if none is stored or it cannot be decrypted. */
    String passcodeOrNull() {
        String encoded = prefs.getString(K_PASSCODE, null);
        return encoded == null ? null : secretBox.decrypt(encoded);
    }

    /** Persists already-validated settings. */
    void save(BeaconSettings settings) {
        prefs.edit()
                .putString(K_CALLSIGN, settings.getCallsign())
                .putString(K_PASSCODE, secretBox.encrypt(settings.getPasscode()))
                .putString(K_HOST, settings.getHost())
                .putInt(K_PORT, settings.getPort())
                .putString(K_SYMBOL_TABLE, String.valueOf(settings.getSymbolTable()))
                .putString(K_SYMBOL_CODE, String.valueOf(settings.getSymbolCode()))
                .putString(K_COMMENT, settings.getComment())
                .putInt(K_INTERVAL, settings.getIntervalMinutes())
                .apply();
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

    // ---- status -----------------------------------------------------------------------------

    /** Wall-clock time of the last successful send, or -1. */
    long lastSentAt() {
        return prefs.getLong(K_LAST_SENT_AT, -1L);
    }

    String lastError() {
        return prefs.getString(K_LAST_ERROR, null);
    }

    void recordSent(long wallClockMs) {
        prefs.edit().putLong(K_LAST_SENT_AT, wallClockMs).remove(K_LAST_ERROR).apply();
    }

    void recordError(String message) {
        prefs.edit().putString(K_LAST_ERROR, message).apply();
    }

    void clearStatus() {
        prefs.edit().remove(K_LAST_SENT_AT).remove(K_LAST_ERROR).apply();
    }

    private static char firstChar(String value, char fallback) {
        return value == null || value.isEmpty() ? fallback : value.charAt(0);
    }
}
