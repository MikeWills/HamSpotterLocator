package radio.wx0mik.tracker.aprs;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

/** Tests for the validators shared by AprsPacket and BeaconSettings. */
public class AprsPacketValidationTest {

    @Test
    public void normalizePasscodeKeepsPlainNumbers() {
        assertEquals("12345", AprsPacket.normalizePasscode("12345"));
        assertEquals("0", AprsPacket.normalizePasscode("0"));
        assertEquals("32767", AprsPacket.normalizePasscode("32767"));
    }

    @Test
    public void normalizePasscodeDropsLeadingZerosAndWhitespace() {
        assertEquals("7", AprsPacket.normalizePasscode("007"));
        assertEquals("12345", AprsPacket.normalizePasscode(" 12345 "));
    }

    @Test(expected = IllegalArgumentException.class)
    public void normalizePasscodeRejectsAboveRange() {
        AprsPacket.normalizePasscode("32768");
    }

    @Test(expected = IllegalArgumentException.class)
    public void normalizePasscodeRejectsReceiveOnly() {
        AprsPacket.normalizePasscode("-1");
    }

    @Test(expected = IllegalArgumentException.class)
    public void normalizePasscodeRejectsLetters() {
        AprsPacket.normalizePasscode("12a45");
    }

    @Test(expected = IllegalArgumentException.class)
    public void normalizePasscodeRejectsEmpty() {
        AprsPacket.normalizePasscode("");
    }

    @Test(expected = IllegalArgumentException.class)
    public void normalizePasscodeRejectsNull() {
        AprsPacket.normalizePasscode(null);
    }

    @Test
    public void requireValidSymbolAcceptsGoodPairs() {
        AprsPacket.requireValidSymbol('/', '>');
        AprsPacket.requireValidSymbol('\\', '[');
        AprsPacket.requireValidSymbol('S', '>');
        AprsPacket.requireValidSymbol('0', '~');
    }

    @Test(expected = IllegalArgumentException.class)
    public void requireValidSymbolRejectsBadTable() {
        AprsPacket.requireValidSymbol(' ', '>');
    }

    @Test(expected = IllegalArgumentException.class)
    public void requireValidSymbolRejectsLowercaseTable() {
        AprsPacket.requireValidSymbol('s', '>');
    }

    @Test(expected = IllegalArgumentException.class)
    public void requireValidSymbolRejectsSpaceCode() {
        AprsPacket.requireValidSymbol('/', ' ');
    }

    @Test(expected = IllegalArgumentException.class)
    public void requireValidSymbolRejectsControlCode() {
        AprsPacket.requireValidSymbol('/', '\n');
    }
}
