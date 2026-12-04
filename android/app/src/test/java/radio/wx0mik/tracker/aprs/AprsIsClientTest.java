package radio.wx0mik.tracker.aprs;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import org.junit.Test;

public class AprsIsClientTest {

    private static final String LOGIN = "user WX0MIK-2 pass 12345 vers HamSpotter 0.1";
    private static final String PACKET = "WX0MIK-2>APZHSL,TCPIP*:!3945.32N/10513.98W>SKYWARN spotter";

    // ---- fake APRS-IS server ------------------------------------------------

    private interface Handler {
        void handle(Socket socket, FakeServer fake) throws Exception;
    }

    private static final class FakeServer implements AutoCloseable {
        final ServerSocket server;
        final List<String> received = Collections.synchronizedList(new ArrayList<String>());
        final Thread thread;

        FakeServer(final Handler handler) throws IOException {
            server = new ServerSocket(0, 1, InetAddress.getLoopbackAddress());
            thread = new Thread(new Runnable() {
                @Override
                public void run() {
                    try (Socket socket = server.accept()) {
                        socket.setSoTimeout(1500);
                        handler.handle(socket, FakeServer.this);
                    } catch (Exception ignored) {
                        // The client may close early; that is fine for these tests.
                    }
                }
            });
            thread.setDaemon(true);
            thread.start();
        }

        int port() {
            return server.getLocalPort();
        }

        @Override
        public void close() throws IOException {
            server.close();
            try {
                thread.join(3000);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }
    }

    private static void write(Socket socket, String text) throws IOException {
        socket.getOutputStream().write(text.getBytes(StandardCharsets.ISO_8859_1));
        socket.getOutputStream().flush();
    }

    /** Reads up to and including '\n', keeping the '\r'. Returns null on EOF or timeout. */
    private static String readRaw(Socket socket) {
        try {
            InputStream in = socket.getInputStream();
            ByteArrayOutputStream line = new ByteArrayOutputStream();
            int b;
            while ((b = in.read()) != -1) {
                line.write(b);
                if (b == '\n') {
                    return new String(line.toByteArray(), StandardCharsets.ISO_8859_1);
                }
            }
            return null;
        } catch (IOException e) {
            return null;
        }
    }

    private static final Handler VERIFIED = new Handler() {
        @Override
        public void handle(Socket socket, FakeServer fake) throws Exception {
            write(socket, "# javAPRSSrvr 4.3.0b17\r\n");
            fake.received.add(readRaw(socket));
            write(socket, "# logresp WX0MIK-2 verified, server T2TEST\r\n");
            String packet = readRaw(socket);
            if (packet != null) {
                fake.received.add(packet);
            }
        }
    };

    private static AprsIsClient clientFor(FakeServer fake) {
        return new AprsIsClient("127.0.0.1", fake.port(), 1000, 1000);
    }

    // ---- happy path ---------------------------------------------------------

    @Test
    public void sendsLoginThenPacketWithCrLfAfterVerified() throws Exception {
        AprsIsClient.Result result;
        List<String> received;
        try (FakeServer fake = new FakeServer(VERIFIED)) {
            result = clientFor(fake).send(LOGIN, PACKET);
            fake.close();
            received = new ArrayList<String>(fake.received);
        }
        assertTrue(result.isSent());
        assertEquals(Arrays.asList(LOGIN + "\r\n", PACKET + "\r\n"), received);
    }

    @Test
    public void resultCarriesServerLogresp() throws Exception {
        AprsIsClient.Result result;
        try (FakeServer fake = new FakeServer(VERIFIED)) {
            result = clientFor(fake).send(LOGIN, PACKET);
        }
        assertTrue(result.getServerMessage().contains("verified"));
        assertTrue(result.getServerMessage().contains("T2TEST"));
    }

    @Test
    public void skipsCommentLinesBeforeLogresp() throws Exception {
        Handler chatty = new Handler() {
            @Override
            public void handle(Socket socket, FakeServer fake) throws Exception {
                write(socket, "# javAPRSSrvr 4.3.0b17\r\n");
                fake.received.add(readRaw(socket));
                write(socket, "# some server notice\r\n# another notice\r\n");
                write(socket, "# logresp WX0MIK-2 verified, server T2TEST\r\n");
                String packet = readRaw(socket);
                if (packet != null) {
                    fake.received.add(packet);
                }
            }
        };
        AprsIsClient.Result result;
        List<String> received;
        try (FakeServer fake = new FakeServer(chatty)) {
            result = clientFor(fake).send(LOGIN, PACKET);
            fake.close();
            received = new ArrayList<String>(fake.received);
        }
        assertTrue(result.isSent());
        assertEquals(2, received.size());
    }

