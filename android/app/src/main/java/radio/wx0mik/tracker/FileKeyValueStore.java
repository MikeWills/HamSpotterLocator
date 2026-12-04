package radio.wx0mik.tracker;

import java.io.File;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.Reader;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.Properties;

/**
 * A tiny key/value store backed by one properties file, safe to use from two processes.
 *
 * <p>Every read goes to disk, and every write replaces the file atomically, so the UI process and
 * the tracking-service process always see each other's latest values. (SharedPreferences cannot
 * promise this across processes.) Each file should have a single writing process; the read-modify-write
 * in here only protects against threads within one process.
 */
final class FileKeyValueStore {

    /** Threads of this process share one lock per file path. */
    private static final Map<String, Object> LOCKS = new HashMap<>();

    private final File file;
    private final Object lock;

    FileKeyValueStore(File file) {
        this.file = file.getAbsoluteFile();
        synchronized (LOCKS) {
            Object existing = LOCKS.get(this.file.getPath());
            if (existing == null) {
                existing = new Object();
                LOCKS.put(this.file.getPath(), existing);
            }
            this.lock = existing;
        }
    }

    String getString(String key, String fallback) {
        synchronized (lock) {
            return read().getProperty(key, fallback);
        }
    }

    int getInt(String key, int fallback) {
        String value = getString(key, null);
        if (value == null) {
            return fallback;
        }
        try {
            return Integer.parseInt(value.trim());
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    long getLong(String key, long fallback) {
        String value = getString(key, null);
        if (value == null) {
            return fallback;
        }
        try {
            return Long.parseLong(value.trim());
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    boolean contains(String key) {
        synchronized (lock) {
            return read().containsKey(key);
        }
    }

    void put(String key, String value) {
        edit(Collections.singletonMap(key, value), Collections.<String>emptyList());
    }

    void remove(String... keys) {
        edit(Collections.<String, String>emptyMap(), java.util.Arrays.asList(keys));
    }

    /** Applies all puts and removes in one atomic write. */
    void edit(Map<String, String> puts, Collection<String> removes) {
        synchronized (lock) {
            Properties current = read();
            for (String key : removes) {
                current.remove(key);
            }
            for (Map.Entry<String, String> entry : puts.entrySet()) {
                current.setProperty(entry.getKey(), entry.getValue());
            }
            write(current);
        }
    }

    /** A missing, unreadable or corrupt file reads as empty. */
    private Properties read() {
        Properties properties = new Properties();
        if (!file.isFile()) {
            return properties;
        }
        try (Reader reader = new InputStreamReader(Files.newInputStream(file.toPath()), StandardCharsets.UTF_8)) {
            properties.load(reader);
        } catch (IOException | IllegalArgumentException e) {
            return new Properties();
        }
        return properties;
    }

    private void write(Properties properties) {
        File parent = file.getParentFile();
        if (parent != null && !parent.isDirectory() && !parent.mkdirs() && !parent.isDirectory()) {
            throw new IllegalStateException("Cannot create " + parent);
        }
        File temp = new File(parent, file.getName() + ".tmp");
        try {
            try (Writer writer = new OutputStreamWriter(Files.newOutputStream(temp.toPath()), StandardCharsets.UTF_8)) {
                properties.store(writer, null);
            }
            try {
                Files.move(temp.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            } catch (AtomicMoveNotSupportedException e) {
                Files.move(temp.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING);
            }
        } catch (IOException e) {
            temp.delete();
            throw new IllegalStateException("Cannot save " + file.getName(), e);
        }
    }
}
