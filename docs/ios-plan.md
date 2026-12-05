# iOS build: plan

Status (2026-12-04): **planning only.** Nothing is built. Android is the reference
implementation and is still being field-tested; this plan is revisited after that testing.
Android status and decisions: [native-app-plan.md](native-app-plan.md).

## Decisions and facts (2026-12-04)

| Topic | Answer | Consequence |
|---|---|---|
| Test phone | iPhone 14, latest iOS | Meets Capacitor 9's iOS 16 floor. Real GPS and Always permission available. |
| Mac | Intel MacBook, on the newest macOS it supports | **Cannot run Xcode 27.** Apple's Xcode 27 release notes say it runs only on Apple silicon Macs, and Capacitor 9 requires Xcode 27. The Intel MacBook is not a build machine for this project. |
| Xcode installed | Probably, version unknown | Irrelevant to Capacitor 9 on an Intel Mac, because the newest Xcode that runs there (26.x) is too old. |
| Apple Developer account | None yet | Needed for TestFlight and for signed CI builds. A free account only allows 7-day installs from Xcode, and Xcode 27 is out anyway. Creating the account is Mike's decision (it is an account and a fee). |

**Build path chosen (proposed): GitHub Actions on the hosted Xcode 27 runner**, which GitHub
made generally available in October 2026 (labels `xcode-27` and `xcode-27-xlarge`, arm64 only).
It builds, signs and uploads to TestFlight; the iPhone installs from TestFlight. No Mac is
needed for building.

What this costs: no Xcode debugger and no on-device Xcode console. Debugging has to be
log-driven. To verify: whether the Intel MacBook's Console app can read the connected
iPhone's logs without Xcode (it should not need Xcode, but this was not checked). The app will
write the same kind of decision log as Android (no coordinates or secrets) so a gap can be
explained.

Alternatives if CI-only turns out too slow to iterate: an Apple silicon Mac (a used Mac mini
is the cheap route), or a rented cloud Mac. Pinning iOS to Capacitor 8.x on this older Mac is
not recommended: the Android app is on Capacitor 9, and the two platforms should stay on one
Capacitor version.

## Goal

The same app on an iPhone: broadcast the spotter's current position to APRS-IS and Spotter
Network in the background, with an easy on/off for each. Current position only, no track
history, credentials stay on the device.

## What carries over and what is new

| Piece | iOS plan |
|---|---|
| `index.html` (screens, settings, theme, county display) | **Reused as is.** Same page, same 135 JavaScript tests. Needs iOS touches (below). |
| Plugin interface (`Capacitor.Plugins.Tracker`) | **Same methods and state shape**, so the page does not change. |
| APRS-IS and Spotter Network protocols | **Rewritten in Swift** (they are Java today). Same behavior, same test vectors. |
| Background location and scheduling | **New, and the hard part.** iOS works very differently from Android (see below). |
| Credential storage | Keychain instead of Android Keystore. |
| Build and release | Needs macOS and Xcode. Mike works on Windows, so this needs a plan (see "Building without a Mac"). |

## Hard constraints (read these first)

1. **Xcode only runs on macOS.** An iOS build, signing and upload all need a Mac or a cloud Mac.
2. **Apple Developer Program membership is required** to install on a real iPhone beyond a
   7-day free-signing trial, and for TestFlight. The fee was planned as $99 per year; confirm
   on Apple's site before paying (this planning pass did not verify it).
3. **iOS has no foreground service.** An app is suspended in the background unless the system
   has a reason to keep it running. Continuous location updates are the reason we use
   (background mode "Location updates" plus "Always" permission). The system shows a blue
   status-bar indicator while this is happening. This replaces Android's "BROADCASTING"
   notification.
4. **If the user force-quits the app (swipes it away), tracking stops.** Apple's documentation
   says a terminated app is not relaunched for ordinary location updates; only region
   monitoring or the significant-change service can relaunch it, and developers report that
   relaunch is unreliable, with one report that it stopped working on iOS 26. Treat
   swipe-away as "tracking ends" and say so in the Help text. Do not promise automatic restart.
5. **Capacitor 9 build requirements.** The Capacitor 9 upgrade guide lists Xcode 27 or newer,
   iOS 16 or newer as the deployment target, and Node 24 or newer. Xcode 27 runs only on
   Apple silicon Macs, so an Intel Mac cannot build this project. (The main Capacitor iOS docs
   page still says Xcode 26; the upgrade guide is the newer source.) The hosted GitHub runner
   `xcode-27` has it.
6. **Third-party notes, not verified here:** apps coming from Capacitor 8.4 or earlier need the
   UIScene lifecycle changes from 8.5, and under Swift 6 `@UIApplicationMain` becomes `@main`.
   A fresh `npx cap add ios` on Capacitor 9 should generate the right files; check the
   generated project rather than relying on this note.

