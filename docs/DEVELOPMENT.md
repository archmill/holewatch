# Development

How to run, test and build HoleWatch. For how the code is organized, see [ARCHITECTURE.md](ARCHITECTURE.md).

## Requirements

- Node.js 22 or later and npm.
- A Pi-hole v6 or AdGuard Home server your phone or emulator can reach, to try the app against. No server? Use the [demo server](#try-it-without-a-server).
- To build the app: an [Expo](https://expo.dev/) account for cloud builds with EAS, or Android Studio with the Android SDK for local builds.

## Commands

| Command | What it does |
|---|---|
| `npm install` | Install dependencies |
| `npm start` | Start the Metro dev server for the dev client |
| `npm run android` / `npm run ios` | Build and run on an emulator or connected device |
| `npm run typecheck` | Type-check the project with `tsc` |
| `npm test` | Run the unit tests (Node's test runner, through `tsx`) |
| `npm run demo` | Start a fake Pi-hole and AdGuard Home with made-up data (see [Try it without a server](#try-it-without-a-server)) |
| `npm run verify:api` | Check the server API calls the app relies on (see [Checking server APIs](#checking-server-apis)) |
| `npm run build:apk` | Build a standalone release APK locally and copy it to `builds/` (add `-- --debug` for a dev-client APK) |
| `npm run icons` | Regenerate the app icons in `assets/` from `scripts/generate-icons.mjs` |
| `npm run build:dev:android` / `npm run build:dev:ios` | Build a dev client with EAS |

## Run the app

HoleWatch uses native modules (such as `expo-secure-store`), so it runs in a **development build**, not Expo Go.

1. Install dependencies:
   ```bash
   npm install
   ```

2. Build and install the dev client. You only need to do this again after adding or upgrading a native package.

   - **Cloud build (EAS):**
     ```bash
     npm run build:dev:android
     ```
     Install the APK from the link EAS gives you. For iOS, use `npm run build:dev:ios`.

   - **Local Android APK:**
     ```bash
     npx expo prebuild --platform android
     cd android
     ./gradlew assembleDebug
     ```
     The APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`; copy it to your phone and install it. In PowerShell, run `.\gradlew.bat assembleDebug` instead.

   - **Straight to an emulator or USB device:**
     ```bash
     npm run android
     ```

3. Start the dev server and open the app on your phone:
   ```bash
   npm start
   ```

4. In the app, open the **Connect** tab and add your server. Use **Test Connection** to check it before saving.

> **Windows builds:** the `plugins/withLatestCmake.js` config plugin points Gradle at the newest CMake in your Android SDK, because the default CMake can't handle the long build paths React Native creates on Windows. Install a recent CMake through the Android SDK Manager and enable Windows long paths (`LongPathsEnabled = 1`).

## Try it without a server

In the app, with no server saved, tap **Try with demo data** on the **Connect** tab. It adds a demo Pi-hole and a demo AdGuard Home that live inside the app and send nothing over the network. Their changes last until the app is closed.

To develop against real HTTP requests, `npm run demo` starts a fake Pi-hole v6 and AdGuard Home with made-up data (invented device names, generic domains, a live query log). It's handy for trying the app, developing a feature, or taking screenshots without exposing your own network.

```bash
npm run demo                 # listens on port 8080
npm run demo -- --port 9000  # or another port
```

The script prints the addresses to use. In the app's **Connect** tab, add:

| Server type | Address | Username | Password |
|---|---|---|---|
| Pi-hole | `http://<your computer's address>:8080` | | `demo` |
| AdGuard Home | `http://<your computer's address>:8080` | `admin` | `demo` |

Your phone and computer must be on the same network. Both fake servers share one port (Pi-hole answers under `/api`, AdGuard Home under `/control`). Changes you make, such as pausing blocking or adding rules, last until you stop the script. The demo is for local use only; don't expose it to the internet.

To try Troubleshoot, `curl -X POST http://localhost:8080/demo/broken-site` makes the demo device `phone-1` open a made-up shop that a blocklist breaks. In the app's own demo mode, `phone-1` stands in for this phone and the test screen has a button for it.

Both are the same fake servers, in `src/demo/fakeServers.mjs`, which is also a compact reference for the two APIs the app uses.

## Build an installable APK

To run HoleWatch on your phone without the dev server, build a release APK:

```bash
npm run build:apk
```

This regenerates the native Android project (so `app.json` and icon changes are always applied), runs Gradle, and copies the result to `builds/holewatch-<version>-<commit>-release.apk`. Copy that file to your phone and install it.

Local release builds are signed with Expo's debug key: fine for your own devices, not for publishing. To publish, set up your own key and run `npm run build:release`; see [Publishing](PUBLISHING.md).

## Tests and checks

```bash
npm run typecheck
npm test
```

Pull requests are also checked by GitHub Actions (`.github/workflows/ci.yml`), which runs the type-check, the tests, the API check against the demo server and an Android bundle build.

The tests cover the pure logic: rule validation and matching, AdGuard Home's rule-line parsing, and the cleaner that anonymises API captures. To test against a real server, run the app and use the Connect tab.

## End-to-end tests

`npm run test:e2e` runs the app's request code against real AdGuard Home and Pi-hole containers, using [Testcontainers](https://node.testcontainers.org/). It needs Docker. It's meant for CI (`.github/workflows/e2e.yml`); Podman isn't supported.

Each server gets its own private network with two "devices" and a stand-in upstream resolver (`e2e/harness.ts`). Two kinds of test:

- `app.test.ts`: the app's own request code against each server.
- `behaviour-*.test.ts`: how the servers themselves behave where HoleWatch relies on it, as found in [Phase 0](API-VERIFICATION.md). A release that changes something fails here.

Image versions are pinned in `e2e/harness.ts`: to try a new release, change the tag.

## Checking server APIs

`npm run verify:api` calls the endpoints the app uses and confirms the fields it relies on are there. With no settings it checks the demo server.

To check your own servers, set the variables for one or both, then run it. In PowerShell:

```powershell
$env:PIHOLE_URL = "http://192.168.1.10"
$env:PIHOLE_PASSWORD = Read-Host "Pi-hole password" -MaskInput
$env:ADGUARD_URL = "http://192.168.1.11:3000"
$env:ADGUARD_USERNAME = "admin"
$env:ADGUARD_PASSWORD = Read-Host "AdGuard Home password" -MaskInput
npm run verify:api -- --out docs/api-captures
```

It only reads from your servers (apart from signing in to Pi-hole, and out again). With `--out`, it saves the responses after replacing addresses, device names, domains and other text, and removing credentials. Read the saved files before you commit them.

## Using your own Expo project

`app.json` contains this project's EAS project id, which identifies the build project on expo.dev and isn't a secret. If you fork the repository and want cloud builds under your own account, run `eas init` to link your own project, and change the `slug` and the `com.holewatch.app` package identifiers if you plan to publish your own build.
