package radio.wx0mik.tracker.sn;

/**
 * One position report for Spotter Network. Speed is in miles per hour and heading in degrees,
 * as the SN API expects; both are whole numbers.
 */
public final class SpotterPosition {

    private static final int MAX_SPEED_MPH = 300;

    private final double latitude;
    private final double longitude;
    private final int speedMph;
    private final int headingDegrees;
    private final long reportAtMillis;

    private SpotterPosition(double latitude, double longitude, int speedMph, int headingDegrees, long reportAtMillis) {
        this.latitude = latitude;
        this.longitude = longitude;
        this.speedMph = speedMph;
        this.headingDegrees = headingDegrees;
        this.reportAtMillis = reportAtMillis;
    }

    /**
     * @throws IllegalArgumentException if the coordinates are not finite or are off the globe.
     *     A bad speed or heading is not an error: it is clamped, because a phone often has none.
     */
    public static SpotterPosition create(
            double latitude, double longitude, double speedMph, double headingDegrees, long reportAtMillis) {
        if (!isFinite(latitude) || latitude < -90 || latitude > 90) {
            throw new IllegalArgumentException("Latitude must be between -90 and 90");
        }
        if (!isFinite(longitude) || longitude < -180 || longitude > 180) {
            throw new IllegalArgumentException("Longitude must be between -180 and 180");
        }
        return new SpotterPosition(
                latitude, longitude, clampSpeed(speedMph), wrapHeading(headingDegrees), reportAtMillis);
    }

    private static boolean isFinite(double value) {
        return !Double.isNaN(value) && !Double.isInfinite(value);
    }

    private static int clampSpeed(double mph) {
        if (Double.isNaN(mph) || mph < 0) {
            return 0;
        }
        if (mph >= MAX_SPEED_MPH) {
            return MAX_SPEED_MPH;
        }
        return (int) Math.round(mph);
    }

    private static int wrapHeading(double degrees) {
        if (!isFinite(degrees)) {
            return 0;
        }
        double wrapped = ((degrees % 360) + 360) % 360;
        long rounded = Math.round(wrapped);
        return rounded >= 360 ? 0 : (int) rounded;
    }

    public double getLatitude() {
        return latitude;
    }

    public double getLongitude() {
        return longitude;
    }

    public int getSpeedMph() {
        return speedMph;
    }

    public int getHeadingDegrees() {
        return headingDegrees;
    }

    public long getReportAtMillis() {
        return reportAtMillis;
    }
}
