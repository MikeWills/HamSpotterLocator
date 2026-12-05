# Native always-on tracking app: plan and status

Status (2026-12-04): the Android app is built and runs on the test phone. APRS-IS is verified
live. Spotter Network (SN) is built and unit-tested but **not yet verified live**. iOS has not
been started. Nothing is released or deployed; the work is on branch `feature/android-app`.

## Goal

An Android (first) and iOS app that keeps broadcasting the spotter's current position
in the background, to **APRS-IS** and **Spotter Network (SN)**, with one-tap on/off
for each. Only the current position matters; there is no track history.

## Why a native app (not the web page)

- A web page loses GPS when the screen locks or the tab is backgrounded. iOS is worst.
- Always-on tracking while switching to radar and NWS Chat needs a background service
  (Android foreground service, iOS "Always" location permission).
- A background service also keeps GPS warm, which fixes the slow first fix when opening the page.
- Browsers cannot open raw TCP, which APRS-IS uses. A native app can.

## Decisions

| Topic | Decision |
|---|---|
| Platforms | Android first, iOS second |
| Tech | Capacitor v9 shell around the existing `index.html` (UI, settings, status), plus a **custom native Java foreground service** that does the location fixes and all network sends. No third-party background-geolocation plugin. |
| Why not a plugin | The free `@capacitor-community/background-geolocation` hard-codes a 1-second high-accuracy request (`setInterval(1000)`), so GPS never sleeps, and it delivers locations to the web view. The paid Transistorsoft plugin needs a license for release builds on both platforms (since v9). |
| Android target | Android 14 test phone (Samsung). Capacitor v9 needs Android 8.0 (API 26) or newer. |
| Location | One fix per interval from the fused location provider (`play-services-location`, high accuracy, min update interval equal to the interval), so the OS can duty-cycle GPS. Sends happen inside the service, not in JavaScript. |
| Process model | The service runs in its **own process** (`android:process=":tracker"`) and is **sticky**. See "Overnight test" for why. |
| Services | APRS-IS and Spotter Network each have their own switch and their own send schedule. At least one must be on to start. Failing one never makes the other send twice. |
| APRS config | All user-entered and stored on the device, nothing baked in: callsign-SSID, passcode, server, symbol, comment. The passcode is entered by the user, not auto-generated from the callsign. |
| Interval | Picker: 1, 2, 5 (default), 10, 15 minutes. Floor of 1 minute for both services. One shared setting. |
| Smart beaconing | Not in scope. One fixed interval. |
| Offline queue | Not in scope. After a failure, send only the current position on the next fix. |
| APRS-IS | Direct TCP from the app, connect, log in, send, disconnect each cycle. Sent only if the server answers `verified`. |
| Spotter Network | Direct HTTPS from the app. Optional. Sends `elev` 0, whole-number `mph` and `dir` from the fix, `active` 1, `gps` 1. |
| SN `active` flag | Always send `1`. No UI for it. |
| Off toggle | Stops sending. Does not remove the SN marker (see below). |
| Credentials | Device only. SN: log in once and keep only the application ID, encrypted; the password is used for that one request and never stored. APRS passcode is encrypted the same way (Android Keystore, AES-256-GCM). `allowBackup` is off. |
| Storage | Two small files re-read on every access (`FileKeyValueStore`, atomic writes): settings (written by the UI process) and status (written by the service process). SharedPreferences is not safe across two processes. |
| Background location | `ACCESS_BACKGROUND_LOCATION` ("Allow all the time") is **requested but not required** to broadcast. It is there so Android 14 will let the service restart after a kill. The panel shows a hint and a button until it is granted. |

## Overnight test (what we learned)

The first overnight run sent a packet every ~5 minutes for 84 minutes (00:54 to 02:18) with the
screen off, then stopped for good. The phone log showed the cause at 02:21:33:
`Killing ... radio.wx0mik.tracker: stop com.google.android.webview due to installPackageLI`.
A background WebView update from Google Play killed the app process. The service lived in that
process and was `START_NOT_STICKY`, so nothing restarted it.

This was not Samsung battery management. The fix (v1.10) was to run the service in its own
process (no WebView there) and make it `START_STICKY`.

