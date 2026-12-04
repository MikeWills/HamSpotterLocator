package radio.wx0mik.tracker.sn;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Minimal client for the Spotter Network HTTP API (https://spotternetwork.docs.apiary.io/).
 *
 * <p>Log in once with the SN username and password to get an application ID; only that ID is kept,
 * never the password. Messages and {@code toString()} never contain the password, the application
 * ID, or raw server responses, because the API echoes the ID back and it must stay private.
 */
public final class SpotterNetworkClient {

    public static final String DEFAULT_BASE_URL = "https://www.spotternetwork.org";

    private static final int MAX_RESPONSE_BYTES = 64 * 1024;

    private final String baseUrl;
    private final int connectTimeoutMs;
    private final int readTimeoutMs;

    public SpotterNetworkClient(String baseUrl, int connectTimeoutMs, int readTimeoutMs) {
        this.baseUrl = baseUrl.endsWith("/") ? baseUrl.substring(0, baseUrl.length() - 1) : baseUrl;
        this.connectTimeoutMs = connectTimeoutMs;
        this.readTimeoutMs = readTimeoutMs;
    }

    /** Formats a time the way SN wants it: UTC, {@code yyyy-MM-dd HH:mm:ss}. */
    public static String formatReportAt(long epochMillis) {
        SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US);
        format.setTimeZone(TimeZone.getTimeZone("UTC"));
        return format.format(new Date(epochMillis));
    }

    /**
     * Logs in and returns the application ID on success. A wrong password is a normal result, not an
     * exception; an exception means the network or the server's answer was unusable.
     */
    public LoginResult login(String username, String password) throws IOException {
        if (username == null || username.trim().isEmpty()) {
            throw new IllegalArgumentException("Spotter Network username is required");
        }
        if (password == null || password.isEmpty()) {
            throw new IllegalArgumentException("Spotter Network password is required");
        }
        JSONObject request = new JSONObject();
        try {
            request.put("username", username.trim());
            request.put("password", password);
        } catch (JSONException e) {
            throw new IllegalArgumentException("Credentials could not be encoded");
        }
        Response response = post("/login", request);
        if (response.code == 403) {
            return new LoginResult(false, "", "", false, true, forbiddenMessage());
        }
        if (response.code < 200 || response.code >= 300) {
            return new LoginResult(false, "", "", false, false, "Spotter Network answered HTTP " + response.code);
        }
        JSONObject json = parse(response.body);
        boolean success = json.optBoolean("success", false);
        String id = text(json, "id");
        String marker = text(json, "marker");
        boolean canReport = json.optBoolean("CanReport", true);
        if (success && !id.isEmpty()) {
            return new LoginResult(true, id, marker, canReport, false, "Logged in");
        }
        String message = success
                ? "Spotter Network did not return an application ID"
                : "Spotter Network rejected the username or password";
        return new LoginResult(false, "", "", false, false, message);
    }

    public UpdateResult updatePosition(String applicationId, SpotterPosition position) throws IOException {
        if (applicationId == null || applicationId.trim().isEmpty()) {
            throw new IllegalArgumentException("Spotter Network application ID is required");
        }
        if (position == null) {
            throw new IllegalArgumentException("Position is required");
        }
        JSONObject request = new JSONObject();
        try {
            request.put("id", applicationId.trim());
            request.put("report_at", formatReportAt(position.getReportAtMillis()));
            request.put("lat", position.getLatitude());
            request.put("lon", position.getLongitude());
            request.put("elev", 0);
            request.put("mph", position.getSpeedMph());
            request.put("dir", position.getHeadingDegrees());
            request.put("active", 1);
            request.put("gps", 1);
        } catch (JSONException e) {
            throw new IllegalArgumentException("Position could not be encoded");
        }
        Response response = post("/positions/update", request);
        if (response.code == 403) {
            return new UpdateResult(false, true, forbiddenMessage());
        }
        if (response.code < 200 || response.code >= 300) {
            return new UpdateResult(false, false, "Spotter Network answered HTTP " + response.code);
        }
        boolean success = parse(response.body).optBoolean("success", false);
        return new UpdateResult(success, false, success ? "Sent" : "Spotter Network did not accept the position");
    }

    private static String forbiddenMessage() {
        return "Spotter Network refused the request (HTTP 403). It may be rate limiting; try a longer interval.";
    }

    private static String text(JSONObject json, String key) {
        Object value = json.opt(key);
        return value == null || value == JSONObject.NULL ? "" : value.toString().trim();
    }

    private static JSONObject parse(String body) throws IOException {
        try {
            return new JSONObject(body);
        } catch (JSONException e) {
            throw new IOException("Unexpected response from Spotter Network");
        }
    }

    private Response post(String path, JSONObject json) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(baseUrl + path).openConnection();
        try {
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(connectTimeoutMs);
            connection.setReadTimeout(readTimeoutMs);
            connection.setInstanceFollowRedirects(false);
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            connection.setRequestProperty("Accept", "application/json");
            byte[] payload = json.toString().getBytes(StandardCharsets.UTF_8);
            connection.setFixedLengthStreamingMode(payload.length);
            try (OutputStream out = connection.getOutputStream()) {
                out.write(payload);
            }
            int code = connection.getResponseCode();
            InputStream stream = code >= 400 ? connection.getErrorStream() : connection.getInputStream();
            return new Response(code, stream == null ? "" : readLimited(stream));
        } finally {
            connection.disconnect();
        }
    }

    private static String readLimited(InputStream stream) throws IOException {
        try (InputStream in = stream) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[4096];
            int n;
            while ((n = in.read(buffer)) != -1) {
                out.write(buffer, 0, n);
                if (out.size() > MAX_RESPONSE_BYTES) {
                    throw new IOException("Response from Spotter Network was too large");
                }
            }
            return out.toString("UTF-8");
        }
    }

    private static final class Response {
        final int code;
        final String body;

        Response(int code, String body) {
            this.code = code;
            this.body = body;
        }
    }

    public static final class LoginResult {
        private final boolean success;
        private final String applicationId;
        private final String marker;
        private final boolean canReport;
        private final boolean forbidden;
        private final String message;

        LoginResult(boolean success, String applicationId, String marker, boolean canReport, boolean forbidden,
                String message) {
            this.success = success;
            this.applicationId = applicationId;
            this.marker = marker;
            this.canReport = canReport;
            this.forbidden = forbidden;
            this.message = message;
        }

        public boolean isSuccess() {
            return success;
        }

        /** The secret application ID; only meaningful when {@link #isSuccess()}. */
        public String getApplicationId() {
            return applicationId;
        }

        public String getMarker() {
            return marker;
        }

        public boolean canReport() {
            return canReport;
        }

        /** True when SN answered 403 (banned or rate limited). */
        public boolean isForbidden() {
            return forbidden;
        }

        public String getMessage() {
            return message;
        }

        @Override
        public String toString() {
            return "LoginResult{success=" + success + ", marker=" + marker + ", canReport=" + canReport
                    + ", forbidden=" + forbidden + "}";
        }
    }

    public static final class UpdateResult {
        private final boolean success;
        private final boolean forbidden;
        private final String message;

        UpdateResult(boolean success, boolean forbidden, String message) {
            this.success = success;
            this.forbidden = forbidden;
            this.message = message;
        }

        public boolean isSuccess() {
            return success;
        }

        public boolean isForbidden() {
            return forbidden;
        }

        public String getMessage() {
            return message;
        }

        @Override
        public String toString() {
            return "UpdateResult{success=" + success + ", forbidden=" + forbidden + "}";
        }
    }
}
