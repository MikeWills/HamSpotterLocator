package radio.wx0mik.tracker.sn;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Socket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.nio.charset.StandardCharsets;
import java.util.TimeZone;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

public class SpotterNetworkClientTest {

    private static final String PASSWORD = "hunter2-secret";
    private static final String APP_ID = "app-id-SECRET-123";

    private ServerSocket server;
    private Thread acceptThread;
    private String baseUrl;

    private volatile int status = 200;
    private volatile String responseBody = "{}";
    private volatile long delayMs = 0;
    private final AtomicReference<String> method = new AtomicReference<>();
    private final AtomicReference<String> path = new AtomicReference<>();
    private final AtomicReference<String> contentType = new AtomicReference<>();
    private final AtomicReference<String> body = new AtomicReference<>();
    private final AtomicInteger hits = new AtomicInteger();

    /** A minimal one-request-per-connection HTTP/1.1 fake. */
    @Before
    public void startServer() throws IOException {
        server = new ServerSocket(0, 20, InetAddress.getLoopbackAddress());
        baseUrl = "http://127.0.0.1:" + server.getLocalPort();
        acceptThread = new Thread(new Runnable() {
            @Override
            public void run() {
                while (!server.isClosed()) {
                    try {
                        final Socket socket = server.accept();
                        new Thread(new Runnable() {
                            @Override
                            public void run() {
                                serve(socket);
                            }
                        }).start();
                    } catch (IOException e) {
                        return;
                    }
                }
            }
        });
        acceptThread.setDaemon(true);
        acceptThread.start();
    }

    private void serve(Socket socket) {
        try (Socket s = socket) {
            InputStream in = s.getInputStream();
            String requestLine = readLine(in);
            String[] parts = requestLine.split(" ");
            int contentLength = 0;
            String line;
            while (!(line = readLine(in)).isEmpty()) {
                int colon = line.indexOf(':');
                String name = line.substring(0, colon).trim().toLowerCase();
                String value = line.substring(colon + 1).trim();
                if (name.equals("content-length")) {
                    contentLength = Integer.parseInt(value);
                } else if (name.equals("content-type")) {
                    contentType.set(value);
                }
            }
            byte[] requestBody = new byte[contentLength];
            int read = 0;
            while (read < contentLength) {
                int n = in.read(requestBody, read, contentLength - read);
                if (n < 0) {
                    break;
                }
                read += n;
            }
            hits.incrementAndGet();
            method.set(parts[0]);
            path.set(parts[1]);
            body.set(new String(requestBody, StandardCharsets.UTF_8));
            if (delayMs > 0) {
                Thread.sleep(delayMs);
            }
            byte[] bytes = responseBody.getBytes(StandardCharsets.UTF_8);
            StringBuilder head = new StringBuilder("HTTP/1.1 " + status + " X\r\n");
            if (status >= 300 && status < 400) {
                head.append("Location: ").append(baseUrl).append("/other\r\n");
            }
            head.append("Content-Type: application/json\r\nContent-Length: ").append(bytes.length)
                    .append("\r\nConnection: close\r\n\r\n");
            OutputStream out = s.getOutputStream();
            out.write(head.toString().getBytes(StandardCharsets.UTF_8));
            out.write(bytes);
            out.flush();
        } catch (IOException | InterruptedException ignored) {
            // the client may hang up (timeout tests)
        }
    }

    private static String readLine(InputStream in) throws IOException {
        StringBuilder sb = new StringBuilder();
        int c;
        while ((c = in.read()) != -1) {
            if (c == '\n') {
                break;
            }
            if (c != '\r') {
                sb.append((char) c);
            }
        }
        return sb.toString();
    }

    @After
    public void stopServer() throws IOException {
        server.close();
    }

    private SpotterNetworkClient client() {
        return new SpotterNetworkClient(baseUrl, 2_000, 2_000);
    }