Still unproven: that the new build survives a night, and that a sticky restart really resumes
sending on Android 14. Test it by killing the `:tracker` process on purpose
(`adb shell run-as radio.wx0mik.tracker kill -9 <pid>` on a debug build) and watching it return.

## Spotter Network API (verified by live test, before the app existed)

Docs: https://spotternetwork.docs.apiary.io/ (host `https://www.spotternetwork.org/`).

1. `POST /login` with `{username, password}` returns `{success, id, marker, CanReport}`.
   `id` is the application ID (treat as a secret). `marker` is the public ID.
2. `POST /positions/update` with `{id, report_at, lat, lon, elev, mph, dir, active, gps}`
   returns `{position: {...}, success: true}`.
3. `POST /positions` with `{id, markers: [n]}` reads positions back.

Verified facts:

- `report_at` is **UTC**, format `YYYY-MM-DD HH:MM:SS`.
- A write reads back immediately, with no delay observed.
- SN keeps one marker per spotter. The last write wins. Radar apps that report to SN
  (about every 5 minutes from the same phone) write the same marker, so they only duplicate.
- A test position posted to Golden, CO appeared in a third-party radar app, so what we post
  reaches the place spotters look. The SN **web map** did not show it (cause unknown,
  possibly caching or a filter), so do not use the web map for verification.
- `active=0` does **not** hide the marker, and the read endpoint still returns it.
  Likely `active` means "actively spotting". Always send `1`.
- There is no documented endpoint to delete a position. After the app stops, the marker
  lingers (the docs describe a 180-minute window for the positions list). The panel says so.
- The API echoes the application ID in the update response. Never log raw responses.

Not verified (the tests so far only sent `elev`, `mph` and `dir` as 0):

- The units of `elev` (the app sends 0).
- That real `mph` and `dir` values are accepted. Check with a read-back after the first live run.
- SN's rate limit is undocumented. The login can return `403` "banned, Abuser". The app treats a
  403 as a refusal and does not retry until the next interval. Stay at or above 1-minute intervals.

## APRS-IS (verified live)

- TCP to `rotate.aprs2.net:14580`. First line `user CALL-SSID pass PASSCODE vers HamSpotter 0.1`,
  then wait for `# logresp CALL verified`. The packet is sent only if verified.
- Live result, seen on aprs.fi: `WX0MIK-2>APZHSL,TCPIP*,qAC,T2SPAIN2:!DDMM.mmN/DDDMM.mmW>SKYWARN spotter`.
  The `qAC` hop shows the server accepted the login. `TCPIP*` is an accepted path, and
  `APZHSL` (experimental tocall) is accepted.
- The rotate hands out a different server each time, so the server name in the path changes.
- Some servers also accept HTTP POST on port 8080. Not used.
- Requires a valid amateur callsign and its APRS passcode. Beacon slowly and do not spam.

## Architecture

```
index.html (panel)  <-- Capacitor bridge -->  TrackerPlugin (UI process)
                                                  |  start/stop/reload intents
                                                  v
                                         TrackingService (":tracker" process, sticky)
                                           fused location -> per-service schedule
                                           -> AprsIsClient (TCP)   -> APRS-IS
                                           -> SpotterNetworkClient (HTTPS) -> SN
        settings file (UI writes)  <--->  status file (service writes)
```

- Pure logic lives in `android/app/src/main/java/radio/wx0mik/tracker/aprs/` and `.../sn/`,
  and is unit tested on the JVM without a device.
- `isRunning` is detected with `ActivityManager`, because a static flag is not shared across processes.
- The web page only shows the panel inside the native app (`Capacitor.Plugins.Tracker`). On the
  normal website the panel stays hidden. In a bundler-free page the bridge exposes plugins as
  `Capacitor.Plugins.Tracker`; `registerPlugin` does not exist there (found on a real device).

## Phases

0. **Spotter Network research.** Done.
1. **Android MVP.** Done and installed on the test phone. Includes the service, APRS-IS send,
   interval picker, settings panel, "BROADCASTING" notification, per-service switches,
   own-process sticky service, and the "Allow all the time" prompt.
   Acceptance met: a real packet reached aprs.fi. Overnight acceptance not yet met (see above).
