package radio.wx0mik.tracker.aprs;

/**
 * Decides when a location fix should be sent.
 *
 * <p>The OS delivers fixes at roughly the requested interval, sometimes a little early or late.
 * A fix that arrives slightly early must still be sent, otherwise the next one would be skipped
 * and the gap would double. Times are plain milliseconds so callers can use a monotonic clock.
 */
public final class BeaconSchedule {

    /** "Nothing has been sent yet." */
    public static final long NEVER = -1L;

    /** "Next send time is not known yet." */
    public static final long UNKNOWN = -1L;

    /** Early arrival we accept is 10% of the interval, but never more than this. */
    private static final long MAX_TOLERANCE_MS = 15_000L;

    private static final long MIN_REQUEST_MS = 20_000L;

    private BeaconSchedule() {}

    /** True if a fix arriving at {@code nowMs} should be sent. */
    public static boolean isDue(long nowMs, long lastSentAtMs, long intervalMs) {
        requirePositive(intervalMs);
        if (lastSentAtMs == NEVER) {
            return true;
        }
        long elapsed = nowMs - lastSentAtMs;
        if (elapsed < 0) {
            // The clock moved backwards; send rather than stall until it catches up.
            return true;
        }
        return elapsed >= intervalMs - tolerance(intervalMs);
    }

    /** When the next send is expected, or {@link #UNKNOWN} if nothing has been sent yet. */
    public static long nextSendAt(long lastSentAtMs, long intervalMs) {
        requirePositive(intervalMs);
        if (lastSentAtMs == NEVER) {
            return UNKNOWN;
        }
        return lastSentAtMs + intervalMs;
    }

    /** How often to ask the OS for a fix so one is always near when a send comes due. */
    public static long locationRequestIntervalMs(long intervalMs) {
        requirePositive(intervalMs);
        return Math.max(MIN_REQUEST_MS, intervalMs / 3);
    }

    private static long tolerance(long intervalMs) {
        return Math.min(MAX_TOLERANCE_MS, intervalMs / 10);
    }

    private static void requirePositive(long intervalMs) {
        if (intervalMs <= 0) {
            throw new IllegalArgumentException("Interval must be positive");
        }
    }
}