    private static String readAll(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[1024];
        int n;
        while ((n = in.read(buffer)) != -1) {
            out.write(buffer, 0, n);
        }
        return out.toString("UTF-8");
    }

    private static SpotterPosition position() {
        return SpotterPosition.create(39.7553, -105.233, 41.6, 271.4, 1_764_831_252_000L); // 2025-12-04 06:54:12 UTC
    }

    // ---- formatReportAt -----------------------------------------------------------------------

    @Test
    public void formatsEpochZeroAsUtc() {
        assertEquals("1970-01-01 00:00:00", SpotterNetworkClient.formatReportAt(0));
    }

    @Test
    public void formatsAKnownInstantAsUtc() {
        assertEquals("2025-12-04 06:54:12", SpotterNetworkClient.formatReportAt(1_764_831_252_000L));
    }

    @Test
    public void formatIgnoresTheDevicesTimeZone() {
        TimeZone original = TimeZone.getDefault();
        try {
            TimeZone.setDefault(TimeZone.getTimeZone("America/Chicago"));
            assertEquals("2025-12-04 06:54:12", SpotterNetworkClient.formatReportAt(1_764_831_252_000L));
            TimeZone.setDefault(TimeZone.getTimeZone("Pacific/Auckland"));
            assertEquals("2025-12-04 06:54:12", SpotterNetworkClient.formatReportAt(1_764_831_252_000L));
        } finally {
            TimeZone.setDefault(original);
        }
    }

    @Test
    public void formatZeroPadsEveryField() {
        assertEquals("2026-01-02 03:04:05", SpotterNetworkClient.formatReportAt(1_767_323_045_000L));
    }

    // ---- login --------------------------------------------------------------------------------

    @Test
    public void loginPostsJsonCredentialsToLogin() throws Exception {
        responseBody = "{\"success\":true,\"id\":\"" + APP_ID + "\",\"marker\":31799,\"CanReport\":true}";
        client().login("mike", PASSWORD);
        assertEquals("POST", method.get());
        assertEquals("/login", path.get());
        assertTrue(contentType.get().startsWith("application/json"));
        JSONObject sent = new JSONObject(body.get());
        assertEquals("mike", sent.getString("username"));
        assertEquals(PASSWORD, sent.getString("password"));
        assertEquals(2, sent.length());
    }

    @Test
    public void loginSuccessReturnsIdAndMarker() throws Exception {
        responseBody = "{\"success\":true,\"id\":\"" + APP_ID + "\",\"marker\":31799,\"CanReport\":true}";
        SpotterNetworkClient.LoginResult result = client().login("mike", PASSWORD);
        assertTrue(result.isSuccess());
        assertEquals(APP_ID, result.getApplicationId());
        assertEquals("31799", result.getMarker());
        assertTrue(result.canReport());
        assertFalse(result.isForbidden());
    }

    @Test
    public void loginAcceptsANumericId() throws Exception {
        responseBody = "{\"success\":true,\"id\":987654,\"marker\":\"31799\",\"CanReport\":true}";
        SpotterNetworkClient.LoginResult result = client().login("mike", PASSWORD);
        assertTrue(result.isSuccess());
        assertEquals("987654", result.getApplicationId());
    }

    @Test
    public void loginReportsWhenTheAccountCannotReport() throws Exception {
        responseBody = "{\"success\":true,\"id\":\"" + APP_ID + "\",\"marker\":1,\"CanReport\":false}";
        SpotterNetworkClient.LoginResult result = client().login("mike", PASSWORD);
        assertTrue(result.isSuccess());
        assertFalse(result.canReport());
    }

    @Test
    public void loginWithSuccessFalseIsNotASuccess() throws Exception {
        responseBody = "{\"success\":false}";
        SpotterNetworkClient.LoginResult result = client().login("mike", "wrong");
        assertFalse(result.isSuccess());
        assertNotNull(result.getMessage());
    }

