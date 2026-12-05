package radio.wx0mik.tracker;

import android.app.ActivityManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.text.format.DateFormat;
import android.util.Log;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import com.google.android.gms.location.FusedLocationProviderClient;
import com.google.android.gms.location.LocationCallback;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationResult;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;
import java.io.IOException;
import java.util.Date;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import radio.wx0mik.tracker.aprs.AprsIsClient;
import radio.wx0mik.tracker.aprs.AprsPacket;
import radio.wx0mik.tracker.aprs.BeaconSchedule;
import radio.wx0mik.tracker.aprs.BeaconSettings;
import radio.wx0mik.tracker.sn.SpotterNetworkClient;
import radio.wx0mik.tracker.sn.SpotterPosition;

/**
 * Foreground service that takes one location fix per interval (fused provider, so the OS can
 * duty-cycle the GPS) and sends it to APRS-IS. Must be started while the app is visible; Android 14
 * does not allow starting a location service from the background.
 *
 * <p>Runs in its own process (see the manifest) so that Android killing the web view process, for
 * example when Play updates WebView, does not take tracking down with it. It is sticky: if Android
 * kills it anyway, the system restarts it with a null intent and it resumes from the saved settings.
 * Only an explicit stop (the toggle or the notification action) ends it for good.
 */
public class TrackingService extends Service {

    static final String ACTION_STOP = "radio.wx0mik.tracker.action.STOP";
    static final String ACTION_RELOAD = "radio.wx0mik.tracker.action.RELOAD";

    private static final String TAG = "TrackingService";
    private static final String CHANNEL_ID = "tracking";
    private static final int NOTIFICATION_ID = 1;
    private static final String SOFTWARE_NAME = "HamSpotter";
    private static final String SOFTWARE_VERSION = "0.1";
    private static final int NETWORK_TIMEOUT_MS = 10_000;
    private static final long WAKE_LOCK_MS = 30_000L;

    private FusedLocationProviderClient fused;
    private LocationCallback callback;
    private ExecutorService sender;
    private TrackerPrefs prefs;
    /** APRS-IS settings, or null when APRS-IS is switched off. */
    private BeaconSettings settings;
    /** Spotter Network application ID, or null when Spotter Network is switched off. */
    private String snApplicationId;
    private long intervalMs;
    private PowerManager.WakeLock wakeLock;
    private volatile String aprsStatus;
    private volatile String snStatus;

    /**
     * Monotonic times of the last attempt per service, so a changed wall clock cannot stall sending and
     * one service failing does not make the other send twice.
     */
    private volatile long lastAttemptAprs = BeaconSchedule.NEVER;
    private volatile long lastAttemptSn = BeaconSchedule.NEVER;

