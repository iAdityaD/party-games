# Party Games apps (Android and iOS)

The apps are the website packed into a native shell with [Capacitor](https://capacitorjs.com), plus one thing the website can't do: **offline parties**, where phones in the same room play together over Bluetooth and Wi-Fi with no internet.

- `build-web.mjs` copies the site into `www/`, which Capacitor puts inside the apps.
- `android/` and `ios/` are the native projects.
- `plugins/pg-nearby/` is the offline radio link: Google Nearby Connections on Android and on iOS (the iOS library talks to the Android one, so iPhones and Android phones can play together).
- `assets/` holds the icon and splash images. `assets-src/icon.html` draws the icon.

## How offline parties work

One phone starts the party and holds it (the hub). The others find it nearby and connect to it. The game code doesn't change: `shared/fire.js` talks to `shared/nearby-db.js` instead of Firebase. That file offers the same database calls, keeps the party on the hub phone, and checks every other phone's reads and writes the way `database.rules.json` does online. `shared/nearby.js` is the radio link. Native code keeps the links and an event queue alive while pages change, so moving between the party room and a game never drops a message.

The party room, the admin letting people in, every game, scores, kicking and Make host all work the same as online. The one difference: the party ends if the hub phone leaves.

## Build on your computer

You need Node 24, plus Android Studio for Android and Xcode 26 on a Mac for iOS.

```sh
cd app
npm ci
npm run sync          # copy the site in and update both native projects
npx cap open android  # or: npx cap open ios
```

To change the icon or splash, edit `assets/` (or `assets-src/icon.html`) and run `npx @capacitor/assets generate --iconBackgroundColor '#ffd84d' --splashBackgroundColor '#ffd84d'`.

## Builds on GitHub

The **Build the apps** workflow (`.github/workflows/app.yml`) builds both apps on every pull request. On every push to `main` it publishes a GitHub Release with:

- `PartyGames.apk`: the Android app. The home page's Android button downloads it.
- `PartyGames.aab`: the bundle for the Play Store.
- `PartyGames.ipa` (signed) or `PartyGames-unsigned.ipa`: the iOS app.

Version numbers go up by themselves (`1.0.<run number>`).

## Publishing to the stores

### Android signing key (do this first, from a phone is fine)

Every APK must be signed with the same key, or phones can't install updates over the old version. The **Make Android signing key** workflow makes one and saves it in the repository's secrets:

1. Make a token: github.com → your photo → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate new token. Name it anything, expiry 7 days, Repository access: **Only select repositories** → `party-games`. Permissions → Repository permissions → **Secrets: Read and write**. Generate, and copy the token.
2. Save it: the repository → Settings → Secrets and variables → Actions → **New repository secret**. Name `SECRETS_TOKEN`, paste the token, Add secret.
3. Run it: the repository → Actions → **Make Android signing key** → Run workflow → Run workflow. It takes about a minute.
4. Delete the `SECRETS_TOKEN` secret (and the token) afterwards.

The key itself never leaves GitHub's secrets, so nobody can download it, including you. That is fine for the Play Store: new apps use Play App Signing, and if the key is ever lost, Google can reset it.

### Google Play

1. (Only if you didn't use the workflow above.) Make an upload key once, and keep the file and passwords somewhere safe (you need the same key for every update):
   ```sh
   keytool -genkeypair -v -keystore upload.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000
   base64 -w0 upload.jks   # on a Mac: base64 -i upload.jks
   ```
2. In GitHub: Settings → Secrets and variables → Actions, add `ANDROID_KEYSTORE_BASE64` (the base64 text), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` (`upload`) and `ANDROID_KEY_PASSWORD`. From then on every APK is signed with your key, so people can update without reinstalling.
3. Create the app in the [Play Console](https://play.google.com/console) (a one-time $25 developer account). Package name: `io.github.iadityad.partygames`. Upload the first `PartyGames.aab` by hand.
4. Store listing: privacy policy URL `https://iadityad.github.io/party-games/privacy.html`. Data safety: no data shared; "App activity / other user content" and "Device or other IDs" collected for app functionality, not linked to identity, deleted when the party ends. Content rating: everyone. Ads: none.
5. Optional, for automatic uploads: create a Google Cloud service account with access to the app in Play Console, and add its JSON key as the `PLAY_SERVICE_ACCOUNT_JSON` secret. Each push to `main` then goes to the internal testing track.

### App Store

1. Join the [Apple Developer Program](https://developer.apple.com/programs/) ($99 a year).
2. In the developer portal, register the bundle id `io.github.iadityad.partygames`, make an **Apple Distribution** certificate (export it from Keychain as a `.p12`) and an **App Store** provisioning profile for that id.
3. Add these GitHub secrets: `IOS_DIST_CERT_P12_BASE64`, `IOS_DIST_CERT_PASSWORD`, `IOS_PROVISIONING_PROFILE_BASE64`, `IOS_TEAM_ID`.
4. In [App Store Connect](https://appstoreconnect.apple.com) create the app, then make an API key (Users and Access → Integrations) and add `APP_STORE_CONNECT_KEY_ID`, `APP_STORE_CONNECT_ISSUER_ID` and `APP_STORE_CONNECT_KEY_P8` (the key file's text). Each push to `main` then uploads to TestFlight, and you submit for review from App Store Connect.
5. App privacy answers match `ios/App/App/PrivacyInfo.xcprivacy`: user id and other user content, for app functionality, not linked, no tracking. Privacy policy URL as above.

When the apps are live, put their store links in `LINKS` near the bottom of `/index.html`, and the home page's buttons point to the stores.