    @Test
    public void loginWithoutAnIdIsNotASuccess() throws Exception {
        responseBody = "{\"success\":true,\"marker\":1,\"CanReport\":true}";
        assertFalse(client().login("mike", PASSWORD).isSuccess());
        responseBody = "{\"success\":true,\"id\":\"\",\"marker\":1,\"CanReport\":true}";
        assertFalse(client().login("mike", PASSWORD).isSuccess());
    }

    @Test
    public void loginForbiddenIsFlagged() throws Exception {
        status = 403;
        responseBody = "{\"message\":\"banned, Abuser\"}";
        SpotterNetworkClient.LoginResult result = client().login("mike", PASSWORD);
        assertFalse(result.isSuccess());
        assertTrue(result.isForbidden());
        assertTrue(result.getMessage().contains("403"));
    }

    @Test
    public void loginServerErrorIsNotASuccess() throws Exception {
        status = 500;
        responseBody = "oops";
        SpotterNetworkClient.LoginResult result = client().login("mike", PASSWORD);
        assertFalse(result.isSuccess());
        assertFalse(result.isForbidden());
        assertTrue(result.getMessage().contains("500"));
    }

    @Test
    public void loginWithAnUnreadableAnswerIsAnIoError() {
        responseBody = "<html>not json</html>";
        try {
            client().login("mike", PASSWORD);
            fail("expected IOException");
        } catch (IOException expected) {
            // ok
        }
    }

    @Test
    public void loginTimesOutInsteadOfHanging() {
        delayMs = 1_500;
        SpotterNetworkClient slowClient = new SpotterNetworkClient(baseUrl, 2_000, 300);
        long start = System.nanoTime();
        try {
            slowClient.login("mike", PASSWORD);
            fail("expected IOException");
        } catch (IOException expected) {
            assertTrue((System.nanoTime() - start) / 1_000_000 < 1_400);
        }
    }

    @Test
    public void loginToAClosedPortIsAnIoError() throws Exception {
        int closedPort;
        try (ServerSocket socket = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
            closedPort = socket.getLocalPort();
        }
        try {
            new SpotterNetworkClient("http://127.0.0.1:" + closedPort, 1_000, 1_000).login("mike", PASSWORD);
            fail("expected IOException");
        } catch (IOException expected) {
            // ok
        }
    }

    @Test
    public void loginDoesNotFollowRedirects() throws Exception {
        status = 302;
        responseBody = "";
        SpotterNetworkClient.LoginResult result = client().login("mike", PASSWORD);
        assertFalse(result.isSuccess());
        assertEquals(1, hits.get());
    }

    @Test
    public void loginMessagesNeverContainSecrets() throws Exception {
        responseBody = "{\"success\":false,\"id\":\"" + APP_ID + "\",\"echo\":\"" + PASSWORD + "\"}";
        SpotterNetworkClient.LoginResult result = client().login("mike", PASSWORD);
        assertFalse(result.getMessage().contains(APP_ID));
        assertFalse(result.getMessage().contains(PASSWORD));
        assertFalse(result.toString().contains(APP_ID));
        assertFalse(result.toString().contains(PASSWORD));
    }

    @Test
    public void loginResultToStringHidesTheApplicationIdOnSuccess() throws Exception {
        responseBody = "{\"success\":true,\"id\":\"" + APP_ID + "\",\"marker\":1,\"CanReport\":true}";
        assertFalse(client().login("mike", PASSWORD).toString().contains(APP_ID));
    }

    @Test(expected = IllegalArgumentException.class)
    public void loginRejectsABlankUsername() throws Exception {
        client().login("  ", PASSWORD);
    }

    @Test(expected = IllegalArgumentException.class)
    public void loginRejectsAnEmptyPassword() throws Exception {
        client().login("mike", "");
    }

    @Test
    public void loginEscapesSpecialCharactersInCredentials() throws Exception {
        responseBody = "{\"success\":false}";
        client().login("mi\"ke", "pa\\ss\nword");
        JSONObject sent = new JSONObject(body.get());
        assertEquals("mi\"ke", sent.getString("username"));
        assertEquals("pa\\ss\nword", sent.getString("password"));
    }