    /** True if this service is running. Works from any process of this app. */
    @SuppressWarnings("deprecation")
    static boolean isRunning(Context context) {
        ActivityManager manager = (ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE);
        if (manager == null) {
            return false;
        }
        // Since Android 8 this only returns the caller's own services, which is all we need.
        for (ActivityManager.RunningServiceInfo info : manager.getRunningServices(Integer.MAX_VALUE)) {
            if (TrackingService.class.getName().equals(info.service.getClassName())) {
                return true;
            }
        }
        return false;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        prefs = new TrackerPrefs(this);
        fused = LocationServices.getFusedLocationProviderClient(this);
        sender = Executors.newSingleThreadExecutor();
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "hamspotter:send");
        wakeLock.setReferenceCounted(false);
        createChannel();
    }

    @Override
    public int onStartCommand(@Nullable Intent intent, int flags, int startId) {
        String action = intent == null ? null : intent.getAction();
        boolean restartedBySystem = intent == null;
        Log.i(TAG, "onStartCommand action=" + action + " restartedBySystem=" + restartedBySystem);
        if (ACTION_STOP.equals(action)) {
            stopTracking();
            return START_NOT_STICKY;
        }

        try {
            ServiceCompat.startForeground(
                    this,
                    NOTIFICATION_ID,
                    buildNotification("Starting..."),
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        } catch (RuntimeException e) {
            // Missing permission, or Android refused to start a foreground service from here.
            Log.w(TAG, "Could not start foreground: " + e.getClass().getSimpleName());
            prefs.recordError("Could not start tracking: " + e.getClass().getSimpleName());
            stopSelf();
            return START_NOT_STICKY;
        }

        boolean aprsOn = prefs.aprsEnabled();
        boolean snOn = prefs.snEnabled();
        try {
            if (!aprsOn && !snOn) {
                throw new IllegalArgumentException("Turn on APRS-IS or Spotter Network first");
            }
            settings = aprsOn ? prefs.loadValidated() : null;
            snApplicationId = snOn ? prefs.snApplicationIdOrNull() : null;
            if (snOn && snApplicationId == null) {
                throw new IllegalArgumentException("Log in to Spotter Network first");
            }
        } catch (IllegalArgumentException e) {
            prefs.recordError(e.getMessage());
            stopTracking();
            return START_NOT_STICKY;
        }
        intervalMs = prefs.intervalMs();

        // A fresh start from the toggle clears old status; a reload or a system restart keeps it.
        if (!ACTION_RELOAD.equals(action) && !restartedBySystem) {
            prefs.clearStatus();
        }
        lastAttemptAprs = BeaconSchedule.NEVER;
        lastAttemptSn = BeaconSchedule.NEVER;
        aprsStatus = null;
        snStatus = null;
        Log.i(TAG, "services: aprs=" + (settings != null) + " sn=" + (snApplicationId != null)
                + " intervalSeconds=" + intervalMs / 1000);
        startLocationUpdates();
        refreshNotification();
        return START_STICKY;
    }

    private void startLocationUpdates() {
        stopLocationUpdates();
        // Ask more often than we send, so a fix is always near when a send comes due (a single
        // fix per interval arrived early once and the next send was missed). onFix() still sends
        // only when the interval has passed.
        long requestMs = BeaconSchedule.locationRequestIntervalMs(intervalMs);
        LocationRequest request = new LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, requestMs)
                .setMinUpdateIntervalMillis(requestMs)
                .setMaxUpdateDelayMillis(0)
                .setWaitForAccurateLocation(false)
                .build();
        callback = new LocationCallback() {
            @Override
            public void onLocationResult(LocationResult result) {
                Location location = result.getLastLocation();
                if (location != null) {
                    onFix(location);
                }
            }
        };
        try {
            fused.requestLocationUpdates(request, callback, Looper.getMainLooper());
        } catch (SecurityException e) {
            prefs.recordError("Location permission is missing");
            stopTracking();
        }
    }

    private void stopLocationUpdates() {
        if (callback != null) {
            fused.removeLocationUpdates(callback);
            callback = null;
        }
    }

    private void onFix(final Location location) {
        // Keep the latest position for the page to show (replaced each time, never a history).
        long fixTime = location.getTime() > 0 ? location.getTime() : System.currentTimeMillis();
        prefs.recordFix(location.getLatitude(), location.getLongitude(), location.getAccuracy(), fixTime);
        long now = SystemClock.elapsedRealtime();
        final BeaconSettings aprs = settings;
        final String snId = snApplicationId;
        final boolean aprsDue = aprs != null && BeaconSchedule.isDue(now, lastAttemptAprs, intervalMs);
        final boolean snDue = snId != null && BeaconSchedule.isDue(now, lastAttemptSn, intervalMs);
        if (!aprsDue && !snDue) {
            Log.i(TAG, "fix skipped: nothing due, interval " + intervalMs / 1000 + "s");
            return;
        }
        Log.i(TAG, "fix due: aprs=" + aprsDue + " sn=" + snDue);
        if (aprsDue) {
            lastAttemptAprs = now;
        }
        if (snDue) {
            lastAttemptSn = now;
        }
        sender.execute(new Runnable() {
            @Override
            public void run() {
                sendFix(aprs, snId, aprsDue, snDue, location);
            }
        });
    }

    /** Runs on the sender thread. Each service is independent: one failing does not stop the other. */
    private void sendFix(BeaconSettings aprs, String snId, boolean aprsDue, boolean snDue, Location location) {
        wakeLock.acquire(WAKE_LOCK_MS * 2);
        try {
            if (aprsDue) {
                sendAprs(aprs, location);
            }
            if (snDue) {
                sendSpotterNetwork(snId, location);
            }
        } finally {
            if (wakeLock.isHeld()) {
                wakeLock.release();
            }
        }
    }

    private void sendSpotterNetwork(String applicationId, Location location) {
        try {
            double mph = location.hasSpeed() ? location.getSpeed() * 2.236936 : 0;
            double heading = location.hasBearing() ? location.getBearing() : 0;
            SpotterPosition position = SpotterPosition.create(
                    location.getLatitude(), location.getLongitude(), mph, heading, System.currentTimeMillis());
            SpotterNetworkClient.UpdateResult result =
                    new SpotterNetworkClient(SpotterNetworkClient.DEFAULT_BASE_URL, NETWORK_TIMEOUT_MS, NETWORK_TIMEOUT_MS)
                            .updatePosition(applicationId, position);
            if (result.isSuccess()) {
                long now = System.currentTimeMillis();
                prefs.recordSnSent(now);
                Log.i(TAG, "sn send ok");
                setSnStatus("Spotter Network, last sent " + formatTime(now));
            } else {
                // A refusal (403) is not retried until the next interval; anything else retries on the next fix.
                if (!result.isForbidden()) {
                    lastAttemptSn = BeaconSchedule.NEVER;
                }
                Log.w(TAG, "sn send failed: forbidden=" + result.isForbidden());
                prefs.recordSnError(result.getMessage());
                setSnStatus("Spotter Network: " + result.getMessage());
            }
        } catch (IOException e) {
            lastAttemptSn = BeaconSchedule.NEVER;
            Log.w(TAG, "sn send failed: " + e.getClass().getSimpleName());
            prefs.recordSnError("Network error: " + e.getClass().getSimpleName());
            setSnStatus("Spotter Network: network error, will retry on the next fix");
        } catch (IllegalArgumentException e) {
            lastAttemptSn = BeaconSchedule.NEVER;
            prefs.recordSnError(e.getMessage());
            setSnStatus("Spotter Network: invalid position");
        }
    }

    private void sendAprs(BeaconSettings current, Location location) {
        try {
            String packet = AprsPacket.formatPosition(
                    current.getCallsign(),
                    location.getLatitude(),
                    location.getLongitude(),
                    current.getSymbolTable(),
                    current.getSymbolCode(),
                    current.getComment());
            String login = AprsPacket.loginLine(
                    current.getCallsign(), current.getPasscode(), SOFTWARE_NAME, SOFTWARE_VERSION);
            AprsIsClient.Result result =
                    new AprsIsClient(current.getHost(), current.getPort(), NETWORK_TIMEOUT_MS, NETWORK_TIMEOUT_MS)
                            .send(login, packet);
            if (result.isSent()) {
                long now = System.currentTimeMillis();
                prefs.recordSent(now);
                Log.i(TAG, "send ok");
                setAprsStatus("APRS-IS as " + current.getCallsign() + ", last sent " + formatTime(now));
            } else {
                // Not verified: retry on the very next fix instead of waiting out the interval.
                lastAttemptAprs = BeaconSchedule.NEVER;
                Log.w(TAG, "send failed: login not verified");
                prefs.recordError("APRS-IS did not verify the login. Check the callsign and passcode.");
                setAprsStatus("Login not verified. Check callsign and passcode.");
            }
        } catch (IOException e) {
            lastAttemptAprs = BeaconSchedule.NEVER;
            Log.w(TAG, "send failed: " + e.getClass().getSimpleName());
            prefs.recordError("Network error: " + e.getClass().getSimpleName());
            setAprsStatus("Network error, will retry on the next fix");
        } catch (IllegalArgumentException e) {
            lastAttemptAprs = BeaconSchedule.NEVER;
            prefs.recordError(e.getMessage());
            setAprsStatus("Invalid settings");
        }
    }

    private void setAprsStatus(String text) {
        aprsStatus = text;
        refreshNotification();
    }

    private void setSnStatus(String text) {
        snStatus = text;
        refreshNotification();
    }

    private void refreshNotification() {
        StringBuilder text = new StringBuilder();
        if (aprsStatus != null) {
            text.append(aprsStatus);
        }
        if (snStatus != null) {
            if (text.length() > 0) {
                text.append(System.lineSeparator());
            }
            text.append(snStatus);
        }
        updateNotification(text.length() == 0 ? "Waiting for the first GPS fix..." : text.toString());
    }

    private void stopTracking() {
        Log.i(TAG, "stopping");
        stopLocationUpdates();
        prefs.clearFix();
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override
    public void onDestroy() {
        Log.i(TAG, "onDestroy");
        stopLocationUpdates();
        sender.shutdown();
        if (wakeLock != null && wakeLock.isHeld()) {
            wakeLock.release();
        }
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    // ---- notification -----------------------------------------------------------------------

    private void createChannel() {
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID, "Location broadcasting", NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("Shown while your position is being broadcast");
        getSystemService(NotificationManager.class).createNotificationChannel(channel);
    }

    private Notification buildNotification(String text) {
        Intent open = new Intent(this, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openIntent =
                PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Intent stop = new Intent(this, TrackingService.class).setAction(ACTION_STOP);
        PendingIntent stopIntent =
                PendingIntent.getService(this, 1, stop, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);

        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_beacon)
                .setContentTitle("BROADCASTING your location")
                .setContentText(text)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .setContentIntent(openIntent)
                .addAction(0, "Stop", stopIntent)
                .build();
    }

    private void updateNotification(String text) {
        getSystemService(NotificationManager.class).notify(NOTIFICATION_ID, buildNotification(text));
    }

    private String formatTime(long wallClockMs) {
        return DateFormat.getTimeFormat(this).format(new Date(wallClockMs));
    }
}
