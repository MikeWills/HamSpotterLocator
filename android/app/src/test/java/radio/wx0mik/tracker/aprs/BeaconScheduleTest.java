package radio.wx0mik.tracker.aprs;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class BeaconScheduleTest {

    private static final long SECOND = 1000L;
    private static final long MINUTE = 60 * SECOND;
    private static final long T0 = 1_000_000_000L;

    // ---- isDue ----------------------------------------------------------------

    @Test
    public void neverSentIsAlwaysDue() {
        assertTrue(BeaconSchedule.isDue(T0, BeaconSchedule.NEVER, 5 * MINUTE));
    }

    @Test
    public void dueExactlyAtTheInterval() {
        assertTrue(BeaconSchedule.isDue(T0 + 5 * MINUTE, T0, 5 * MINUTE));
    }

    @Test
    public void dueAfterTheInterval() {
        assertTrue(BeaconSchedule.isDue(T0 + 7 * MINUTE, T0, 5 * MINUTE));
    }

    @Test
    public void notDueRightAfterSending() {
        assertFalse(BeaconSchedule.isDue(T0 + SECOND, T0, 5 * MINUTE));
    }

    @Test
    public void notDueHalfwayThroughTheInterval() {
        assertFalse(BeaconSchedule.isDue(T0 + 150 * SECOND, T0, 5 * MINUTE));
    }

    // A fix that arrives slightly early must still be sent, or the gap would double.

    @Test
    public void earlyFixWithinToleranceIsDueForFiveMinutes() {
        // tolerance for 5 minutes is capped at 15 seconds
        assertTrue(BeaconSchedule.isDue(T0 + 5 * MINUTE - 15 * SECOND, T0, 5 * MINUTE));
        assertFalse(BeaconSchedule.isDue(T0 + 5 * MINUTE - 15 * SECOND - 1, T0, 5 * MINUTE));
    }

    @Test
    public void toleranceIsTenPercentForOneMinute() {
        // 10% of 60 s is 6 s
        assertTrue(BeaconSchedule.isDue(T0 + 54 * SECOND, T0, MINUTE));
        assertFalse(BeaconSchedule.isDue(T0 + 54 * SECOND - 1, T0, MINUTE));
    }

    @Test
    public void toleranceStaysCappedForFifteenMinutes() {
        assertTrue(BeaconSchedule.isDue(T0 + 15 * MINUTE - 15 * SECOND, T0, 15 * MINUTE));
        assertFalse(BeaconSchedule.isDue(T0 + 14 * MINUTE, T0, 15 * MINUTE));
    }

    @Test
    public void clockMovedBackwardsIsDueSoWeNeverStallForever() {
        assertTrue(BeaconSchedule.isDue(T0 - 10 * MINUTE, T0, 5 * MINUTE));
    }

    @Test(expected = IllegalArgumentException.class)
    public void isDueRejectsZeroInterval() {
        BeaconSchedule.isDue(T0, T0, 0);
    }

    @Test(expected = IllegalArgumentException.class)
    public void isDueRejectsNegativeInterval() {
        BeaconSchedule.isDue(T0, T0, -5);
    }

    // ---- nextSendAt -----------------------------------------------------------

    @Test
    public void nextSendIsLastSendPlusInterval() {
        assertEquals(T0 + 5 * MINUTE, BeaconSchedule.nextSendAt(T0, 5 * MINUTE));
    }

    @Test
    public void nextSendIsUnknownBeforeTheFirstSend() {
        assertEquals(BeaconSchedule.UNKNOWN, BeaconSchedule.nextSendAt(BeaconSchedule.NEVER, 5 * MINUTE));
    }

    @Test(expected = IllegalArgumentException.class)
    public void nextSendRejectsZeroInterval() {
        BeaconSchedule.nextSendAt(T0, 0);
    }

    @Test
    public void locationRequestsComeAtAThirdOfTheSendInterval() {
        assertEquals(100_000L, BeaconSchedule.locationRequestIntervalMs(5 * MINUTE));
        assertEquals(200_000L, BeaconSchedule.locationRequestIntervalMs(10 * MINUTE));
    }

    @Test
    public void locationRequestsNeverComeFasterThanTwentySeconds() {
        assertEquals(20_000L, BeaconSchedule.locationRequestIntervalMs(MINUTE));
    }

    @Test(expected = IllegalArgumentException.class)
    public void locationRequestIntervalRejectsZero() {
        BeaconSchedule.locationRequestIntervalMs(0);
    }
}
