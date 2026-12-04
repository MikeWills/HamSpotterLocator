# Native always-on tracking app: plan

Status: planned, nothing built. Phase 0 (Spotter Network API research and testing) is finished.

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
| Tech | Capacitor wrapping the existing `index.html`, plus a background-geolocation plugin |
| Interval | Picker: 1, 2, 5 (default), 10, 15 minutes. Floor of 1 minute for both services. One shared setting. Applies on the next cycle, persists on device. |
| Smart beaconing | Not in scope. One fixed interval. |
| Offline queue | Not in scope. After a dropped connection, send only the current position. |
| APRS-IS | Direct TCP from the app, connect, send, disconnect each cycle. No relay. |
| Spotter Network | Direct HTTPS from the app. Optional. |
| SN `active` flag | Always send `1`. No UI for it. |
| Off toggle | Stops sending. Does not remove the marker (see below). |
| Credentials | Stored on the device only. For SN, log in once and keep only the application ID, never the password. |

## Spotter Network API (verified by live test)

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
  lingers (the docs describe a 180-minute window for the positions list). The toggle should say so.
- The API echoes the application ID in the update response. Never log raw responses.

Unknown:

- SN's rate limit is undocumented. The login can return `403` "banned, Abuser".
  Stay at or above 1-minute intervals. A radar app already posts about every 5 minutes without trouble.

## APRS-IS (researched, not yet tested)

- Connect over TCP to a regional rotate on port 14580 (https://www.aprs-is.net/Connecting.aspx).
  The first line is `user CALLSIGN-SSID pass PASSCODE vers appname version`.
- Some servers also accept HTTP POST on port 8080 (https://aprs-is.net/SendOnlyPorts.aspx).
  It was not confirmed that the rotate servers do, so TCP is the plan.
- Requires a valid amateur callsign and its APRS passcode. Beacon slowly and do not spam.
- To verify in Phase 1: the packet shows on aprs.fi under the chosen callsign-SSID.

## Phases

0. **Spotter Network research.** Done. See above.
1. **Android MVP (3 to 5 days, plus about half a day for the interval picker).**
   Capacitor project, foreground service taking one GPS fix per interval, APRS toggle,
   interval picker, persistent "BROADCASTING" notification, last-sent and next-send times on screen.
2. **Spotter Network (1 to 2 days).** SN toggle and one-time login. Optional.
   Acceptance: our own marker appears in a radar app (not only in the API read-back).
3. **iOS (2 to 3 days).** "Always" permission, background modes, TestFlight
   (Apple Developer account is $99/year).
4. **Field test.** Screen off for an hour or more on each phone while switching between
   radar and NWS Chat. Only buy a paid iOS background-location plugin if the free one fails here.

## Test device

An older wifi-only Android phone. GPS works without cellular, and wifi is enough for both services.
For drive tests, tether it to another phone's hotspot. Confirm it has a GPS chip and check its
Android version against Capacitor's minimum (not yet verified).

## Risks and open questions

- Background reliability: Samsung, Xiaomi and some other Android brands kill background apps
  unless the app is set to unrestricted battery use. On iOS, swiping the app away stops tracking.
- Battery: GPS in the background is roughly 5 to 10% per hour if kept on. One fix per interval
  should cut that. Measure it in the field test.
- At highway speed, a 5-minute interval leaves about 5 to 6 miles between updates. The picker covers this.
- Repo layout: adding `android/` and `ios/` conflicts with the "everything in `index.html`" rule.
  Keep `index.html` as the source of truth and copy it into the app at build time.
- Several radar apps already report to SN. The new app's unique value is always-on APRS
  plus one toggle for both.

## Testing notes

The SN checks were done with throwaway PowerShell scripts, not committed. They used the
sample coordinates from the API docs (Golden, CO) so a posted test position could not be
mistaken for a radar app's report of the spotter's real location.
