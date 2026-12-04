package radio.wx0mik.tracker;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class FileKeyValueStoreTest {

    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    private File file;

    @Before
    public void setUp() {
        file = new File(tmp.getRoot(), "settings.properties");
    }

    @Test
    public void missingFileGivesFallbacks() {
        FileKeyValueStore store = new FileKeyValueStore(file);
        assertEquals("x", store.getString("a", "x"));
        assertEquals(7, store.getInt("a", 7));
        assertEquals(9L, store.getLong("a", 9L));
        assertFalse(store.contains("a"));
        assertNull(store.getString("a", null));
    }

    @Test
    public void putThenGet() {
        FileKeyValueStore store = new FileKeyValueStore(file);
        store.put("callsign", "WX0MIK-2");
        assertEquals("WX0MIK-2", store.getString("callsign", ""));
        assertTrue(store.contains("callsign"));
    }

    @Test
    public void numbersRoundTrip() {
        FileKeyValueStore store = new FileKeyValueStore(file);
        store.put("port", "14580");
        store.put("at", "1764828878123");
        assertEquals(14580, store.getInt("port", 0));
        assertEquals(1764828878123L, store.getLong("at", 0L));
    }

    @Test
    public void unparseableNumbersGiveTheFallback() {
        FileKeyValueStore store = new FileKeyValueStore(file);
        store.put("port", "not a number");
        assertEquals(5, store.getInt("port", 5));
        assertEquals(6L, store.getLong("port", 6L));
    }

    @Test
    public void anotherInstanceSeesWritesImmediately() {
        FileKeyValueStore writer = new FileKeyValueStore(file);
        FileKeyValueStore reader = new FileKeyValueStore(file);
        assertEquals("old", reader.getString("k", "old"));
        writer.put("k", "new");
        assertEquals("new", reader.getString("k", "old"));
        writer.put("k", "newer");
        assertEquals("newer", reader.getString("k", "old"));
    }

    @Test
    public void valuesWrittenElsewhereSurviveAnUnrelatedPut() {
        FileKeyValueStore store = new FileKeyValueStore(file);
        store.put("a", "1");
        new FileKeyValueStore(file).put("b", "2");
        store.put("c", "3");
        assertEquals("1", store.getString("a", ""));
        assertEquals("2", store.getString("b", ""));
        assertEquals("3", store.getString("c", ""));
    }

    @Test
    public void removeDeletesKeys() {
        FileKeyValueStore store = new FileKeyValueStore(file);
        store.put("a", "1");
        store.put("b", "2");
        store.put("c", "3");
        store.remove("a", "c", "never-existed");
        assertFalse(store.contains("a"));
        assertTrue(store.contains("b"));
        assertFalse(store.contains("c"));
    }

    @Test
    public void editAppliesPutsAndRemovesTogether() {
        FileKeyValueStore store = new FileKeyValueStore(file);
        store.put("old", "x");
        Map<String, String> puts = new HashMap<>();
        puts.put("a", "1");
        puts.put("b", "2");
        store.edit(puts, Collections.singletonList("old"));
        assertEquals("1", store.getString("a", ""));
        assertEquals("2", store.getString("b", ""));
        assertFalse(store.contains("old"));
    }

    @Test
    public void awkwardValuesRoundTrip() {
        FileKeyValueStore store = new FileKeyValueStore(file);
        String value = "a=b\nsecond line\twith tab \\ backslash # not a comment é ✓ ";
        store.put("comment", value);
        assertEquals(value, new FileKeyValueStore(file).getString("comment", ""));
    }

    @Test
    public void emptyValueIsKeptAndDistinctFromMissing() {
        FileKeyValueStore store = new FileKeyValueStore(file);
        store.put("comment", "");
        assertTrue(store.contains("comment"));
        assertEquals("", store.getString("comment", "default"));
    }

    @Test
    public void corruptFileReadsAsEmptyInsteadOfThrowing() throws Exception {
        Files.write(file.toPath(), "k=\\uZZZZ bad escape\n\u0000\u0001garbage".getBytes(StandardCharsets.UTF_8));
        FileKeyValueStore store = new FileKeyValueStore(file);
        assertEquals("fallback", store.getString("k", "fallback"));
        store.put("k", "recovered");
        assertEquals("recovered", store.getString("k", "fallback"));
    }

    @Test
    public void createsMissingParentDirectories() {
        File nested = new File(tmp.getRoot(), "a/b/c/status.properties");
        FileKeyValueStore store = new FileKeyValueStore(nested);
        store.put("k", "v");
        assertEquals("v", new FileKeyValueStore(nested).getString("k", ""));
    }

    @Test
    public void leavesNoTemporaryFilesBehind() {
        FileKeyValueStore store = new FileKeyValueStore(file);
        for (int i = 0; i < 20; i++) {
            store.put("k", String.valueOf(i));
        }
        String[] names = tmp.getRoot().list();
        Arrays.sort(names);
        assertArrayEquals(new String[] {"settings.properties"}, names);
    }

    @Test
    public void concurrentWritersInOneProcessDoNotLoseKeys() throws Exception {
        final FileKeyValueStore store = new FileKeyValueStore(file);
        Thread[] threads = new Thread[4];
        for (int t = 0; t < threads.length; t++) {
            final int id = t;
            threads[t] = new Thread(new Runnable() {
                @Override
                public void run() {
                    for (int i = 0; i < 25; i++) {
                        store.put("t" + id + "_" + i, "v");
                    }
                }
            });
            threads[t].start();
        }
        for (Thread thread : threads) {
            thread.join();
        }
        for (int t = 0; t < threads.length; t++) {
            for (int i = 0; i < 25; i++) {
                assertTrue("missing t" + t + "_" + i, store.contains("t" + t + "_" + i));
            }
        }
    }
}
