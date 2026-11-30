# PicQly

PicQly is an Expo SDK 54 and React Native app for searching the device photo library by date, time, country, city, and media type. It indexes photo metadata on the device in SQLite, uses bundled geographic data to resolve locations, and supports viewing matching photos on a map.

## Local development

1. Install the locked dependencies with `npm ci`. The postinstall script applies the patches in `patches/`.
2. Copy `.env.example` to `.env` and supply the values for the services you use. `EXPO_PUBLIC_AMPLITUDE_API_KEY` configures analytics, and `EXPO_PUBLIC_CARTO_API_KEY` is required for CARTO map tiles. Expo embeds `EXPO_PUBLIC_*` values into the client bundle, so use only client-safe values.
3. Install a native development build and start Metro.

   ```bash
   npm run android
   # Or, on macOS with Xcode:
   npm run ios
   ```

   For an already installed development build, use `npm start -- --dev-client`. The native photo-sync module and Google Mobile Ads require a native development build. The iOS project is checked in under `ios/`. Expo generates the Android project from `app.json` and `plugins/`, with the app-owned native photo-sync code under `modules/photo-sync/`. Rebuild the development client after native dependencies or config plugins change. Use `npm run web` for a browser preview and a device for photo permissions, native sync, and ads.

## Configuration

- Android package ID is `com.photoapp.fe`. The iOS bundle ID is `com.sunnyinnolab.phoview`.
- Country and city filter options come from indexed places or available photos. The bundled Natural Earth data and its provenance are recorded under `lib/geo/`. Map tiles use CARTO.
- The app resolves its language before displaying the main screen. A valid saved choice takes precedence. With no saved choice, the app uses the device language or English for unsupported locales. Chinese detection checks the script subtag (`Hans` or `Hant`) before the region. An invalid or unreadable saved choice opens a recovery screen. **Continue with device language** applies to the current session and preserves the stored value.
- The bundled catalog in [`constants/Translations.ts`](constants/Translations.ts) contains 150 keys across English, Korean, Japanese, French, Spanish, Simplified Chinese, and Traditional Chinese. The [PicQly Data translation sheet](https://docs.google.com/spreadsheets/d/18jwCJssy7EI0TFb8hn6jKU2ywxJqrQTXZ19z1BSzMeo/edit#gid=0) mirrors those keys in the `Translations` tab. Update the catalog and sheet together. The app reads the bundled catalog at runtime.
- The date sheet has stacked start and end month, day, and year wheels. The time sheet has side-by-side start and end hour and minute wheels in 24-hour format. Presets update the draft, **Search** applies it, and closing the sheet discards it. Both sheets show the device time zone when available. The past-month preset covers the last 30 days, and times must form a range within one day. The separate location selector uses indexed countries and cities. Home filter reset buttons and search status messages use the active app language.

## Advertising and Android QA

Location, map, and extended photo search share a two-hour grant issued when the ads SDK confirms that the user earned the reward. UMP checks consent at startup. When Google requires a privacy-options entry, it is shown in Settings.

- The `development` and `preview` profiles use Google test ad units.
- The `android-qa-apk` profile is for signed Android APKs with official test units and a separate, 60-second earned grant. It keeps the standard popup copy and uses normal UMP behavior. Building it requires access to the configured EAS project and its existing Android signing credentials. Check actual ad playback and reward expiry on the device.
- The `production` and `store` profiles require live ads. Replace the sample AdMob app IDs in `app.json` and match the iOS ID in `ios/PicQly/Info.plist`. For Android, set `EXPO_PUBLIC_ADMOB_ANDROID_BANNER_ID` and `EXPO_PUBLIC_ADMOB_ANDROID_REWARDED_ID`. For iOS, set `EXPO_PUBLIC_ADMOB_IOS_BANNER_ID` and `EXPO_PUBLIC_ADMOB_IOS_REWARDED_ID`. The build preflight rejects missing or sample live values.

The rewarded controller checks consent, foreground state, and connectivity before requesting an ad. **Watch Ad** closes the popup and dispatches a single show request on the next frame after the overlay is removed. The controller prepares the next ad on `OPENED` when eligible and promotes that slot on `CLOSED` with its request state and retry deadline intact. The popup displays localized preparation and load failure messages. After the third failed load, manual retry starts a new load cycle. Watching the reloaded ad requires a new **Watch Ad** tap.

The Android bridge patch for `react-native-google-mobile-ads` 16.3.3 forwards confirmed show failures. The patch and the `expo-network` dependency require a new native build on the applicable platforms.

After the UMP privacy form closes, an eligible replacement load can resume once any invalidated SDK load has reported its result. Previously exhausted load cycles still require manual recovery. Android's Expo config plugin reapplies navigation-bar hiding on activity resume and window focus, including discoverable app dialog windows on Android 10 and later. The SDK's immersive option handles the separate rewarded ad activity. These window changes require a new Android build. Dialog visibility on older Android versions and transitions in both navigation modes still need device verification.

The Settings banner relies on SDK-managed refresh. The installed wrapper exposes no pause or request-ownership signal for safely adding app-managed retries alongside automatic refresh. Confirm the effective AdMob refresh setting and check navigation, background return and rotation on the device.

The wrapper does not expose a native disposal API for individual rewarded instances or a terminal signal for a dismissal without an earned callback. The original reward callback stays eligible on that path. Native instance cleanup, long-session resource use, late reward delivery and Android navigation-bar visibility throughout ad playback and return require device verification.

## Checks

- `npm run lint` runs Expo ESLint.
- `npm test` covers advertising profiles, reward duration and storage, live-ad preflight rejection, and mocked rewarded lifecycle events. The lifecycle cases cover privacy recovery, stale and duplicate callbacks, exhausted loads, and closing before an earned event.
- Before handoff, verify native ad playback and UMP, language startup and manual recovery, and the date, time, and location sheets on devices. Check transitions through the popup and back to the app.

## Project layout

- `app/` contains Expo Router screens and layouts.
- `components/` contains shared UI and app providers.
- `lib/db/`, `lib/services/`, and `lib/geo/` contain the photo index, sync, and offline location lookup.
- `modules/photo-sync/` contains the Android and iOS native photo-sync implementation.
