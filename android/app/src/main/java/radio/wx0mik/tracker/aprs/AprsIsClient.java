package radio.wx0mik.tracker.aprs;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;

/**
 * One-shot APRS-IS client: connect, read the server banner, log in, send one packet, disconnect.
 *
 * <p>The packet is only sent once the server answers the login with "verified"; servers silently
 * drop packets from unverified logins, so an unverified login is reported instead.
 * Pure JVM networking with no Android dependencies, so it is unit tested against a local fake server.
 */
public final class AprsIsClient {

    private static final int MAX_LINE_BYTES = 512;
    private static final int MAX_LINES_BEFORE_LOGRESP = 20;
    private static final int DRAIN_TIMEOUT_MS = 500;

    /** Outcome of a send attempt. */
    public static final class Result {
        private final boolean sent;
        private final String serverMessage;

        Result(boolean sent, String serverMessage) {
            this.sent = sent;
            this.serverMessage = serverMessage;
        }

        /** True only if the login was verified and the packet was written. */
        public boolean isSent() {
            return sent;
        }

        /** The server's "# logresp ..." line. */
        public String getServerMessage() {
            return serverMessage;
        }
    }

    private final String host;
    private final int port;
    private final int connectTimeoutMs;
    private final int readTimeoutMs;

    public AprsIsClient(String host, int port, int connectTimeoutMs, int readTimeoutMs) {
        if (host == null || host.trim().isEmpty()) {
            throw new IllegalArgumentException("Host is required");
        }
        if (port < 1 || port > 65535) {
            throw new IllegalArgumentException("Port must be between 1 and 65535");
        }
        if (connectTimeoutMs < 1 || readTimeoutMs < 1) {
            throw new IllegalArgumentException("Timeouts must be positive");
        }
        this.host = host.trim();
        this.port = port;
        this.connectTimeoutMs = connectTimeoutMs;
        this.readTimeoutMs = readTimeoutMs;
    }

    /**
     * Logs in and sends one packet.
     *
     * @throws IllegalArgumentException if either line is empty or contains CR, LF or NUL
     * @throws IOException on connect, timeout or protocol failure (including no "logresp")
     */
    public Result send(String loginLine, String packet) throws IOException {
        requireSingleLine(loginLine, "Login line");
        requireSingleLine(packet, "Packet");

        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(host, port), connectTimeoutMs);
            socket.setSoTimeout(readTimeoutMs);
            socket.setTcpNoDelay(true);

            InputStream in = new BufferedInputStream(socket.getInputStream());
            OutputStream out = socket.getOutputStream();

            readLine(in); // server identification banner
            writeLine(out, loginLine);

            String logresp = null;
            for (int i = 0; i < MAX_LINES_BEFORE_LOGRESP && logresp == null; i++) {
                String line = readLine(in);
                if (line.startsWith("# logresp")) {
                    logresp = line;
                }
            }
            if (logresp == null) {
                throw new IOException("Server did not answer the login");
            }
            if (!isVerified(logresp)) {
                return new Result(false, logresp);
            }

            writeLine(out, packet);
            drain(socket, in);
            return new Result(true, logresp);
        }
    }

    private static void requireSingleLine(String value, String label) {
        if (value == null || value.isEmpty()) {
            throw new IllegalArgumentException(label + " is required");
        }
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (c == '\r' || c == '\n' || c == '\0') {
                throw new IllegalArgumentException(label + " must be a single line");
            }
        }
    }

    /** "# logresp CALL verified, server X" is verified; "unverified" is not. */
    private static boolean isVerified(String logresp) {
        String[] tokens = logresp.split("\\s+");
        return tokens.length >= 4 && tokens[3].startsWith("verified");
    }

    private static void writeLine(OutputStream out, String line) throws IOException {
        out.write((line + "\r\n").getBytes(StandardCharsets.ISO_8859_1));
        out.flush();
    }

    /** Reads one line without its CR/LF. Throws EOFException if the server hangs up. */
    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream line = new ByteArrayOutputStream();
        int b;
        while ((b = in.read()) != -1) {
            if (b == '\n') {
                String text = new String(line.toByteArray(), StandardCharsets.ISO_8859_1);
                return text.endsWith("\r") ? text.substring(0, text.length() - 1) : text;
            }
            if (line.size() >= MAX_LINE_BYTES) {
                throw new IOException("Server line too long");
            }
            line.write(b);
        }
        throw new EOFException("Server closed the connection");
    }

    /**
     * Half-closes our side and gives the server a moment to read the packet before we hang up.
     * Anything that goes wrong here is ignored: the packet has already been written.
     */
    private static void drain(Socket socket, InputStream in) {
        try {
            socket.shutdownOutput();
            socket.setSoTimeout(DRAIN_TIMEOUT_MS);
            byte[] buffer = new byte[256];
            int reads = 0;
            while (reads++ < 8 && in.read(buffer) != -1) {
                // discard
            }
        } catch (SocketTimeoutException ignored) {
            // server kept the connection open; we are done
        } catch (IOException ignored) {
            // server already hung up
        }
    }
}
