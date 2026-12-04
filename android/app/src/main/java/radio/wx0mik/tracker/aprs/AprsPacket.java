package radio.wx0mik.tracker.aprs;

import java.util.Locale;
import java.util.regex.Pattern;

/**
 * APRS-IS packet and login-line formatting.
 *
 * <p>Pure logic with no Android dependencies, so it can be unit tested on the JVM.
 * Only the position report without timestamp ("!") is supported.
 */
public final class AprsPacket {

    /** Destination callsign. The APZ prefix is the experimental range. */
    static final String TOCALL = "APZHSL";

    /** Path used by internet-originated packets. */
    static final String PATH = "TCPIP*";

    /** Maximum comment length for a position report. */
    static final int MAX_COMMENT_LENGTH = 43;

    private static final int MAX_PASSCODE = 32767;

    private static final Pattern CALLSIGN = Pattern.compile("^[A-Z0-9]{3,6}(-([0-9]|1[0-5]))?$");
    private static final Pattern PASSCODE = Pattern.compile("^[0-9]{1,5}$");
    private static final Pattern TOKEN = Pattern.compile("^[!-~]+$");

    private AprsPacket() {}

    /** Upper-cases and validates a callsign with an optional -SSID (0 to 15). */
    public static String normalizeCallsign(String callsign) {
        if (callsign == null) {
            throw new IllegalArgumentException("Callsign is required");
        }
        String normalized = callsign.trim().toUpperCase(Locale.ROOT);
        if (!CALLSIGN.matcher(normalized).matches()) {
            throw new IllegalArgumentException(
                    "Callsign must be 3 to 6 letters or digits with an optional -SSID of 0 to 15");
        }
        return normalized;
    }

    /** Builds a position report packet, without a trailing CR/LF. */
    public static String formatPosition(
            String source, double lat, double lon, char symbolTable, char symbolCode, String comment) {
        String callsign = normalizeCallsign(source);
        if (!(Math.abs(lat) <= 90.0)) {
            throw new IllegalArgumentException("Latitude must be between -90 and 90");
        }
        if (!(Math.abs(lon) <= 180.0)) {
            throw new IllegalArgumentException("Longitude must be between -180 and 180");
        }
        requireValidSymbol(symbolTable, symbolCode);

        return callsign + ">" + TOCALL + "," + PATH + ":!"
                + coordinate(lat, 2, 'N', 'S')
                + symbolTable
                + coordinate(lon, 3, 'E', 'W')
                + symbolCode
                + sanitizeComment(comment);
    }

    /** Builds the APRS-IS login line, without a trailing CR/LF. */
    public static String loginLine(String callsign, String passcode, String software, String version) {
        String normalized = normalizeCallsign(callsign);
        String code = normalizePasscode(passcode);
        requireToken(software, "Software name");
        requireToken(version, "Software version");
        return "user " + normalized + " pass " + code + " vers " + software + " " + version;
    }

    /**
     * Validates an APRS-IS passcode (0 to 32767; -1 is receive-only and refused) and returns it
     * without whitespace or leading zeros.
     */
    public static String normalizePasscode(String passcode) {
        String trimmed = passcode == null ? "" : passcode.trim();
        if (!PASSCODE.matcher(trimmed).matches()) {
            throw new IllegalArgumentException("Passcode must be 1 to 5 digits");
        }
        int code = Integer.parseInt(trimmed);
        if (code > MAX_PASSCODE) {
            throw new IllegalArgumentException("Passcode must be between 0 and " + MAX_PASSCODE);
        }
        return String.valueOf(code);
    }

    /** Validates an APRS symbol table identifier and symbol code. */
    public static void requireValidSymbol(char symbolTable, char symbolCode) {
        if (!isValidSymbolTable(symbolTable)) {
            throw new IllegalArgumentException("Symbol table must be '/', '\\', 0-9 or A-Z");
        }
        if (symbolCode < '!' || symbolCode > '~') {
            throw new IllegalArgumentException("Symbol code must be a printable character");
        }
    }

    private static boolean isValidSymbolTable(char c) {
        return c == '/' || c == '\\' || (c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z');
    }

    private static void requireToken(String value, String label) {
        if (value == null || !TOKEN.matcher(value).matches()) {
            throw new IllegalArgumentException(label + " must be printable text with no spaces");
        }
    }

    /**
     * Degrees plus decimal minutes, rounded to 0.01 minute. Working in whole hundredths of a
     * minute makes a rounding carry (59.995 minutes) roll into the next degree.
     */
    private static String coordinate(double value, int degreeDigits, char positive, char negative) {
        long hundredths = Math.round(Math.abs(value) * 6000.0);
        long degrees = hundredths / 6000;
        long remainder = hundredths % 6000;
        char hemisphere = value < 0 ? negative : positive;
        return String.format(
                Locale.ROOT,
                "%0" + degreeDigits + "d%02d.%02d%c",
                degrees,
                remainder / 100,
                remainder % 100,
                hemisphere);
    }

    /** Printable ASCII only; drops '|' and '~' (reserved in APRS); truncates to 43 characters. */
    private static String sanitizeComment(String comment) {
        if (comment == null) {
            return "";
        }
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < comment.length() && out.length() < MAX_COMMENT_LENGTH; i++) {
            char c = comment.charAt(i);
            if (c >= ' ' && c <= '~' && c != '|' && c != '~') {
                out.append(c);
            }
        }
        return out.toString();
    }
}