    // ---- unverified ---------------------------------------------------------

    @Test
    public void doesNotSendPacketWhenUnverified() throws Exception {
        Handler unverified = new Handler() {
            @Override
            public void handle(Socket socket, FakeServer fake) throws Exception {
                write(socket, "# javAPRSSrvr 4.3.0b17\r\n");
                fake.received.add(readRaw(socket));
                write(socket, "# logresp WX0MIK-2 unverified, server T2TEST\r\n");
                String packet = readRaw(socket);
                if (packet != null) {
                    fake.received.add(packet);
                }
            }
        };
        AprsIsClient.Result result;
        List<String> received;
        try (FakeServer fake = new FakeServer(unverified)) {
            result = clientFor(fake).send(LOGIN, PACKET);
            fake.close();
            received = new ArrayList<String>(fake.received);
        }
        assertFalse(result.isSent());
        assertTrue(result.getServerMessage().contains("unverified"));
        assertEquals(Arrays.asList(LOGIN + "\r\n"), received);
    }

    // ---- network failures ---------------------------------------------------

    @Test(expected = SocketTimeoutException.class)
    public void timesOutWhenServerNeverAnswersLogin() throws Exception {
        Handler silent = new Handler() {
            @Override
            public void handle(Socket socket, FakeServer fake) throws Exception {
                write(socket, "# javAPRSSrvr 4.3.0b17\r\n");
                readRaw(socket);
                Thread.sleep(1200);
            }
        };
        try (FakeServer fake = new FakeServer(silent)) {
            new AprsIsClient("127.0.0.1", fake.port(), 1000, 300).send(LOGIN, PACKET);
        }
    }

    @Test(expected = IOException.class)
    public void failsWhenServerClosesAfterBanner() throws Exception {
        Handler hangUp = new Handler() {
            @Override
            public void handle(Socket socket, FakeServer fake) throws Exception {
                write(socket, "# javAPRSSrvr 4.3.0b17\r\n");
            }
        };
        try (FakeServer fake = new FakeServer(hangUp)) {
            clientFor(fake).send(LOGIN, PACKET);
        }
    }

    @Test(expected = IOException.class)
    public void failsWhenConnectionRefused() throws Exception {
        int deadPort;
        try (ServerSocket probe = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
            deadPort = probe.getLocalPort();
        }
        new AprsIsClient("127.0.0.1", deadPort, 1000, 1000).send(LOGIN, PACKET);
    }

    @Test(expected = IOException.class)
    public void givesUpWhenServerFloodsCommentsWithoutLogresp() throws Exception {
        Handler flood = new Handler() {
            @Override
            public void handle(Socket socket, FakeServer fake) throws Exception {
                write(socket, "# javAPRSSrvr 4.3.0b17\r\n");
                readRaw(socket);
                for (int i = 0; i < 60; i++) {
                    write(socket, "# noise " + i + "\r\n");
                }
            }
        };
        try (FakeServer fake = new FakeServer(flood)) {
            clientFor(fake).send(LOGIN, PACKET);
        }
    }

    // ---- input validation (no network needed) -------------------------------

    @Test(expected = IllegalArgumentException.class)
    public void rejectsLoginLineContainingNewline() throws Exception {
        new AprsIsClient("127.0.0.1", 1, 1000, 1000).send("user A pass 1\r\nuser B pass 2", PACKET);
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsPacketContainingNewline() throws Exception {
        new AprsIsClient("127.0.0.1", 1, 1000, 1000).send(LOGIN, "A>B:!x\nC>D:!y");
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsNullPacket() throws Exception {
        new AprsIsClient("127.0.0.1", 1, 1000, 1000).send(LOGIN, null);
    }

    @Test(expected = IllegalArgumentException.class)
    public void rejectsEmptyLoginLine() throws Exception {
        new AprsIsClient("127.0.0.1", 1, 1000, 1000).send("", PACKET);
    }
}
