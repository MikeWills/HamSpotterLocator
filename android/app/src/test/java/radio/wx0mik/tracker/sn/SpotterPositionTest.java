package radio.wx0mik.tracker.sn;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class SpotterPositionTest {

    private static SpotterPosition at(double speedMph, double heading) {
        return SpotterPosition.create(39.7553, -105.233, speedMph, heading, 1_000L);
    }

    @Test
    public void keepsValidValues() {
        SpotterPosition p = SpotterPosition.create(39.7553, -105.233, 42.4, 271.2, 1_764_828_000_000L);
        assertEquals(39.7553, p.getLatitude(), 0.0);
        assertEquals(-105.233, p.getLongitude(), 0.0);
        assertEquals(42, p.getSpeedMph());
        assertEquals(271, p.getHeadingDegrees());
        assertEquals(1_764_828_000_000L, p.getReportAtMillis());
    }

    @Test
    public void roundsSpeedToTheNearestWholeMph() {
        assertEquals(43, at(42.5, 0).getSpeedMph());
        assertEquals(42, at(42.49, 0).getSpeedMph());
    }

    @Test
    public void negativeOrNotANumberSpeedBecomesZero() {
        assertEquals(0, at(-3, 0).getSpeedMph());
        assertEquals(0, at(Double.NaN, 0).getSpeedMph());
    }

    @Test
    public void absurdSpeedIsCapped() {
        assertEquals(300, at(5000, 0).getSpeedMph());
        assertEquals(300, at(Double.POSITIVE_INFINITY, 0).getSpeedMph());
    }

    @Test
    public void headingWrapsIntoZeroTo359() {
        assertEquals(0, at(0, 360).getHeadingDegrees());
        assertEquals(10, at(0, 370).getHeadingDegrees());
        assertEquals(350, at(0, -10).getHeadingDegrees());
        assertEquals(359, at(0, 359.4).getHeadingDegrees());
        assertEquals(0, at(0, 359.6).getHeadingDegrees());
    }

    @Test
    public void notANumberHeadingBecomesZero() {
        assertEquals(0, at(0, Double.NaN).getHeadingDegrees());
        assertEquals(0, at(0, Double.POSITIVE_INFINITY).getHeadingDegrees());
    }

    @Test
    public void acceptsTheExtremesOfTheGlobe() {
        SpotterPosition.create(90, 180, 0, 0, 0);
        SpotterPosition.create(-90, -180, 0, 0, 0);
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsLatitudeTooHigh() {
        SpotterPosition.create(90.0001, 0, 0, 0, 0);
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsLatitudeTooLow() {
        SpotterPosition.create(-90.0001, 0, 0, 0, 0);
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsLongitudeTooHigh() {
        SpotterPosition.create(0, 180.0001, 0, 0, 0);
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsLongitudeTooLow() {
        SpotterPosition.create(0, -180.0001, 0, 0, 0);
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsNotANumberLatitude() {
        SpotterPosition.create(Double.NaN, 0, 0, 0, 0);
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsNotANumberLongitude() {
        SpotterPosition.create(0, Double.NaN, 0, 0, 0);
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsInfiniteCoordinates() {
        SpotterPosition.create(Double.POSITIVE_INFINITY, 0, 0, 0, 0);
    }
}
