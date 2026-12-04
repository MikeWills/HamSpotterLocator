package radio.wx0mik.tracker.aprs;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class AprsPacketTest {

    private static final String PREFIX = "WX0MIK-2>APZHSL,TCPIP*:!";

    /** Position body (everything after "!") with an empty comment. */
    private static String body(double lat, double lon) {
        String packet = AprsPacket.formatPosition("WX0MIK-2", lat, lon, '/', '>', "");
        assertEquals(PREFIX, packet.substring(0, PREFIX.length()));
        return packet.substring(PREFIX.length());
    }

    // ---- position formatting ------------------------------------------------

    @Test
    public void formatsNorthWestPositionAsFullPacket() {
        assertEquals(
                "WX0MIK-2>APZHSL,TCPIP*:!3945.32N/10513.98W>SKYWARN spotter",
                AprsPacket.formatPosition("WX0MIK-2", 39.7553, -105.233, '/', '>', "SKYWARN spotter"));
    }

    @Test
    public void formatsSouthEastPosition() {
        assertEquals("3352.13S/15112.56E>", body(-33.8688, 151.2093));
    }

    @Test
    public void formatsZeroAsNorthEast() {
        assertEquals("0000.00N/00000.00E>", body(0.0, 0.0));
    }

    @Test
    public void padsDegreesAndMinutesWithZeros() {
        assertEquals("0530.00N/00715.00W>", body(5.5, -7.25));
    }

    @Test
    public void roundingCarriesIntoNextDegree() {
        // 39.99999 deg = 39 deg 59.99994 min, which rounds to 60.00 min and must carry.
        assertEquals("4000.00N/10500.00W>", body(39.99999, -104.99999));
    }

    @Test
    public void acceptsPolesAndDateLineExactly() {
        assertEquals("9000.00N/18000.00E>", body(90.0, 180.0));
        assertEquals("9000.00S/18000.00W>", body(-90.0, -180.0));
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsLatitudeAboveNinety() {
        body(90.0001, 0.0);
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsLatitudeBelowMinusNinety() {
        body(-90.0001, 0.0);
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsLongitudeAboveOneEighty() {
        body(0.0, 180.0001);
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsNaNLatitude() {
        body(Double.NaN, 0.0);
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsInfiniteLongitude() {
        body(0.0, Double.POSITIVE_INFINITY);
    }

    // ---- symbol -------------------------------------------------------------

    @Test
    public void usesGivenSymbolTableAndCode() {
        String packet = AprsPacket.formatPosition("WX0MIK-2", 39.7553, -105.233, '\\', '[', "");
        assertEquals(PREFIX + "3945.32N\\10513.98W[", packet);
    }

    @Test
    public void acceptsOverlayCharacterAsSymbolTable() {
        String packet = AprsPacket.formatPosition("WX0MIK-2", 39.7553, -105.233, 'S', '>', "");
        assertEquals(PREFIX + "3945.32NS10513.98W>", packet);
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsInvalidSymbolTable() {
        AprsPacket.formatPosition("WX0MIK-2", 39.7553, -105.233, ' ', '>', "");
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsUnprintableSymbolCode() {
        AprsPacket.formatPosition("WX0MIK-2", 39.7553, -105.233, '/', '\n', "");
    }

    // ---- comment ------------------------------------------------------------

    @Test
    public void nullCommentIsEmpty() {
        assertEquals(PREFIX + "3945.32N/10513.98W>",
                AprsPacket.formatPosition("WX0MIK-2", 39.7553, -105.233, '/', '>', null));
    }

    @Test
    public void commentIsTruncatedToFortyThreeCharacters() {
        String longComment = "0123456789012345678901234567890123456789012345678901234567890";
        String packet = AprsPacket.formatPosition("WX0MIK-2", 39.7553, -105.233, '/', '>', longComment);
        assertEquals(PREFIX + "3945.32N/10513.98W>" + longComment.substring(0, 43), packet);
    }

    @Test
    public void commentStripsReservedAndNonPrintableCharacters() {
        // '|' and '~' are reserved in APRS; CR/LF would break the line; non-ASCII is dropped.
        String packet = AprsPacket.formatPosition(
                "WX0MIK-2", 39.7553, -105.233, '/', '>', "Hello|World~\r\ncafé");
        assertEquals(PREFIX + "3945.32N/10513.98W>HelloWorldcaf", packet);
    }

    // ---- callsign -----------------------------------------------------------

    @Test
    public void normalizesCallsignToUpperCaseAndTrims() {
        assertEquals("WX0MIK-2", AprsPacket.normalizeCallsign("  wx0mik-2 "));
    }

    @Test
    public void allowsCallsignWithoutSsid() {
        assertEquals("WX0MIK", AprsPacket.normalizeCallsign("wx0mik"));
    }

    @Test
    public void allowsSsidUpToFifteen() {
        assertEquals("WX0MIK-15", AprsPacket.normalizeCallsign("WX0MIK-15"));
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsSsidAboveFifteen() {
        AprsPacket.normalizeCallsign("WX0MIK-16");
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsDanglingDash() {
        AprsPacket.normalizeCallsign("WX0MIK-");
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsEmptyCallsign() {
        AprsPacket.normalizeCallsign("");
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsNullCallsign() {
        AprsPacket.normalizeCallsign(null);
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsCallsignLongerThanSixCharacters() {
        AprsPacket.normalizeCallsign("WX0MIKE");
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsCallsignShorterThanThreeCharacters() {
        AprsPacket.normalizeCallsign("AB");
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsCallsignWithSpaceOrPunctuation() {
        AprsPacket.normalizeCallsign("WX0 MIK");
    }

    @Test(expected = IllegalArgumentException.class)
    public void formatPositionRejectsInvalidSource() {
        AprsPacket.formatPosition("not a call", 39.7553, -105.233, '/', '>', "");
    }

    @Test
    public void formatPositionNormalizesSourceCase() {
        assertEquals(PREFIX + "3945.32N/10513.98W>",
                AprsPacket.formatPosition("wx0mik-2", 39.7553, -105.233, '/', '>', ""));
    }

    // ---- login line ---------------------------------------------------------

    @Test
    public void buildsLoginLine() {
        assertEquals("user WX0MIK-2 pass 12345 vers HamSpotter 0.1",
                AprsPacket.loginLine("wx0mik-2", "12345", "HamSpotter", "0.1"));
    }

    @Test
    public void acceptsPasscodeRangeEnds() {
        assertEquals("user WX0MIK-2 pass 0 vers HamSpotter 0.1",
                AprsPacket.loginLine("WX0MIK-2", "0", "HamSpotter", "0.1"));
        assertEquals("user WX0MIK-2 pass 32767 vers HamSpotter 0.1",
                AprsPacket.loginLine("WX0MIK-2", "32767", "HamSpotter", "0.1"));
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsPasscodeAboveRange() {
        AprsPacket.loginLine("WX0MIK-2", "32768", "HamSpotter", "0.1");
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsReceiveOnlyPasscode() {
        // -1 means receive-only on APRS-IS; we transmit, so it must be refused.
        AprsPacket.loginLine("WX0MIK-2", "-1", "HamSpotter", "0.1");
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsNonNumericPasscode() {
        AprsPacket.loginLine("WX0MIK-2", "abc12", "HamSpotter", "0.1");
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsEmptyPasscode() {
        AprsPacket.loginLine("WX0MIK-2", "", "HamSpotter", "0.1");
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsSoftwareNameWithSpace() {
        AprsPacket.loginLine("WX0MIK-2", "12345", "Ham Spotter", "0.1");
    }
}
