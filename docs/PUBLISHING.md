# Publishing

How HoleWatch gets to Google Play and GitHub releases. Store rules change, so check the linked pages before relying on them. Rules below were read in December 2026.

## Signing key

A published app can only be updated by a build signed with the same key. Lose the key and GitHub users have to uninstall and start again.

1. Create a key, outside the repository. `keytool` comes with Android Studio, in its `jbr\bin` folder. It asks for the password; don't put it on the command line.

   ```
   keytool -genkeypair -v -storetype PKCS12 -keystore holewatch-release.p12 -alias holewatch -keyalg RSA -keysize 4096 -validity 10000
   ```

2. Back up the file and its password somewhere that isn't this computer.
3. Add to `~/.gradle/gradle.properties` (on Windows, `C:\Users\<you>\.gradle\gradle.properties`), with forward slashes in the path:

   ```
   HOLEWATCH_KEYSTORE=C:/path/to/holewatch-release.p12
   HOLEWATCH_KEYSTORE_PASSWORD=...
   HOLEWATCH_KEY_ALIAS=holewatch
   HOLEWATCH_KEY_PASSWORD=...
   ```

   For a PKCS12 key, both passwords are the same.

## Play and GitHub must use the same key

Otherwise someone can't move between the Play version and the GitHub APK without uninstalling. [Play App Signing](https://support.google.com/googleplay/android-developer/answer/9842756) makes a key of Google's own for a new app unless you change it: in Play Console, choose to provide your own key **before the first release to open testing or production**. It is simplest to do it before anyone installs from the closed test.

## Build

```bash
npm run build:release
```

From committed code, this writes a signed APK (for GitHub), an app bundle (`.aab`, for Play) and their SHA-256 checksums to `builds/`. It stops if no key is set up.

Before each upload to Play, raise `android.versionCode` in `app.json`; Play refuses a number it has seen. Raise `version` too for a new release.

## GitHub release

1. Tag the commit that was built, for example `v1.0.0`.
2. Create a release from the tag. Attach the `.apk` and the `SHA256SUMS` file. Mark early releases as pre-releases.
3. Install the APK on a real phone and test it against a real Pi-hole and AdGuard Home.

## Google Play

The account is a personal one. New personal accounts must run a [closed test with at least 12 testers opted in for 14 days in a row](https://support.google.com/googleplay/android-developer/answer/14151465) before they can apply for production. Recruit 15 to 20, so a few dropping out doesn't restart the count.

Google shows the developer's legal name, country and email on the store page. Use a separate developer email. A listing that links to the GitHub repository connects that name to the account there.

- [ ] Developer account created and identity verified
- [ ] [Android developer verification](https://developer.android.com/developer-verification): in Play Console, check that `com.holewatch.app` is registered with the signing key, including for installs from outside Play
- [ ] Privacy policy ([PRIVACY.md](PRIVACY.md)) filled in and published at a public URL
- [ ] App content declarations and the Data safety form (no data is collected)
- [ ] Store listing: names, descriptions, icon, screenshots from the demo server, category, content rating, support contact
- [ ] The description says the app is third-party, and avoids "official" and both products' logos
- [ ] Sign in details for reviewers, who have no server: "No account or password is needed. On the Connect tab, tap Try with demo data."
- [ ] Closed test track with the `.aab`, and testers added
- [ ] If asked about plain HTTP: servers on a home network can't have a public certificate

## The app ID is permanent

`com.holewatch.app` can't be changed after publishing without publishing a new app.

## Pi-hole's name

Pi-hole's fair-use rules require that use of its name has no commercial purpose. Keep the app free, with no ads or paid upgrades. See its [developer page](https://pi-hole.net/developing-apps-for-pi-hole/).
