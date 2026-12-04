package radio.wx0mik.tracker.aprs;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import org.junit.Test;

public class BeaconSettingsTest {

    private static BeaconSettings valid() {
        return BeaconSettings.create(
                "wx0mik-2", "12345", "rotate.aprs2.net", 14580, '/', '>', "SKYWARN spotter", 5);
    }

    private static BeaconSettings withInterval(int minutes) {
        return BeaconSettings.create(
                "WX0MIK-2", "12345", "rotate.aprs2.net", 14580, '/', '>', "", minutes);
    }

    // ---- valid settings -------------------------------------------------------

    @Test
    public void createsNormalizedSettings() {
        BeaconSettings s = valid();
        assertEquals("WX0MIK-2", s.getCallsign());
        assertEquals("12345", s.getPasscode());
        assertEquals("rotate.aprs2.net", s.getHost());
        assertEquals(14580, s.getPort());
        assertEquals('/', s.getSymbolTable());
        assertEquals('>', s.getSymbolCode());
        assertEquals("SKYWARN spotter", s.getComment());
        assertEquals(5, s.getIntervalMinutes());
    }

    @Test
    public void intervalMillisecondsFollowMinutes() {
        assertEquals(5 * 60 * 1000L, valid().getIntervalMs());
        assertEquals(15 * 60 * 1000L, withInterval(15).getIntervalMs());
    }

    @Test
    public void nullCommentBecomesEmpty() {
        BeaconSettings s = BeaconSettings.create(
                "WX0MIK-2", "12345", "rotate.aprs2.net", 14580, '/', '>', null, 5);
        assertEquals("", s.getComment());
    }

    @Test
    public void trimsHost() {
        BeaconSettings s = BeaconSettings.create(
                "WX0MIK-2", "12345", "  rotate.aprs2.net ", 14580, '/', '>', "", 5);
        assertEquals("rotate.aprs2.net", s.getHost());
    }

    // ---- constants ------------------------------------------------------------

    @Test
    public void intervalPresetsAreOneTwoFiveTenFifteen() {
        assertTrue(Arrays.equals(new int[] {1, 2, 5, 10, 15}, BeaconSettings.ALLOWED_INTERVAL_MINUTES));
    }

    @Test
    public void defaultIntervalIsFiveMinutesAndAllowed() {
        assertEquals(5, BeaconSettings.DEFAULT_INTERVAL_MINUTES);
        assertTrue(BeaconSettings.isAllowedInterval(BeaconSettings.DEFAULT_INTERVAL_MINUTES));
    }

    @Test
    public void defaultServerIsTheAprsIsRotate() {
        assertEquals("rotate.aprs2.net", BeaconSettings.DEFAULT_HOST);
        assertEquals(14580, BeaconSettings.DEFAULT_PORT);
    }

    @Test
    public void isAllowedIntervalMatchesPresetsOnly() {
        for (int minutes : new int[] {1, 2, 5, 10, 15}) {
            assertTrue("allowed " + minutes, BeaconSettings.isAllowedInterval(minutes));
        }
        for (int minutes : new int[] {-1, 0, 3, 4, 20, 60}) {
            assertFalse("not allowed " + minutes, BeaconSettings.isAllowedInterval(minutes));
        }
    }

    // ---- invalid interval -----------------------------------------------------

    @Test(expected = IllegalArgumentException.class)
    public void rejectsZeroInterval() {
        withInterval(0);
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsNegativeInterval() {
        withInterval(-5);
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsIntervalNotInPresets() {
        withInterval(3);
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsIntervalAboveMaximum() {
        withInterval(20);
    }

    // ---- invalid APRS fields --------------------------------------------------

    @Test(expected = IllegalArgumentException.class)
    public void rejectsBadCallsign() {
        BeaconSettings.create("not a call", "12345", "rotate.aprs2.net", 14580, '/', '>', "", 5);
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsEmptyCallsign() {
        BeaconSettings.create("", "12345", "rotate.aprs2.net", 14580, '/', '>', "", 5);
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsBadPasscode() {
        BeaconSettings.create("WX0MIK-2", "abc", "rotate.aprs2.net", 14580, '/', '>', "", 5);
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsReceiveOnlyPasscode() {
        BeaconSettings.create("WX0MIK-2", "-1", "rotate.aprs2.net", 14580, '/', '>', "", 5);
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsBlankHost() {
        BeaconSettings.create("WX0MIK-2", "12345", "   ", 14580, '/', '>', "", 5);
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsNullHost() {
        BeaconSettings.create("WX0MIK-2", "12345", null, 14580, '/', '>', "", 5);
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsPortZero() {
        BeaconSettings.create("WX0MIK-2", "12345", "rotate.aprs2.net", 0, '/', '>', "", 5);
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsPortAbove65535() {
        BeaconSettings.create("WX0MIK-2", "12345", "rotate.aprs2.net", 65536, '/', '>', "", 5);
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsBadSymbolTable() {
        BeaconSettings.create("WX0MIK-2", "12345", "rotate.aprs2.net", 14580, ' ', '>', "", 5);
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsBadSymbolCode() {
        BeaconSettings.create("WX0MIK-2", "12345", "rotate.aprs2.net", 14580, '/', ' ', "", 5);
    }

    // ---- secrets --------------------------------------------------------------

    @Test
    public void toStringNeverContainsThePasscode() {
        String text = valid().toString();
        assertFalse(text.contains("12345"));
        assertTrue(text.contains("WX0MIK-2"));
    }
}