## Architecture on iOS

```
index.html (same page)  <-- Capacitor bridge -->  TrackerPlugin (Swift)
                                                       |
                                          TrackingController (Swift)
                                            CLLocationManager (background location)
                                            -> due check (same rule as BeaconSchedule)
                                            -> AprsIsClient (TCP)  -> APRS-IS
                                            -> SpotterNetworkClient (HTTPS) -> SN
        Keychain: passcode, SN application ID      UserDefaults: settings, last status
```

iOS runs the plugin and the tracker in **one process**, so the two-process file-store
workaround on Android is not needed. Settings can live in UserDefaults and secrets in the
Keychain.

### Android to iOS mapping

| Android | iOS |
|---|---|
| Foreground service (`location` type) | Background mode "Location updates" with `allowsBackgroundLocationUpdates`; the blue indicator replaces the notification |
| Fused location, one fix per interval | `CLLocationManager`; the interval strategy is an **open question** (below) |
| `ACCESS_BACKGROUND_LOCATION` ("Allow all the time") | "Always" authorization, requested after "When In Use" |
| Keystore AES-256-GCM `SecretBox` | Keychain item, `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` (needed so a background send can read it) |
| `START_STICKY` restart | None. Optionally significant-change relaunch as a best effort, not relied on |
| Wake lock around a send | `UIApplication.beginBackgroundTask` around a send |
| Keep screen on (`FLAG_KEEP_SCREEN_ON`) | `UIApplication.shared.isIdleTimerDisabled` |
| Battery "Unrestricted" help text | Replace with: do not force-quit the app; allow "Always"; keep "Background App Refresh" on |

### Open design question: how to send every N minutes

Android asks the OS for a fix about every N/3 minutes and sends when the interval is due.
iOS has no equivalent power-saving mode, so there are three candidates:

1. **Continuous updates at reduced accuracy** (for example 100 m accuracy, no distance
   filter) and send when the interval is due. Simple and reliable at keeping the app alive.
   Battery cost unknown.
2. **Updates with a distance filter plus a timer.** Saves battery, but a stationary phone
   receives no updates, so the app may be suspended and miss its timer. Probably not enough.
3. **Significant-change only.** Very low power, but updates are coarse and irregular. Not
   suitable for a 1 to 15 minute beacon.

Plan: prototype candidate 1 first on a real iPhone, measure battery over an hour and over a
drive, and compare with candidates 2 and 3 only if candidate 1 is too costly. **Do not
write the full port until this is measured**, because it decides the design.

## Work needed in the shared page

- Add `viewport-fit=cover` and safe-area padding (`env(safe-area-inset-*)`) so the header and
  content avoid the notch and home indicator. The website screenshot already showed the
  header sitting inside the notch area.
- The page's own geolocation prompt is the WKWebView one; while broadcasting, the page uses
  the native fix (already built for Android), so only the not-broadcasting case uses it.
  Check the permission text.
- Settings back navigation uses the URL hash; WKWebView has swipe-back, which works with
  hash history but should be checked.
- Help text: replace Android battery steps with iOS steps when the platform is iOS.
- Add a platform check so the Android-only wording ("Allow all the time", Samsung battery
  steps, notification) is not shown on iOS.

## Info.plist and permissions

- `UIBackgroundModes`: `location`.
- `NSLocationWhenInUseUsageDescription` and `NSLocationAlwaysAndWhenInUseUsageDescription`:
  plain explanations, for example "Ham Spotter Locator sends your position to the services
  you turn on (APRS-IS and Spotter Network), also while the app is in the background."
- Privacy manifest and App Store privacy answers: precise location, shared with the user's
  chosen services, not linked to advertising, no tracking across apps.
- Background App Refresh does not control location updates, but mention it in Help.

## Building without a Mac

| Option | Notes |
|---|---|
| Borrow or buy a Mac | Easiest for debugging on a device. Needed anyway for first-time provisioning if CI is not used. |
| GitHub Actions `macos` runner plus fastlane | Own the pipeline: build, sign with fastlane match or an API key, upload to TestFlight. Free tier minutes apply. **Check that a runner image with the required Xcode exists.** |
| Managed cloud build (for example Capgo Build, Codemagic) | Less signing work; paid; not evaluated in detail here. |

Recommendation, now that the Mac is Intel: **GitHub Actions `xcode-27` runner plus TestFlight
internal testing.** See "Decisions and facts" above.

Key and certificate handling follows Mike's rules: secrets live in GitHub Actions secrets,
never in the repo, and no deploy or tag happens without an explicit go.

## Distribution

- **TestFlight, internal testers (recommended first).** No App Review for internal builds,
  up to 100 internal testers who are App Store Connect users, builds last 90 days (a new
  upload is needed about every 90 days). Fits a personal ham tool.