2. **Spotter Network.** Code and tests done (client, login, switches, status). **Open:** log in
   with the real account on the phone and confirm our marker appears in a radar app.
3. **iOS (about 5 to 7 working days, was estimated 2 to 3).** Planned in detail in
   [ios-plan.md](ios-plan.md): needs macOS/Xcode (build machine decision), an Apple Developer
   account, and a measured background-location strategy before the port. Not started.
4. **Field test.** Screen off for an hour or more while switching between radar and NWS Chat,
   then a long drive. Measure real battery drain. Set the app to unrestricted battery on Samsung.

## Test coverage

- Java (JUnit, JVM): 158 tests. APRS packet and login formatting, the APRS-IS client against a fake
  TCP server, beacon schedule, settings validation, the file store, the SN client against a fake
  HTTP server, SN position clamping. Run: `cd android && ./gradlew :app:testDebugUnitTest`.
- JavaScript (node:test + jsdom): 64 tests for the panel (including the built-in help) with a mocked plugin. Run: `npm test`.
- Not covered by automated tests (checked on the device by hand): the service, the plugin, permissions,
  Doze behavior, sticky restart, and the live network calls.
- Build: `npm run sync` copies `index.html` into the app, then `cd android && ./gradlew :app:assembleDebug`.
  Record the Gradle exit code explicitly; a piped command's exit code is not Gradle's.

## Test device

An older wifi-only Samsung phone on Android 14 (meets Capacitor v9's Android 8.0 minimum). GPS works
without cellular, and wifi is enough for both services. For drive tests, tether it to another phone's
hotspot. Still to confirm: that it has a GPS chip (open a maps app outdoors on wifi only).

Dev machine: Node and JDK 21 were already present. Android Studio is installed via
`winget install Google.AndroidStudio`; it provides the SDK and `adb`.

## Risks and open questions

- Background reliability: Samsung, Xiaomi and some other Android brands kill background apps
  unless the app is set to unrestricted battery use. On iOS, swiping the app away stops tracking.
- Battery: GPS in the background is roughly 5 to 10% per hour if kept on. One fix per interval
  should cut that. Measure it in the field test.
- At highway speed, a 5-minute interval leaves about 5 to 6 miles between updates. The picker covers this.
- One beacon went missing near 01:34 in the overnight run while the activity went to the background.
  Cause unknown. The service now logs every fix, skip, send and stop (no coordinates or secrets) so a
  gap can be explained from `adb logcat -s TrackingService`.
- Saved settings from before v1.10 are not migrated; the callsign and passcode were re-entered once.
- The web build injects `NOMINATIM_EMAIL` in CI; the app build copies `index.html` as is, so the
  placeholder `YOUR_EMAIL_HERE` is still in the app's page. Decide what the app should send.
- The page's Content-Security-Policy has not been checked inside the app.
- Deploy: the web deploy rsyncs the whole repo minus excludes (`/android/`, `/ios/`, `/docs/`, `/tests/`,
  `/node_modules/` and package files). Anything new at the repo root must be added to
  `.github/workflows/deploy.yml` or it goes live. `/docs/` and `CLAUDE.md` were briefly public before
  PR #2 added the excludes; rsync `--delete` does not remove excluded files already on the server.
- Several radar apps already report to SN. The new app's unique value is always-on APRS
  plus one toggle for both.

## Next steps

1. On the phone: enter the APRS settings, start, tap "Allow location all the time", then run
   the process and sticky-restart checks.
2. Log in to Spotter Network, turn it on, and confirm the marker in a radar app and by read-back.
3. Overnight run with the new build. Compare packet gaps with `adb logcat -s TrackingService`.
4. Split `feature/android-app` into reviewable PRs (one logical change each). Never tag or deploy
   without an explicit go for that release.
5. iOS port.

## Testing notes

The SN checks before the app existed were done with throwaway PowerShell scripts, not committed.
They used the sample coordinates from the API docs (Golden, CO) so a posted test position could not
be mistaken for a radar app's report of the spotter's real location.