    // ---- updatePosition -----------------------------------------------------------------------

    @Test
    public void updatePostsTheDocumentedFields() throws Exception {
        responseBody = "{\"success\":true}";
        client().updatePosition(APP_ID, position());
        assertEquals("POST", method.get());
        assertEquals("/positions/update", path.get());
        assertTrue(contentType.get().startsWith("application/json"));
        JSONObject sent = new JSONObject(body.get());
        assertEquals(APP_ID, sent.getString("id"));
        assertEquals("2025-12-04 06:54:12", sent.getString("report_at"));
        assertEquals(39.7553, sent.getDouble("lat"), 1e-9);
        assertEquals(-105.233, sent.getDouble("lon"), 1e-9);
        assertEquals(0, sent.getInt("elev"));
        assertEquals(42, sent.getInt("mph"));
        assertEquals(271, sent.getInt("dir"));
        assertEquals(1, sent.getInt("active"));
        assertEquals(1, sent.getInt("gps"));
        assertEquals(9, sent.length());
    }

    @Test
    public void updateSuccess() throws Exception {
        responseBody = "{\"position\":{\"id\":\"" + APP_ID + "\"},\"success\":true}";
        SpotterNetworkClient.UpdateResult result = client().updatePosition(APP_ID, position());
        assertTrue(result.isSuccess());
        assertFalse(result.isForbidden());
    }

    @Test
    public void updateWithSuccessFalseIsNotASuccess() throws Exception {
        responseBody = "{\"success\":false}";
        SpotterNetworkClient.UpdateResult result = client().updatePosition(APP_ID, position());
        assertFalse(result.isSuccess());
        assertNotNull(result.getMessage());
    }

    @Test
    public void updateForbiddenIsFlaggedAndSuggestsSlowingDown() throws Exception {
        status = 403;
        responseBody = "banned, Abuser";
        SpotterNetworkClient.UpdateResult result = client().updatePosition(APP_ID, position());
        assertFalse(result.isSuccess());
        assertTrue(result.isForbidden());
        assertTrue(result.getMessage().contains("403"));
    }

    @Test
    public void updateServerErrorIsNotASuccess() throws Exception {
        status = 503;
        responseBody = "";
        SpotterNetworkClient.UpdateResult result = client().updatePosition(APP_ID, position());
        assertFalse(result.isSuccess());
        assertTrue(result.getMessage().contains("503"));
    }

    @Test
    public void updateWithAnUnreadableAnswerIsAnIoError() {
        responseBody = "nope";
        try {
            client().updatePosition(APP_ID, position());
            fail("expected IOException");
        } catch (IOException expected) {
            // ok
        }
    }

    @Test
    public void updateMessagesNeverEchoTheApplicationId() throws Exception {
        responseBody = "{\"success\":false,\"position\":{\"id\":\"" + APP_ID + "\"}}";
        SpotterNetworkClient.UpdateResult result = client().updatePosition(APP_ID, position());
        assertFalse(result.getMessage().contains(APP_ID));
        assertFalse(result.toString().contains(APP_ID));
    }

    @Test(expected = IllegalArgumentException.class)
    public void updateRejectsABlankApplicationId() throws Exception {
        client().updatePosition(" ", position());
    }

    @Test(expected = IllegalArgumentException.class)
    public void updateRejectsAMissingPosition() throws Exception {
        client().updatePosition(APP_ID, null);
    }

    @Test
    public void updateTimesOutInsteadOfHanging() {
        delayMs = 1_500;
        SpotterNetworkClient slowClient = new SpotterNetworkClient(baseUrl, 2_000, 300);
        try {
            slowClient.updatePosition(APP_ID, position());
            fail("expected IOException");
        } catch (IOException expected) {
            // ok
        }
    }
}