- **TestFlight external or App Store.** Needs App Review, a privacy policy URL, a reason for
  background location, and a review note explaining that location is used for a visible,
  user-controlled broadcast. Apple can reject wrappers around a website; this app has real
  native background work, which helps. Decide later whether other spotters should get it.

## Testing

- **Unit tests (XCTest) on the macOS runner:** APRS packet and login formatting, passcode-free
  login line, due-check schedule, Spotter Network request building and response parsing,
  position clamping. **Share test vectors** with the Java tests (a JSON file of inputs and
  expected strings) so both platforms must produce identical packets.
- **Fake-server tests:** same raw-socket fakes idea as Android, using a local listener.
- **Manual device tests (the iOS version of the Android weekend list):** first APRS send;
  Spotter Network marker; screen-off for an hour; app switching; drive test; overnight;
  behavior after force-quit (expected: stops); behavior after reboot (expected: stops until
  the app is opened); battery drain.
- JavaScript tests keep running on any platform with `npm test`.

## Phases

| Phase | Work | Estimate | Done when |
|---|---|---|---|
| 0. Decisions and prerequisites | Apple Developer account, Mac or CI choice, iPhone model and iOS version known | 1 to 2 hours of Mike's time | Questions below are answered |
| 1. Pipeline | `npx cap add ios`, empty shell builds on CI, signed, installs from TestFlight | 0.5 to 1 day | The page loads on the iPhone and the broadcast panel shows "unavailable" |
| 2. Location strategy prototype | Swift spike: background location plus a timer, measured on the phone | 1 day plus measuring | A strategy chosen with battery numbers |
| 3. Protocols | Swift APRS-IS client and Spotter Network client with shared test vectors | 1 day | Tests green; one live packet seen on aprs.fi from iOS |
| 4. Plugin and controller | `TrackerPlugin` with the same methods, Keychain, settings, start/stop, status | 1 to 1.5 days | The existing panel works unchanged |
| 5. Page iOS touches | Safe areas, platform-specific Help, back navigation | 0.5 day | Looks right on an iPhone |
| 6. Field test | Screen-off hour, drive, overnight | A weekend | Gaps within the same limits as Android |
| 7. Release decision | TestFlight only, or App Store | Decide after phase 6 | Decision recorded here |

Total: roughly 5 to 7 working days after prerequisites, plus field testing. The estimates are
mine, not measured.

## Risks

- **No Mac:** the largest schedule risk. Everything slows down if debugging on a device is
  not possible.
- **Location strategy battery cost** is unknown until phase 2.
- **Force-quit and reboot stop tracking** and cannot be fully fixed. Must be explained in Help.
- **Capacitor 9 and Xcode 27** requirements may exclude hosted runners or older Macs.
- **Review risk** if distributed through the App Store.
- **Custom plugin registration** in Capacitor 9 for iOS has to be checked against the current
  docs when the project is generated; Android needed a special case (no `registerPlugin` in
  a bundler-free page).

## Open questions for Mike (before phase 1)

Answered 2026-12-04: iPhone 14 on the latest iOS; Intel MacBook (not usable for Xcode 27);
no Apple Developer account yet.

1. **Create an Apple Developer account?** Required for TestFlight and signed CI builds. Fee and
   enrolment are Mike's call; confirm the current price on Apple's site before paying.
2. **Personal use via TestFlight, or other spotters too?** Personal use needs no App Review.
3. **Is a CI-only workflow acceptable, or should an Apple silicon Mac be added?** Decide after
   phase 1 shows how slow the loop is.

## Sources

- Capacitor 9 upgrade guide: https://capacitorjs.com/docs/next/updating/9-0
- Capacitor iOS docs: https://capacitorjs.com/docs/next/ios
- Swift Package Manager with Capacitor: https://capacitorjs.com/docs/next/ios/spm
- Terminated apps and location relaunch (Apple developer forums):
  https://developer.apple.com/forums/thread/701377 and
  https://developer.apple.com/forums/thread/826964
- Background session API behavior (Apple developer forums):
  https://developer.apple.com/forums/thread/794100
- TestFlight overview: https://developer.apple.com/help/app-store-connect/test-a-beta-version/overview-of-testflight/
- fastlane on GitHub Actions: https://docs.fastlane.tools/best-practices/continuous-integration/github/
- Building iOS from Windows with Capacitor: https://capgo.app/blog/build-ios-app-from-windows-capacitor-capgo-build/
- Xcode 27 and Intel Macs: https://developer.apple.com/forums/thread/829619 and
  https://blakecrosley.com/blog/xcode-27-release
- GitHub Xcode 27 runner image (generally available): https://github.blog/changelog/2026-10-16-xcode-27-runner-image-generally-available/
- Free Personal Team limits: https://developer.apple.com/support/compare-memberships
