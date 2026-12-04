package radio.wx0mik.tracker.aprs;

/**
 * Validated, immutable beacon settings. Nothing is baked in: the callsign-SSID and passcode always
 * come from the user. Pure logic with no Android dependencies.
 */
public final class BeaconSettings {

    /** The interval choices offered in the UI. */
    public static final int[] ALLOWED_INTERVAL_MINUTES = {1, 2, 5, 10, 15};

    public static final int DEFAULT_INTERVAL_MINUTES = 5;
    public static final String DEFAULT_HOST = "rotate.aprs2.net";
    public static final int DEFAULT_PORT = 14580;

    private final String callsign;
    private final String passcode;
    private final String host;
    private final int port;
    private final char symbolTable;
    private final char symbolCode;
    private final String comment;
    private final int intervalMinutes;

    private BeaconSettings(
            String callsign,
            String passcode,
            String host,
            int port,
            char symbolTable,
            char symbolCode,
            String comment,
            int intervalMinutes) {
        this.callsign = callsign;
        this.passcode = passcode;
        this.host = host;
        this.port = port;
        this.symbolTable = symbolTable;
        this.symbolCode = symbolCode;
        this.comment = comment;
        this.intervalMinutes = intervalMinutes;
    }

    public static boolean isAllowedInterval(int minutes) {
        for (int allowed : ALLOWED_INTERVAL_MINUTES) {
            if (allowed == minutes) {
                return true;
            }
        }
        return false;
    }

    /** @throws IllegalArgumentException with a user-readable message if any field is invalid */
    public static BeaconSettings create(
            String callsign,
            String passcode,
            String host,
            int port,
            char symbolTable,
            char symbolCode,
            String comment,
            int intervalMinutes) {
        String normalizedCallsign = AprsPacket.normalizeCallsign(callsign);
        String normalizedPasscode = AprsPacket.normalizePasscode(passcode);
        if (host == null || host.trim().isEmpty()) {
            throw new IllegalArgumentException("Server host is required");
        }
        if (port < 1 || port > 65535) {
            throw new IllegalArgumentException("Server port must be between 1 and 65535");
        }
        AprsPacket.requireValidSymbol(symbolTable, symbolCode);
        if (!isAllowedInterval(intervalMinutes)) {
            throw new IllegalArgumentException("Interval must be 1, 2, 5, 10 or 15 minutes");
        }
        return new BeaconSettings(
                normalizedCallsign,
                normalizedPasscode,
                host.trim(),
                port,
                symbolTable,
                symbolCode,
                comment == null ? "" : comment,
                intervalMinutes);
    }

    public String getCallsign() {
        return callsign;
    }

    public String getPasscode() {
        return passcode;
    }

    public String getHost() {
        return host;
    }

    public int getPort() {
        return port;
    }

    public char getSymbolTable() {
        return symbolTable;
    }

    public char getSymbolCode() {
        return symbolCode;
    }

    public String getComment() {
        return comment;
    }

    public int getIntervalMinutes() {
        return intervalMinutes;
    }

    public long getIntervalMs() {
        return intervalMinutes * 60L * 1000L;
    }

    /** Deliberately leaves out the passcode so it can never leak into logs. */
    @Override
    public String toString() {
        return "BeaconSettings{callsign=" + callsign
                + ", host=" + host
                + ", port=" + port
                + ", intervalMinutes=" + intervalMinutes + "}";
    }
}
