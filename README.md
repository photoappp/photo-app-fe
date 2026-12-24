# PicQly

PicQly is an Expo SDK 54 and React Native app for searching the device photo library by date, time, country, city, and media type. It indexes photo metadata on the device in SQLite, uses bundled geographic data to resolve locations, and supports viewing matching photos on a map.

## Local development

Android Studio Device Streaming generates a local device-list cache. Keep it out of version control.

1. Install the locked dependencies with `npm ci`. Postinstall runs `patch-package --error-on-fail` and then `plugins/androidGradleCompat.cjs`. If an Android module needs a rewrite but its version differs from the reviewed version, inspect its Gradle script before updating the version list.
2. Copy `.env.example` to `.env` and set `EXPO_PUBLIC_CARTO_API_KEY` for CARTO map tiles. Expo embeds `EXPO_PUBLIC_*` values into the client bundle, so use only client-safe values.
3. Install a native development build and start Metro.

   ```bash
   npm run android
   # Or, on macOS with Xcode:
   npm run ios
   ```

   For an already installed development build, use `npm start -- --dev-client`. Photo sync, PicQly Pro purchases and Google Mobile Ads require a native build. Rebuild the development client after adding or updating native modules or config plugins. Preserve the checked-in iOS project under `ios/`. Expo generates the Android project from the app configuration and `plugins/`.

   `npm run web` starts Expo's browser server. The full app cannot currently bundle for web because the photo viewer requires a platform-specific `ImageItem` and Google Mobile Ads imports native components. Use a native development build for the full app. Verify photo permissions, native sync, and ads on a device.

### Local checks

Run these from the repository root after installing the locked dependencies.

```bash
npm run lint
npm run format:check
npx tsc --noEmit --noUnusedLocals --noUnusedParameters
npm test
```

After changing dependencies, also run `npx expo install --check`, `npx expo-doctor` and `python scripts/verify-ios-config.py`. On macOS, use `python3` if needed. Compare the versions in `constants/settings.ts` with the resolved versions in `package-lock.json` and check that each patch filename matches its installed package.

The cleanup review at `369e498` found no unused files, resources or APIs that could be safely removed. TypeScript with unused-symbol checks, Expo lint, Prettier and all 89 Node tests passed. These checks did not include a new Android build or device testing.

`npm run format:check` checks without writing. `npm run format` applies the pinned Prettier 3.6.2 rules in `.prettierrc.json`. Both use the same file patterns in `package.json`. They cover JS, CJS, TS and TSX source files in the root and selected source directories, plus `app.json`, `eas.json`, `firebase.json`, `package.json` and `tsconfig.json`. Native projects, geographic JSON data, lockfiles, generated `expo-env.d.ts` and build outputs are outside this scope.

## Configuration

- Settings → Sunny Games & Apps uses the 16 English names and OneLinks in [slide order](https://docs.google.com/presentation/d/1U2X6FZf-85n6luVOKaCyY6iDb2QHXO02X9silHPmQ0w/edit#slide=id.g3841d5727fa_0_0), from Triple Sum to decibella. Update `APPS_LIST` in `constants/settings.ts` and use the [Drive icon originals](https://drive.google.com/drive/folders/1u48gs0Wku4t1NsBNv1kgzKWEvODJJiHO) for 256 × 256 copies in `assets/images/`. Triple Sum uses the Triple Sum 2 icon. The 16 bundled images total 482,854 bytes, down from 4,898,261 bytes for the previous 15. These are asset sizes, not store download sizes.
- Import date calculations from individual `date-fns` entry points. The Android source map listed 15 date-fns modules in build 40, down from 304 in build 38.
- Android prebuild adds a release-only discard rule for Expo dev-menu's four Inter fonts. All four were still present in the build 40 AAB. Revisit the rule before using Inter in the app.

- The Expo dev launcher patch limits Android QR scanner dependencies and the `barcode_ui` manifest entry to `debug` and `debugOptimized`. The build 40 AAB omitted all four scanner libraries present in build 38 (8.42 MiB compressed across ABIs). Verify QR scanning separately in the development client.
- Import icons directly from `@expo/vector-icons/Ionicons`. The local Gradle script clears stale Space Mono and non-Ionicons Expo font copies before Metro runs the release bundle task. Build 40 from `b93cb45` included 19 stale fonts totaling 3,780,368 uncompressed bytes despite only Ionicons appearing in the Metro source map.
- The build 40 rebuild from `a625d5e` retained Ionicons and four Inter fonts in both archives. Compared with `b93cb45`, the APK was 1,875,496 bytes smaller and the AAB was 1,881,827 bytes smaller. These are archive sizes. Play download savings and on-device grid, viewer and reward icon rendering remain unverified.

- Android package ID is `com.photoapp.fe`. The iOS bundle ID is `com.sunnyinnolab.phoview`.
- Android indexes images and requests photo-library access. The map uses coordinates embedded in accessible photos through `ACCESS_MEDIA_LOCATION`. The Android configuration blocks `READ_MEDIA_VIDEO`; the app does not use the device's current location.
- Firebase Analytics replaces Amplitude on Android and iOS. Both app streams use the `picqly` Firebase project and GA4 property `567616855`. Expo references `firebase/google-services.json` for Android, and the checked-in Xcode target bundles `ios/PicQly/GoogleService-Info.plist`.
- Android and iOS default Analytics storage to granted across regions through `firebase.json` when no consent choice is stored. Stored choices, including denial and withdrawal, continue to apply. UMP updates consent from applicable European regulations messages, and ad requests depend on UMP eligibility.
- On December 10, 2026, the AdMob console showed both **Enable consent mode for advertising purposes** and **Enable consent mode for analytics purposes** checked under **Privacy & messaging → European regulations → Settings**. These settings apply across the account's European regulations messages. Android QA 1.0.4 (39) on the Galaxy Jump2 logged the manifest default of denied. In that run, UMP reported `IABTCF_gdprApplies=0` and offered no Privacy Options entry. The iOS consent flow still needs device verification. [AdMob configuration guide](https://support.google.com/admob/answer/16053245)
- At native startup, the app requests `app_launched` once per process without waiting for UMP or looking up the Firebase app instance ID. Firebase applies the current consent state to storage and transmission. The app also records home, filter, photo viewer, slideshow, and map interactions. It omits photo files, photo URIs, and photo location metadata from Analytics events. The web preview sends no Analytics events.
- Country, city and no-location options reflect the selected dates and hours, including overnight time ranges. Indexed queries include the start date and stop before midnight following the end date. The app refreshes the options when the range changes, ignores superseded results and can also derive options from available photos. Offline city lookup builds and reuses a grid for each country as it is queried. When filtering photo library pages, PicQly enriches locations only if Photos is selected and a country or city filter is active. The location selector keeps its preparation and search progress indicators. It has no pending online lookup counter. The bundled Natural Earth data and its provenance are recorded under `lib/geo/`. Map tiles use CARTO.
- The photo map shades countries that contain a geotagged photo in the current map results. The WebView loads Leaflet 1.9.4 and Leaflet.markercluster 1.5.3 from unpkg. Nearby photos group within a 72-pixel radius below zoom 15 and a 20-pixel radius at higher zooms, including zoom 15. Photos at the same coordinates can remain grouped even at maximum zoom. The shading uses bundled, simplified Natural Earth boundaries and stays below the photo markers. To regenerate `lib/geo/countries/map-outlines.json`, use Shapely 2.1.2 and run `python scripts/prepare-country-map-outlines.py <geojson>` with the source pinned in `lib/geo/countries/manifest.json`.
- The app resolves its language before displaying the main screen. A valid saved choice takes precedence. With no saved choice, the app uses the device language or English for unsupported locales. Chinese detection checks the script subtag (`Hans` or `Hant`) before the region. An invalid or unreadable saved choice opens a recovery screen. **Continue with device language** applies to the current session and preserves the stored value.
- The native splash stays visible for 1.5 seconds after language resolution. Startup uses the system text font.
- The bundled catalog in [`constants/Translations.ts`](constants/Translations.ts) is the runtime source for English, Korean, Japanese, French, Spanish, Simplified Chinese, and Traditional Chinese. Keep the `Translations` tab in the [PicQly Data translation sheet](https://docs.google.com/spreadsheets/d/18jwCJssy7EI0TFb8hn6jKU2ywxJqrQTXZ19z1BSzMeo/edit#gid=0) in sync with the catalog.

## Home and filters

- On Android and iOS, Home restores the last confirmed filters from local AsyncStorage before the first photo query. Toggling a media category saves immediately. **View** saves dates, hours and locations. Dismissing a picker discards its draft. The snapshot uses local calendar dates (including the final morning of overnight ranges), minutes, media categories, countries and cities. It distinguishes **All Locations**, **No Locations** and **Others**. Saved dates stay fixed across launches, including after a new photo permission grant. Restoring filters does not increment search counters or grant access to the map or location picker.

### Module boundaries

- `homeFilterStorage` serializes writes to `picqly.homeFilters.v1` so rapid changes keep their order. It validates saved filters before restoring them and uses country codes when available to rebuild labels in the current language.
- `locationSelection` tracks each checkbox column. The picker and its regression tests use `changePlaceDraft` for individual and bulk changes. This removes the duplicate city calculation and the obsolete `togglePlace` and `unrestricted` exports. When **Others** and specific cities are selected together, both the preview count and the results include photos without location data alongside matches from those cities.
- Home owns the photo list, permissions, request cancellation and filter changes. `usePhotoPageReaders` reads the initial and additional pages using the current filter and database or media-library cursor. Home checks the request ID before updating the cursor and count. `usePhotoRefresh` coordinates pull-to-refresh and queued reloads.
- `useLocationSearchWorkflow` manages preparation, progress, cancellation, completion and foreground resumption. Unmounting cancels the completion timer and invalidates the active search. `useBackgroundPhotoSync` schedules metadata indexing, GPS reads and place updates. It listens for library and time-zone changes once per mounted Home screen.
- Mount the home hooks once per screen. The grid cell in `components/home/PhotoGridCell.tsx` owns thumbnail readiness and selection subscriptions. It shares row metrics and the scroll threshold with the list.
- `usePhotoCoverage` tracks reusable date ranges, full-range database reads and page keys. `useFilterKeys` keeps date, time and media-kind signatures consistent. `DateTimeFilter` owns draft values and transitions while `FilterSheet` renders the shared controls.
- `lib/services/photoLocations.ts` resolves coordinates and place names. The background sync hook schedules work while Home supplies the active filters and publishes updates. The grid viewer and map share the PhotoKit ID parser in `lib/photoAssetId.ts`.
- `useViewerDetails` handles the current photo, metadata and sharing. `useViewerPlayback` prepares image sources and starts playback through the existing `useHomeSlideshow` timer owner.
- `ShowOnMap` owns the modal, cluster selection and detail viewer. `useMapMarkers` owns the WebView reference, coordinate updates, thumbnail requests and country outlines. The Leaflet script remains in `lib/geo/mapWebView.ts`.

### Behavior and device checks

- Opening a map cluster resolves the current photo first, then prepares neighboring iOS Photos URIs. Swipes share lookups within the same cluster. Closing the viewer releases its photo list and ignores late results. The map sends thumbnail changes by URI without rebuilding the coordinate list or changing zoom. Up to 128 successful marker thumbnails are retained for reuse across map sessions.
- The home viewer indexes photos by URI while open. The grid reuses the page key until the filter, paging source or cursor changes. During scrolling, background coordinate workers finish reads already in progress and leave unstarted photos for the next idle pass. Foreground searches keep priority.
- After access is granted, the map loads its WebView in parallel with the filtered SQLite query. Map results render without waiting for place names. Rows missing place information also trigger background indexing for the selected range. The first fit schedules visible thumbnails without the 250 ms pan delay. Pans and cluster animations still settle for 250 ms, with no additional 280 ms native wait. Actual display time depends on the device, photo storage and network.
- After the initial map load, the app sends only additions, removals and changes to photo coordinates, capture times or thumbnails. The WebView prioritizes groups in the padded viewport by distance from the center and requests up to 24 missing representative thumbnails per message. Native loading runs in batches of eight. Tapping a group opens its representative photo first. The WebView orders source URIs by newest capture time, breaking ties by representative URI preference and then descending URI.
- The home screen places the PicQly wordmark beside circular Play, Map, and Settings buttons. Play uses the accent gradient while the slideshow is active. The photo grid shows five photos per row, newest first. Swiping toward the bottom loads the next page of up to 30 photos into the same scrolling list. Pages from the photo index merge in display order and skip assets already in the list. Photo details use a localized label when location is unavailable.
- During indexing, date-range searches reuse a previous range as complete only when it was fully loaded and its time window covers the requested hours. A partial first page stays eligible for pagination. Initial and refreshed pages keep their existing sort order when filtered for display. Date-range merges and deletion refills skip a second sort and deduplication pass when the input is already sorted and unique.
- Home reuses photo loading, filtering, location and slideshow callbacks while their inputs are unchanged. The map reuses its WebView source and compares thumbnail fields without serializing the entire coordinate list.
- The footer scrolls with the photos. While another page loads, it shows a spinner and **Loading more photos...** above the confirmed total, when available. The total represents all matches for the active filters. While the total is unknown, **Counting photos…** is shown during a count query that takes at least 500 ms. Identical count requests share one query while the photo index is stable. Cached counts are invalidated when a photo metadata write is queued.
- On iOS, the grid reuses photo display URIs already in memory and checks the persisted cache for unresolved URIs. Photo-type prefetch runs on the idle, focused home screen and yields when the user starts scrolling or searching. After preparing adjacent filter results, the native grid warms up to one screen of local thumbnails (45 maximum, five at a time) with the same size and cache keys as visible cells. It skips speculative `ph://` downloads. Nonempty photo-type switches reuse the grid transition used after deletion.
- Background metadata sync and library-wide location enrichment wait before starting another batch when the user has scrolled the grid or touched the home header or filters in the last 800 ms. Home requests the next 30 photos when the remaining distance falls within twice the visible grid height. FlatList uses a three-row batch limit and a 16 ms batching interval for incremental rendering. Each thumbnail renders above its placeholder as soon as the native image is ready. Fast swipes can still outrun image decoding. When indexing finishes, a media-type refresh requests at least the visible list's loaded count and keeps the current scroll offset where the updated results allow it.
- Photo taps include the thumbnail margin in both browsing and selection modes. Share and delete in the photo viewer have separate 48 × 48 targets around the original 24-unit icons. Map zoom controls use 48 × 48 CSS pixels. Shop back, retry and restore controls visibly dim when pressed.
- Category buttons share the gap between them. Date and time presets accept taps up to 4 units beyond their horizontal edges, and filter actions extend up to 4 units vertically within their containers. The location selector has a 48 × 48 close button. Date and time close buttons, location search prompts, **Watch Ad**, Settings Back and the device-language recovery button give visible feedback when pressed.
- Wheel rows reuse unchanged labels and selection states. With indexed places available, loading another page of photos no longer rebuilds the country and city lists. Button latency and edge taps during loading still need device verification.
- On Android and iOS, the map and the place index share the same coordinate criteria. **All Locations** processes stored coordinates in the selected dates and hours in batches of 64, independently of the full library scan. It publishes the first batch immediately and groups subsequent list updates. The picker shows the existing preparation message until countries are available during this work, then a small spinner while more places are indexed. Draft selections survive additions. GPS reads prioritize the active range during background coordinate collection.
- SQLite schema 12 checks older coordinates missing a country or city, including previously unresolved country codes. Changed coordinates invalidate the old place. Unresolved boundaries and points more than 50 km from a catalog city may still lack a country or city. They are not continually retried. On upgrade, compare the map and picker for the same date range in a large library. Close the picker, change the range during indexing and reopen it to check for stale results.
- Opening **All Locations** reuses countries indexed for the current date range, hours and language while refreshing the database list. A matching list with at least one country skips the extra GPS pass over loaded photos on tap. Background indexing continues. Empty and no-location-only results still allow photo metadata preparation. Identical rows preserve the current selection. The selector reuses the sorted city list for all countries and checks selected cities with a set. Compare first open and repeat opens on the same device and library before reporting a timing improvement.
- The December 12 Android QA pass covered an early swipe and scrolling in both directions. A controlled comparison during initial loading, pagination and completed loading is still pending on both platforms. Use the same library and filters to check for blank rows, jumps and count changes. Frame times have not been measured.
- In Japanese, **スクリーンショット** uses the measured segment width and 1 dp of padding per side to fit on one line, up to the standard size of 14. Selected and unselected states use the same size.
- The photo viewer and slideshow place a 120 dp black gradient behind the footer, from transparent to 70% opacity. The gradient ignores touches and does not modify the photo.
- In **Settings → Open Source Info**, long package names end in an ellipsis, with a 12 dp gap before the right-aligned version number.
- Settings titles fit on one line. The Sunny logo shifts 8 dp left without moving the white **Terms** and **Privacy** links. Each link has a minimum 48 × 48 touch target in logical units. The Settings list accepts button taps while the slideshow keyboard is open.
- The Japanese location reward prompt keeps **使い放題** together on the second line of the title. Its description uses size 15 and the other languages use 16. The description fit two lines at a 360 dp web preview width and three at 350 dp. Native line breaks depend on the device font and available width.
- When the first system photo prompt grants full access, Home checks the newest photo through today directly in the device library. It uses the first matching range among the usual 31 days and 3, 6, 9 or 12 calendar months. The start date includes the entire local day and clamps to the end of shorter months. An empty library or only older photos leaves the range at 12 months. Limited access, subsequent launches and manual searches do not trigger this expansion.
- On Android and iOS, if photo access is denied or limited access exposes no photos, the home grid shows the localized permission notice and **Open Settings** below **No photos found**. Limited access is checked independently of search filters. An empty search result alone does not trigger the notice. In English, the notice spans two lines and emphasizes **photo access**. The visible settings button is 43.2 layout units high for a single-line label, with a minimum touch height of 48. The app checks access again on return to the foreground and reloads the grid when access is granted. Android and iOS handle the first system permission prompt. Android backup and device transfer rules in the photo-sync module exclude Expo’s permission request history (`expo.modules.permissions.asked.xml`) to keep previous requests from suppressing the first prompt on a new installation. This preference file covers all permissions managed by Expo. An in-place update preserves existing decisions and does not clear previously restored history.
- On Android and iOS, long-press a thumbnail to select it, then tap photos to toggle their selection. The header shows a white **Cancel** button and a light blue **Select 35** (when 35 photos are visible) or **Deselect All** button. Both are 48 units high on Android and 44 on iOS and darken when pressed. **Deselect All** keeps selection mode open. **Cancel** or Android Back exits without deleting. The red delete button shows the selected count and replaces the category controls. The other filters stay visible but inactive.
- In selection mode, each thumbnail's tap target extends 2 layout units into the surrounding margin. Individual taps notify only the affected thumbnail subscribers and update the checkmark, visible selection action and delete count without rerendering Home for each change. Scrolling still cancels a tap. Verify rapid taps on adjacent photos and repeated taps on the same photo on both platforms, including immediately after scrolling.
- The selection button shows the current number of selectable thumbnails in all seven languages. Tapping it replaces the current selection with the thumbnails visible in the grid at that moment, including partially visible photos. A row with only its margin in view is excluded. It works while the result count is pending. Scrolling alone keeps the selection unchanged. Pressing the selection button after scrolling drops off-screen selections. Before bulk deletion, PicQly checks the selected IDs against the loaded photos and, when using SQLite paging, the active search filters.
- Selection keeps the grid and its refresh control mounted. Only the selection button subscribes to changes in the visible row range. The selection circle is 18 units across (down from 20), with a 13.5-unit checkmark. The full thumbnail remains tappable. Checkmarks update independently of thumbnail loading. After deletion, the grid can reuse the remaining loaded photos and fetch just enough rows to refill the page when the filter, cursor, index version and counts are consistent. Otherwise it refreshes the results from storage.
- The grid and the detail viewers on Home and Map show the number of photos and warn that deletion affects the device photo library. All seven languages include this confirmation and separate messages for unverified targets and deletion failures. Android processes up to 500 photos per request and may ask for confirmation more than once. Canceling a later request leaves completed batches deleted and the remaining photos selected. Web preview cannot delete device photos.
- The shared text component keeps adjacent Korean syllables together across automatic line breaks, including in the Settings banner notice. Single-line labels, selectable text and text inputs retain their original strings.
- **Photos**, **Screenshots**, and **Others** each show a checkbox. Tap anywhere on a category to toggle it. At least one category stays selected. The three buttons share the available width equally when the translated Screenshots label, checkbox and 10 logical pixels of padding on each side fit in one third. On narrower rows the middle button can take more space while preserving room for the side buttons. Only the Screenshots label can shrink to fit. Each enabled date, time, or location row opens its selector. The rows show centered values, and each selector provides an option to clear its filter.
- Home Play starts at the first photo in the grid. Play in the photo viewer starts at the current photo. The slideshow prepares its first image before switching from the viewer and preloads the next image during playback. Closing the map slideshow returns to the map.
- Android Back and the map's close button use the same dismissal handler. Closing a photo opened from a marker returns to the map first.
- Date and time wheels reuse labels and share one tap target per native column. Native wheels mount the selected row and up to five neighbors on each side first, reserving the full scroll extent. Remaining rows mount on the next animation frame or when dragging begins. Touches and wheel movement renew the home idle delay for background photo work. Applying a new range shares the date/time count between the estimate and progress display and refreshes indexed places through the range effect.
- While a filter sheet closes, only the last filter tap is queued. iOS waits for dismissal and Android keeps the 350 ms transition guard. Leaving Home or backgrounding the app clears the queued tap.
- Galaxy Jump2 (SM-M336K, Android 16), 1.0.8 (44) on 2026-12-22. Compared release APK `82cad59d` with working-tree QA APK `3a7b5365` (SHA-256 prefixes). From touch-up to substantial grid coverage in two recorded openings each, date changed from 380/394 to 294/281 ms and time from 369/339 to 243/259 ms. On re-enabling Screenshots, the peak number of pale empty-looking cells among the first 30 changed from 29 to 0 in this sequence. Wheel taps, drags, presets and dismissal worked. The original release hash was restored. These are small-sample screen estimates for the full builds. Cold caches and iOS remain unverified.
- Home displays date ranges as `2026 / 11 / 24 – 2026 / 12 / 24`. The date sheet stacks the start and end date wheels. Presets update the draft, **View** applies it, and closing the sheet discards it. **View** swaps the dates if the start is after the end. **Past Month** covers the last 30 days. **All Dates** starts at the oldest available photo date.
- Home displays time ranges as `00 : 00 – 23 : 59`. The four time presets use the same spacing around the colon and a hyphen between times, for example `00 : 00 - 05 : 59`. The time sheet uses side-by-side 24-hour wheels and the same draft and **View** behavior. An end time earlier than the start time extends the end date by one day on the first overnight search. The list, total count, and map use the same overnight window for each selected start date. For example, **20:00–02:00** includes the evening of each selected day and the following morning through 02:00. Returning to a same-day range removes the extra day. **All Time** sets the draft to 00:00–23:59.
- Removing a country hides its cities and excludes them from the active filter. Checking the country again or using Country **Select All** restores its previous city choices. City **Select All** applies to the visible countries. For example, Canada remembers Toronto alone until both Toronto and Vancouver are selected. **View** saves hidden choices locally across restarts. Closing without applying discards those edits.
- **All Locations** opens **Select Locations** with two independently scrollable checkbox lists side by side, with Country on the left and City on the right. Both lists stay open under fixed headings. Each column has its own **Select All** / **Deselect All** button. An unrestricted filter starts with all entries checked. After **Select All**, unchecking individual entries keeps **Deselect All** available until the column is cleared. Clearing all countries or all visible cities keeps **View (0)** tappable. Applying either selection shows **No Locations** in red on Home. When only cities were cleared, the country checkboxes stay selected on reopening and after restarting the app. With **Photos** enabled, this returns no photos or map points. With only **Screenshots** or **Others** enabled, the app ignores the location filter and keeps it for when **Photos** is enabled again. Reopening preserves the empty checkboxes. **All Locations** means unrestricted access to places within the other filters. A country with no listed cities or **Others** alone does not require a city selection. City shows only cities in checked countries. Clearing all countries or selecting only **Others** leaves the City list empty and disables its bulk action. Selecting all countries and all cities includes newly indexed places and photos without city names. Closing the sheet or pressing Android Back discards edits.
- **View (32)** on the date, time and location sheets counts matching photos across the index using the draft and the other active filters. The preview and applied query use the same reversed-date and overnight adjustments. The count is independent of thumbnail pagination. While counting, the button shows an ellipsis. If the index is incomplete or the count is unavailable, the button omits the number. Only pressing **View** applies the draft and increments the corresponding filter counter.
- The date and time sheets share the same header spacing, 21-point wheel values, and 15-point preset labels. A selected paired preset uses a pale blue background with blue text and border. Unselected paired presets use a neutral background. While **All Dates** resolves the oldest photo date, **View** keeps its current appearance and waits before accepting a tap.

Deleting one photo can replace several rows in the five-column grid. When photos remain after a confirmed deletion, the active Android app updates a revision alongside the rows. If the grid is visible and the window has focus, `PhotoGridCommitView` defers drawing for one frame so cached thumbnails can appear together. It does not wait for storage or network access. iOS retains the 100 ms fade for outgoing views. The Android change requires a native rebuild.

- Date, time and location sheets stack two action rows with a 10-unit gap, 48-unit minimum height, 14-unit corner radius and 16-point labels. The pale blue All Dates and All Time buttons show a check when selected. The two location actions sit side by side above the full-width **View** button. **View** has a bold yellow label (`#FFEB3B`), a blue-to-purple gradient and a subtle shadow. Both buttons darken on press and turn gray when disabled.

## Settings and accessibility

- **Credits → Programmers** lists Yen Han, June Chun and R.S. The separate Producer credit remains R.S.

- **User Data** stores cumulative date, time and location search counts on the device. Each tap on **View** that applies a filter counts once for its own filter, even with unchanged criteria. Opening or dismissing a picker, selecting a preset and changing other filters do not increment that count. The counters store no search criteria or photos.
- **User Data → Total Photos** queries the photo library when the native screen gains focus. It counts photos the app can access, including only the permitted subset under limited access. A dash appears while the count is pending or unavailable. Home uses the count returned by each search and never writes that value to **Total Photos**.
- The seven-language picker expands within the Settings list. Each option is 48 layout units high. The slideshow interval accepts whole seconds from 1 to 60. Leaving an empty field restores the last valid value.
- The photo viewer has a larger share touch target and localized accessibility labels for close and delete. The reward popup also labels its close button.

## PicQly Pro

**Settings → Upgrade to Pro**, directly below **User Data**, opens the Shop in all seven app languages. A single purchase removes the Settings banner and grants permanent map and location search access. The row reads **PicQly Pro** when owned. Free users keep the existing rewarded access. The Shop does not show a banner.

The map and location search reward popups also offer **Upgrade to Pro** below **Watch Ad** in all seven languages. This button works while the ad loads or after a load failure. It closes the pending access request and opens the same Shop directly, without playing an ad, granting access or starting checkout. The popup stays mounted with its current status until the native Shop transition ends so the gallery stays covered. Back returns to the gallery. The existing ad retry action and reward duration are unchanged.

- Both stores use `picqly_pro_lifetime` at **US$4.99** in the United States. There is no subscription, consumption or cross-store account sync.
- On December 17, 2026, Google Play showed the backward-compatible `lifetime` Buy option as active in 174 countries and regions. The Galaxy Jump2 could not retrieve the price during the [build 40 internal test](#google-play-internal-testing-december-17-2026). On December 19, the [sideloaded build 41](#android-105-41-december-19-2026) displayed ₩7,500 and completed a Google Play test purchase. A fresh Play Store installation still needs verification.
- At initial setup, [App Store Connect](https://appstoreconnect.apple.com/apps/6747699314/distribution/iaps/6848736958) showed PicQly Pro as a non-consumable in **Prepare for Submission**. The US price and automatic pricing for 174 other storefronts were saved. All 175 territories available at setup were selected, with automatic inclusion of future territories off. The display name and description were verified in English (US), Korean, Japanese, Simplified Chinese, Traditional Chinese, French (France) and Spanish (Spain).
- The Paid Apps Agreement was active at setup. German was later added as the eighth IAP localization. Apple reviewed iOS 1.0.5 (44) with PicQly Pro in the same submission. On December 21, 2026, the app was rejected for its photo library permission text. PicQly Pro remained ready for review. The iPhone screenshots show CA$6.99, a successful test purchase and the Purchased state. iOS purchase restoration still needs separate verification.
- Play initially required an uploaded build with `com.android.vending.BILLING` before product creation. The local Android 1.0.4 (40) artifacts from `ebaf705` predate the UI and photo-count fixes. The internal release uses the later build from `3be6b42` with Play Billing 9.2.1, live AdMob units, UMP and a two-hour reward.
- Closing the Shop clears its quote and status message. The purchase button keeps its localized accessibility label when disabled. Android balances line breaks in the caption and benefits, and French keeps short phrases together.
- The Shop preserves the store's localized amount and distinguishes supported dollar currencies, including US$ and CA$. Checkout requires a valid price and confirmed ownership status. A confirmed price change requires a new tap. **Restore Purchases** checks the current store account even when the price is unavailable.
- Shop joins an in-flight startup check. For users without cached Pro, price and ownership queries can run concurrently over a shared Play Billing connection on Android or through StoreKit on iOS. The price can appear first. Checkout stays locked until both checks finish. Closing Shop invalidates outstanding price results.
- `lib/proStore.ts` serializes checkout and restore, coalesces foreground updates, and reconciles newer transaction events before allowing another purchase. A successful revocation check removes Pro without modifying the separate ad reward deadline. Failed queries retain the last confirmed entitlement and block new purchases. Local `[PicQlyPro]` logs record stages, outcomes and durations without receipts, tokens or account details.
- An interrupted checkout and a confirmed pending payment are distinct. Neither grants access. On restart, each platform checks store ownership. **Restore Purchases** can reconcile an unconfirmed submission after a successful store sync or query. A confirmed Apple deferral stays pending on an empty query, even after restore. [Apple does not report declined Ask to Buy requests](https://developer.apple.com/documentation/storekit/testing-ask-to-buy-in-the-sandbox-environment). PicQly cannot automatically clear a silent decline based on an empty result or elapsed time.
- `modules/pro` requires a new native build. Android uses Play Billing 9.2.1, verifies the signed purchase locally, saves it before acknowledgement and excludes the receipt preferences from backup and transfer. iOS uses StoreKit 2 verified transactions, current entitlements and unfinished transactions. There is no server-side receipt verifier.
- Before release, use Play license testing and Apple sandbox accounts to verify prices, cancellation, delayed approval, purchase, restore after reinstall, restart, refund, account changes and offline behavior. Check banner removal, both feature gates and transitions in both themes. Automated coordinator tests do not exercise store transactions.

## Advertising and Android QA

Date searches, including **All Dates** and ranges longer than 31 days, are available from first use. For free users, location search and the map share a two-hour grant issued when the ads SDK confirms that the user earned the reward. UMP checks consent at startup and shows Google's standard form when the SDK requires it. The form's **Manage options** button opens its detailed choices. The app shows an **Ad privacy choices** entry in Settings when required by UMP. Banner and rewarded ad requests depend on UMP eligibility.

Removing the date-range restriction also removed its delayed reward popup, the older-photo benefit and 31-day restriction messages in all seven translations, and the unused `isUnlocked` and `unlockedUntil` fields from the reward context API.

- The `development` and `preview` profiles use Google test ad units. The iOS `testflight` profile inherits production signing and explicitly disables test ads. Its public banner and rewarded IDs are set in `eas.json`. They match the PicQly iOS AdMob placements ending in `2425048041` (banner) and `7183711822` (rewarded). Both `app.json` and the native `ios/PicQly/Info.plist` use the PicQly app ID ending in `~4675770190`. UMP eligibility and the two-hour reward still apply.
- The EAS pre-install check rejects TestFlight builds with test mode enabled, missing or overridden placement IDs, or conflicting native and Expo app IDs. Check the remote iOS build number against the latest App Store Connect upload before building. For an existing upload, inspect the matching IPA's Info.plist and bundled ad units before deciding to rebuild. Verify playback only on a registered test device receiving test ads.
- The `android-qa-apk` profile builds a signed APK with official test ad units, normal UMP behavior, and a separate 60-second earned grant. It keeps the standard popup copy and declares Wi-Fi hardware optional for that APK. Run `eas build --platform android --profile android-qa-apk` with access to the configured EAS project and its existing signing credentials. Check actual ad playback and reward expiry on the device.
- The separate `production` and `store` profiles require live ad units from the build environment. For Android, set `EXPO_PUBLIC_ADMOB_ANDROID_BANNER_ID` and `EXPO_PUBLIC_ADMOB_ANDROID_REWARDED_ID`. For iOS, set `EXPO_PUBLIC_ADMOB_IOS_BANNER_ID` and `EXPO_PUBLIC_ADMOB_IOS_REWARDED_ID`. The build preflight rejects missing or sample live values.

The rewarded controller checks consent, foreground state, and connectivity before requesting an ad. **Watch Ad** closes the popup and dispatches a single show request on the next frame after the overlay is removed. On Android, the gallery stays dim behind the SDK window during the transition. The popup displays localized preparation and load failure messages. After the third failed load, manual retry starts a new load cycle. Watching the reloaded ad requires a new **Watch Ad** tap.

At startup, the Settings banner and rewarded requests wait for the initial Pro ownership check and saved reward lookup. A failed store query preserves the cached ownership state. Pro suppresses both placements. The banner stays hidden for the entire temporary grant.

For the two-hour reward, `OPENED` records demand for the next ad but defers loading because an ad expires after one hour. Closing without a reward resumes that demand. An earned grant defers preparation until five minutes before expiry, subject to consent, connectivity and foreground state. Returning to the foreground rechecks the deadline. The one-minute Android QA profile keeps its next-slot preload on `OPENED`. Neither profile automatically shows an ad at expiry.

Only an earned callback grants access. Closing removes the presentation listeners while retaining the original show's one-shot reward listener for late delivery. `[RewardedAd]` diagnostics correlate attempt and show IDs with load and presentation timings, deferred requests, discarded inventory and late rewards.

The Android patch for `react-native-google-mobile-ads` 16.3.3 forwards confirmed show failures and reads the Expo plugin's `androidAppId` from `app.json` into the library's native `android_app_id` setting. Keep the ID in the Expo plugin only. A missing, malformed or conflicting ID stops configuration. After upgrading the library, check the Gradle configuration log and packaged manifest separately. Native changes require a new build.

After the UMP privacy form closes, an eligible replacement load can resume once any invalidated SDK load has reported its result. Previously exhausted load cycles still require manual recovery. Android's Expo config plugin reapplies navigation-bar hiding on activity resume and window focus, including discoverable app dialog windows on Android 10 and later. The SDK's immersive option handles the separate rewarded ad activity. These window changes require a new Android build. Dialog visibility on older Android versions and transitions in both navigation modes still need device verification.

The wrapper does not expose a native disposal API for individual rewarded instances or a terminal signal for a dismissal without an earned callback. The original reward callback stays eligible on that path. Native instance cleanup, long-session resource use, late reward delivery and Android navigation-bar visibility throughout ad playback and return require device verification.

### Settings banner

On Android, the first successful load for each banner request starts a 180 ms native fade-in. The footer keeps its reserved height. The banner accepts touches and becomes accessible once the fade completes for the current request. Returning from the Shop can create a new request. SDK refreshes keep the existing banner visible without repeating the fade.

The Settings banner stays unmounted until the initial Pro check and saved reward lookup finish. It stays hidden throughout the entire grant, including the last five minutes when a rewarded video can load. Expiry is checked by timer and on foreground return. Pro owners remain banner-free after expiry. The reward does not change purchase status.

For free users outside the Shop without an active reward, the native Settings footer reserves 90 layout units plus the bottom safe area. The adaptive banner uses the measured inner width. A compatible loaded view stays mounted while temporarily hidden. A banner that no longer fits is removed before a narrower one is requested. The web preview has no banner.

New app requests require a visible, active Settings screen, a measured width, UMP eligibility and an initialized SDK. The banner and rewarded controller share one connectivity monitor. Requests wait during connectivity checks and confirmed outages. On return, only due work resumes. Failed SDK initialization has separate 6- and 12-second retry delays.

After a failed initial load, the app removes the failed view and waits 6 seconds before retrying, then 12 seconds after the second failure. The third failure starts a 10-second localized **Ad Unavailable** notice. One final three-attempt cycle is due 70 seconds after that third failure. Navigation and backgrounding preserve deadlines and budgets. Duplicate and stale callbacks are ignored. A successful load ends the failure cycle.

On December 12, 2026 both PicQly banner units showed **Google optimized** refresh in AdMob. The SDK owns refresh after success. Refresh failures leave the loaded view in place and do not trigger app retries. The wrapper exposes no explicit pause or native refresh ownership signal. Check native teardown, request overlap and impression behavior on both platforms using test ads. Compare `[SettingsBanner]` request IDs, dimensions, load results and impressions through offline recovery, navigation, background return and width changes. Check the footer for jumps and flicker. The signed build from `a625d5e` predates these changes.

### Windows local Android builds

Expo prebuild selects Android Gradle Plugin 8.12.1 for the release lint model and registers the Foojay toolchain resolver. Gradle stays on 8.14.3. After patch-package, `plugins/androidGradleCompat.cjs` updates the affected Groovy property assignments and uses the React Native Gradle plugin's version of `react-android` for the Firebase and AdMob modules. The preparation stamp includes these module scripts. Recheck these changes when upgrading Expo, React Native or Invertase.

AGP 8.12.1 reads Android repository XML through version 3. If Android Studio installed API 36 with XML 4, prepare a separate SDK once in the primary checkout with Android command-line tools 20.0. The following assumes `cmdline-tools/latest/source.properties` reports 20.0 and the Android SDK license has already been accepted. Use the installed 20.0 directory if it has a different name.

```powershell
$sdk = Join-Path $PWD 'dist/android-sdk-agp8'
New-Item -ItemType Directory -Path "$sdk/licenses" -Force
Copy-Item "$env:ANDROID_HOME/licenses/android-sdk-license" "$sdk/licenses/"
& "$env:ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager.bat" "--sdk_root=$sdk" 'platforms;android-36' 'build-tools;35.0.0' 'build-tools;36.0.0' 'platform-tools' 'ndk;27.1.12297006' 'cmake;3.22.1'
```

The Windows wrapper uses this directory for both QA and release, including the fixed release checkout. It checks package metadata before Gradle runs, keeps the host APK Analyzer and restores both SDK environment variables afterward. An incomplete local SDK stops the build. A compatible host SDK can be used when the local directory is absent. Do not point Android Studio at this isolated SDK. Metro excludes it from the file map. If Gradle resolves a different SDK, the local init script stops the build. Check `sdk.dir` in the build checkout's `android/local.properties`.

For a compatibility check, pass `:app:lintVitalRelease :app:minifyReleaseWithR8 --warning-mode fail` to Gradle with the wrapper's environment and init script. Check the log separately for SDK XML warnings. A change of SDK path can invalidate CMake intermediates for all four ABIs.

Metro separates cached transforms by the public Expo environment, including the ad profile and placement IDs. Gradle can rerun bundling while Metro still reuses transforms from an earlier build. The local QA wrapper clears inherited Android placement IDs for the build process and restores them afterward. Verification rejects live units in QA and requires both configured, distinct live units in each production artifact. The SDK's sample IDs may also exist in production code. Check the selected profile and reward key together with the unit IDs.

Before building, run `node scripts/verify-shop-currency.cjs` from the repository root. It checks the Shop display path and executes the price regression tests for 22 dollar currencies. The Windows wrapper, Expo-generated Gradle preBuild task, EAS post-install hook and iOS Xcode target invoke the project verifier. Keep it synchronized with the shared verifier. These checks do not place an order.

Use PowerShell 7, the locked npm dependencies, a JDK compatible with the project's Gradle version, Android SDK Platform and Build Tools 36, Android command-line tools under `cmdline-tools/latest`, and NDK 27.1.12297006. Set `ANDROID_HOME` to the SDK. The build uses the existing `com.photoapp.fe` upload key in `C:/AndroidSigning/com.photoapp.fe`. The wrapper checks the key, alias, and public certificate before generating Android files. Keep the key and signing properties outside the checkout.

```powershell
./scripts/build-android.ps1 -Mode QA
./scripts/build-android.ps1 -Mode APK
./scripts/build-android.ps1 -Mode AAB -BundletoolJar dist/tools/bundletool-all-1.18.3.jar
```

The local Android wrapper checks the effective Expo production environment for a client CARTO key before compiling. A missing key or the template value stops the build. On a device, verify the basemap shows roads or place names as well as photo markers. The local build uses the Android version name and code recorded under `expo.android` in `app.json`. EAS uses remote build numbers and version codes. For Android EAS builds, `app.config.js` sets the top-level version from `expo.android.version`. By default, local QA packages use the same test ads, normal UMP flow, and one-minute grant as the EAS QA profile. Local release modes require clean `main` matching `origin/main` and the app’s Android AdMob app ID in `app.json`. The production profile also requires the two live Android ad unit IDs in the PowerShell process environment. For AAB or combined builds, download [bundletool](https://github.com/google/bundletool/releases/tag/1.18.3) and pass its local JAR path. `-Mode Both` produces both release artifacts in one Gradle invocation.

The wrapper always applies dependency patches and checks the package, certificate, SDK, hardware declarations and native ABI alignment. Each run has its own `dist/picqly-android-local-*` directory for signed artifacts, evidence, the Hermes source map and applicable native symbols and R8 mappings. Neither APK nor AAB generation increments the source version. Google Play upload and store eligibility are separate.

#### Local Android build reuse and diagnostics

The Windows wrapper runs `python -B scripts/release_flow.py android-warnings` before preparation. Use `--log <path>` to review one specific Gradle log. Automatic discovery reads up to two recent logs if the newest one is incomplete. Confirm the build variant before acting on a finding. The Groovy scan also flags Expo's `applicationId` and `versionName` declarations, which Expo SDK 54 uses for version and package updates.

At preBuild the optimizer supplies Gradle, AGP and Java versions and the resolved SDK path. The build ledger records warning categories and counts. The `observed` timing counts only successful tasks that actually ran, so cached or skipped work cannot establish that a compiler or R8 warning was fixed.

On December 24, 2026, the Android 1.0.9 (45) release classpath resolved Play services Auth 21.5.0 to 21.5.1. A fresh `:app:minifyReleaseWithR8` execution completed with zero R8 warnings, down from five in the earlier `291605d` build. The subsequent combined build from `74a76d6` passed compilation and local APK and AAB verification. Those artifacts predate the SDK XML and Gradle changes below.

With the isolated SDK and AGP 8.12.1, `:app:lintVitalRelease` and `:app:minifyReleaseWithR8` passed with `--warning-mode fail`. A separate fresh Gradle process checked the combined release task graph with `--dry-run`. Neither log reported SDK XML or Gradle deprecation warnings. R8 reported zero warnings. Compiler and manifest warnings remained, and the reused Gradle daemon reached its Metaspace limit and retired after the successful run. These checks produced no new APK or AAB.

The Android release optimization plugin adds a Gradle dependency constraint for `com.google.android.gms:play-services-auth` at 21.5.1. Firebase App 26.4.2 requests 21.5.0, which produced five R8 constructor stack map warnings. The constraint allows newer versions and does not add Auth if the dependency disappears. After Firebase or Android toolchain updates, check `releaseRuntimeClasspath` with `:app:dependencyInsight --configuration releaseRuntimeClasspath --dependency com.google.android.gms:play-services-auth` and inspect the output of `:app:minifyReleaseWithR8`. Keep full R8 optimization and warning reporting enabled.

On the PicQly Windows workstation, launch the wrapper from `C:\dev\photo-app-fe`. QA stays there. APK, AAB and Both reuse the existing release clone `C:\dev\pql45` across versions. Other source paths build in place. The run directory and exports stay under the invoking project's `dist`. The preparation stamp, Gradle history, Ninja objects and native task logs stay in the build checkout. Do not copy path-dependent CMake intermediates between folders.

The separate checkout must be a clean PicQly main clone with installed locked dependencies and no local Expo overrides. The wrapper forwards public Expo inputs in process memory. If the release clone is behind, it fetches main and advances only by fast-forward to the approved source commit. It stops on divergence, a different remote tip or changed npm lock/config inputs. Prepare changed dependencies separately before continuing. The wrapper completes the older Kotlin-only AdMob patch when applicable and still runs the full patch check. Unchanged files keep their timestamps, allowing Gradle and Ninja to decide which tasks need work.

Before preparation, the wrapper warns about missing Gradle history or missing or relocated CMake intermediates for any of the four ABIs. These are reuse candidates. Actual task results appear in `gradle-tasks.json` and the `taskOutcomes` summary in `build-timing.json`. The latter also records the build path, missing ABIs, free disk space, memory and worker limits. Before preparation and compilation, it checks for active builds and waits up to 60 seconds per check for at least 4 GiB each of available physical and virtual memory. Insufficient or unreadable memory stops the run without killing processes or retrying a build.

Compare the five slowest executed tasks and executed/up-to-date counts in `android/.gradle/sunny-android/timings.jsonl` before a repeat build. The December 24 Both runs ranged from 64 to 407 executed tasks. A new daemon alone does not explain that difference.

Use `-Mode Both` for a single Gradle invocation when both formats are needed. The wrapper enables the build cache and daemon with a 2 GiB heap and 768 MiB Metaspace. The Windows wrapper uses at most two Gradle workers. It uses one when available physical or virtual memory falls below 6 GiB or an existing one-worker limit applies. The local init script requests a two-slot compile/link pool per configured Ninja build. Keep the checkout path and native intermediates stable. The first run with new CMake arguments may recompile native code for all four ABIs.

Only Expo prebuild can be skipped by the preparation stamp in `dist/picqly-android-preparation.json`. It requires a previous successful native check, installed npm lock evidence and matching hashes of the resolved Expo config, profile, environment, Node installation, dependency metadata, plugins, patches, module registrations, config assets and generated Android files. Gradle and CMake output directories are excluded. Keep `scripts/android-preparation.cjs` in sync with new config inputs. Gradle still evaluates compilation and bundling, and every run retains the Shop, advertising, signing, R8 and artifact checks.

The shared optimizer coordinates wrappers within the same Windows session through `Local\SunnyAndroidPreparationV1`. Its Gradle service reserves loopback UDP port 49371 for applicable tasks and appends grouped timings to `android/.gradle/sunny-android/timings.jsonl`. The Windows mutex `Global\SunnyInnovationLab.AndroidBuild` serializes cooperating wrappers. The wrapper also checks for running Gradle clients and Ninja before preparation and compilation. A conflict stops the run. Wait for the owner to finish before starting again. Windows releases abandoned ownership. Independent tools can still start later.

Read `build-timing.json` for stage durations, preparation decisions and failures. When Gradle reaches its finish callback, `gradle-tasks.json` records daemon identity, cache outcomes and tasks ranked by elapsed time. Parallel tasks overlap, so their sum can exceed wall time. Compare native rebuilds with the corresponding ABI's `.ninja_log`. The verification record includes file copy time within verification and export. Compare warm runs only with similar inputs and toolchains.

The UMP check uses the same-build R8 mapping to locate the React Native consent bridge and `ConsentInformation` in the packaged DEX. It also checks for `UserMessagingPlatform`. If R8 removed that class, the mapping must show both `getConsentInformation` and `loadAndShowConsentFormIfRequired` inlined into the bridge. This verifies packaging only. Test consent behavior separately on a device.

### Android optimization and window compatibility

Expo enables minification and resource shrinking for Android release variants, including the signed QA APK. The config plugin replaces the template's non-optimizing defaults with `proguard-android-optimize.txt`. The local wrapper checks the merged rules, archives `configuration.txt` and the matching mapping, and reads the AAB's R8 options, optimization, shrinking and obfuscation percentages and uncompressed DEX bytes into `build-verification.json`. A mapping alone does not prove that optimization ran. Play Console analysis is separate.

On Android 15 and later, the app window uses the platform edge-to-edge behavior and allows display cutouts. The older status bar color theme and slideshow translucency request are limited to older Android versions. The versioned React Native Screens patch skips legacy bar color operations on API 35+. Recheck the patch on dependency updates. AndroidX, React Native and Material can still include legacy API calls in the packaged DEX. Check the actual Play report after upload and inspect startup, photo details, dialogs and ad transitions on a device.

Keep Expo annotation interfaces available at runtime. An optimized QA build lost SQLite option metadata and could not load the library. With the annotation rule in place, the Galaxy Jump2 (Android 16, three-button navigation) loaded photos and opened photo details without the SQLite conversion error. The test banner loaded, Shop showed ₩7,500 and restore reported no purchases after the refund. One rewarded test ad unlocked the map and showed a photo cluster. Two dark frames (~19 ms total) remained on ad exit. This check did not cover a new purchase or iOS.

### Store reviews and releases

On December 3, 2026, AdMob showed the PicQly Android European regulations message as published for the EEA, UK, and Switzerland. Verify actual UMP display on the signed APK under eligible device conditions.

All PicQly App Store, TestFlight and Google Play review and release builds require live AdMob banner and rewarded units, normal UMP consent handling and the standard two-hour reward. Only development, internal preview and QA profiles permit test ads. The Android first-review switch has been retired.

```powershell
./scripts/build-android.ps1 -Mode Both -BundletoolJar dist/tools/bundletool-all-1.18.3.jar
```

The signed AAB is for manual Play Console upload and the matching APK is for local verification. On December 17, 2026, AdMob showed the Google Play package `com.photoapp.fe` linked to PicQly Android. App verification was still pending after an app-ads.txt verification failure. Check the current approval status in AdMob before relying on ad serving.

The December 9, 2026 first-review build from `6e50741` produced `PicQlyV100.apk` and `PicQlyV100.aab` at version `1.0.0` (code `35`). Both passed local checks for the upload certificate, target SDK 36, native ABI alignment, official test ad markers, and packaged UMP. The AAB's embedded R8 mapping matched the saved mapping. On the Galaxy M33, Firebase DebugView confirmed receipt of `app_launched`, `tap_date_filter`, and `Location_Clicked` from build 35. UMP form display and two-hour reward expiry remain unverified on that device.

Build 36 (1.0.1) from `49df593` passed signing, test-ad and packaged UMP checks. Its APK and AAB omit the CARTO key and are unsuitable for submission. The Android source version following build 36 is 1.0.2 (37). The configured local key returned distinct PNG tiles for two coordinates. Verify roads and place labels on a device with the rebuilt APK before submission.

The local release wrapper reads the Android version and code from `expo.android` in `app.json`. The December 19 submission included eight localized store listing changes, release notes in all eight store languages and the Data safety update. Before the next upload, 1.0.6 (42) was available in all 178 regions and 41 was inactive.

Android 1.0.9 (45) is configured in `app.json`. On December 24, 2026, Play Console showed 1.0.8 (44) fully rolled out in all 178 regions and 44 as the highest uploaded code across tracks. The new Android candidate includes the reward popup shortcut to Shop from `54d6994`. iOS versioning is unchanged.

The local 1.0.9 (45) release pair from `8cfe42e` has SHA-256 prefixes `8796d747` (APK) and `73387873` (AAB). Both predate the tablet category width fix, the reward popup transition change and the expanded touch targets. The S3 width measurements below cover only the tablet fix.

The December 24 rebuild from `a16fe96` includes all three changes. The APK (`a79343f8`) and AAB (`6b958e1d`) passed local artifact verification with production ads and the two-hour reward. Both predate the shared dependency updates in `369e498`. Rebuild Android to include those updates. The separate iOS SDK 27.2 verification did not validate Android runtime behavior.

On December 21, 2026, Play reported High DEX optimization, R8 Full Mode, optimized resource shrinking and 12 MB of uncompressed DEX for build 43. The R8 and edge-to-edge recommendations still named 1.0.6 (42). Check for recommendations specific to 43 after rollout.

For build 43, Play's automated checks finished with nine changes ready for review, covering one full production rollout and eight localized full descriptions. All 12 app content declarations were complete. Managed publishing was off. The December 22 console check confirmed full rollout of build 43. Build 44 was not yet listed.

The local Android 1.0.8 (44) release pair from `e8e34dd` uses production AdMob, Google UMP and a two-hour reward. The AAB (SHA-256 prefix `65713093`) targets SDK 36 and declares Play Billing. Both artifacts predate the Shop safe-area fix described below.

The later Android 1.0.8 (44) release from `b5f83cf` includes the Shop and Android map Back fixes and separates QA and production ad caches. Its verified release APK (`82cad59d`) and AAB (`24541a92`) use live ads and a two-hour reward. The subsequent photo selection, filter wheel and thumbnail changes were tested in working-tree QA builds and included in the locally verified release pair from `8ae1607` (APK `7a2c4ee5`, AAB `5d866a4a`).

Release notes and descriptions cover en-US, de-DE, es-ES, fr-FR, ja-JP, ko-KR, zh-CN and zh-TW. German is a store listing language only. The descriptions explain date and time searches, location filters, map groups, selection of visible photos, deletion of originals, the two-hour banner-free reward and permanent Pro access with purchase restoration. All eight descriptions were verified after saving. App names and short descriptions were unchanged.

Build 43 includes the updated Sunny catalog, programmer credits and yellow Search outlines. The release profile uses live AdMob units, Google UMP, a two-hour reward and the one-time `picqly_pro_lifetime` product. The Play purchase option was active in 174 regions at preflight. The [build 43 device checks](#android-107-43-device-checks-december-21-2026) covered a test purchase on the QA APK and retained ownership on the restored release APK. A clean Play Store installation and restore remain unverified.

The December 12, 2026 APK and AAB from `b93cb45` passed local checks for signing, target SDK 36, native alignment, live Android AdMob IDs and packaged UMP. The embedded AAB mapping matched the saved R8 mapping. These files predate the generated font cleanup. Android's first review was still pending and AdMob showed limited serving while the store listing was unlinked. Verify live delivery and the consent flow separately.

EAS uses the remote version source in `eas.json`. The production profile enables automatic increments, inherited by TestFlight and store builds. The preview and Android QA profiles disable automatic increments. Local Android builds continue to use the version and code from `app.json`.

The Xcode project and `ios/PicQly/Info.plist` specify marketing version 1.0.5. Apple rejected build 44 under Guideline 5.1.1(ii) because the photo library prompt lacked a specific example. Check the remote build number before the next upload. EAS increments the build number independently of the marketing version.

The iOS photo library prompt explains date, time and location searches, map viewing and deletion of selected photos. Keep the English `NSPhotoLibraryUsageDescription` in sync across `app.json`, the native plist and the English translation. Xcode bundles `ios/PicQly/<locale>.lproj/InfoPlist.strings` for en, ko, ja, fr, es, zh-Hans and zh-Hant. iOS selects the system prompt language. Keep Expo's `savePhotosPermission` set to `false` to prevent regeneration of the unused add-only key. PicQly uses read/write library access for browsing and deleting originals. Before resubmission, verify the new build's first permission prompt on iPhone and iPad with undetermined photo access.

The EAS pre-install hook runs `scripts/check-store-ads.cjs`. The unused local version migration script and its pending flag were removed. Registering a TestFlight build does not change the Android version in `app.json`.

PicQly uses Expo SDK 54 with React Native 0.81.5. The checked-in iOS target is maintained manually, while Android uses prebuild. The generic Expo Doctor warning for unsynchronized native folders is disabled. EAS runs the separate [native configuration check](#local-checks) before iOS dependency installation. It compares bundle and Firebase identifiers, device family, phone orientation, appearance, scheme, architecture, frameworks, AdMob and permission settings. Review native assets, iPad orientations and plugin changes separately. Do not regenerate the iOS project to clear a warning.

The production, store and TestFlight iOS profiles select `macos-tahoe-26.6-xcode-27.2`. Check the inherited image with `python scripts/verify-apple-sdk.py image testflight` and confirm the actual runner and exported IPA separately. Changing the image leaves existing TestFlight builds unchanged.

The Podfile raises older numeric iOS deployment targets, including resource bundles, to the app's existing 15.1 minimum. Higher targets stay unchanged. Keep `ios/.xcode.env` in LF format as specified in `.gitattributes` so Xcode can source it during Shop verification even when EAS archives a Windows checkout.

The [December 24, 2026 verification build](https://expo.dev/accounts/sunnyinnovation05s-team/projects/picqly/builds/23079b89-2a49-4022-86c7-25c293372abf) passed all 17 enabled Expo Doctor checks and the separate iOS configuration check. The dependency update aligned 11 packages with SDK 54. The shared Prettier script is now `format:files` to avoid a binary name conflict. The signed IPA reported `DTSDKName=iphoneos27.2`, `DTXcode=2720` and `MinimumOSVersion=15.1`. This verification reused 1.0.8 (53) without an Apple upload. The existing TestFlight build 53 still uses SDK 26.0.

The iOS SDK check uses Python 3.9+ and `scripts/verify-apple-sdk.py`. The Xcode target checks the runner during archives and Release device builds. EAS checks the iOS runner after installation and the IPA after a successful device build. The script warns if Xcode 27 or SDK 27 cannot be verified as minimum versions. From April 1, 2027 UTC, the same condition blocks the checked operation.

For a local check without uploading, run `python scripts/verify-apple-sdk.py artifact <path-to-ipa-or-xcarchive>`. For an authorized upload, `npm run ios:submit:verified -- <path-to-ipa> --profile production` checks and submits that specific file. Confirm the EAS project, Apple account and submission profile first.

The web reward simulation requires `EXPO_PUBLIC_CODEX_SIDE_PREVIEW=1` and a loopback address. In a compatible development preview it simulates ad completion in the visible tab and keeps the unlock in memory until expiry or reload. This flag does not resolve the native imports described under Local development.

## Checks

### Android toolchain maintenance, December 24, 2026

The working tree based on `74a76d6` passed Expo lint, Prettier and all 100 Node tests. The Android regression tests cover repeated Gradle configuration, SDK selection and rejection of incompatible XML. The resource review found references for all 32 tracked assets and 133 translation keys. The [Gradle verification](#local-android-build-reuse-and-diagnostics) was a separate run. No device or store checks were part of this maintenance pass.

### Shop and rewarded ad regression coverage

The Node tests use simulated store responses and ad events. They cover early price display with checkout locked, stale quotes after reopening Shop, interrupted checkout, foreground return during restore, and loss of Pro ownership. The rewarded tests advance a simulated two-hour clock to the five-minute preparation boundary and check background, consent, Pro and late reward handling. The one-minute QA profile exercises a different preload schedule.

Before Git delivery, all 89 Node tests passed along with TypeScript (including unused locals and parameters), Expo lint and Prettier. The Android Pro module compiled locally with `:picqly-pro:compileReleaseKotlin`. The two-hour grant and iOS purchase and ad flows still need device checks.

### SUAAT S3, December 24, 2026

The custom Android 1.0.8 (44) QA APK based on `36e34c7` (SHA-256 prefix `a86515c4`) used a two-minute reward with the standard popup text. All four filters survived a cold start. Selecting Seoul and Toronto excluded Tokyo from the results and the map. Removing the three QA images returned the library to 41 photos.

The Settings banner stayed hidden during the reward and its next request began 120.2 seconds after the grant. The location prompt returned after expiry. Recordings showed 10–12 dark frames on each of four test ad entries and a brief gray background while map tiles loaded.

After license tester registration, Google Play completed a no-charge test purchase at the displayed CA$6.99 price. Pro remained active after a cold start, the banner was absent and **Restore Purchases** returned `owned`. This APK predates the popup's Shop shortcut.

The full web preview could not resolve `ImageItem` in `react-native-image-viewing`. The isolated Korean map reward popup showed both buttons.

On Android 1.0.9 (45) release APK `8796d747`, **Upgrade to Pro** opened Shop from both the map and location reward prompts. Android Back and the Shop arrow returned to the gallery. Recordings showed a brief glimpse of the gallery between each prompt and Shop, with no blank frames observed. Google Play completed a no-charge test purchase at CA$6.99. Restore returned `owned` before and after a cold start. The shortcuts still need iOS device verification.

On the 800 px wide S3, QA APK `bc11c96b` changed the category widths from 313/120/313 px to 249/248/249 px. All three stayed 48 px high and kept their widths when Screenshots was toggled off and on. The original release APK was restored with Pro active. It predates the width fix.

For the next device check, open Shop from each reward popup with Pro inactive. Check for gallery flashes, repeated taps, and Back during and after navigation. Check taps near thumbnail edges and between presets, then drag across the same areas to verify scrolling does not trigger an action. The later transition and touch changes have passed TypeScript, Expo lint, Prettier and all 89 Node tests. Their visual behavior still needs Android and iOS verification.

### Android 1.0.8 (44) and shared location changes

December 22 Home button checks on Galaxy Jump2, Android 16

- Before Git delivery, TypeScript with unused checks, Expo lint, Prettier and all 65 Node tests passed on the working tree. The regression suite covers rapid selection changes, date and time wheel positions, thumbnail warmup, map updates, photo paging and location search cancellation.
- The release APK (`82cad59d`) and the first refactored QA APK (`7debac4e`) each displayed all 16 rapid photo selection and deselection changes. Median touch-up to checkmark delay was approximately 51 ms and 44 ms respectively. The sampled transitions showed no full blank frames. The share sheet was dismissed and both deletion prompts were cancelled. Settings was excluded.
- After the [filter and thumbnail checks](#behavior-and-device-checks) on QA APK `3a7b5365`, the device was restored to the original release hash. Cleanup removed only the superseded `7debac4e` APK (127,148,548 bytes) and retained its build and QA records.

December 22 follow-up on Galaxy Jump2 (Android 16)

- The modified QA build showed no repeated Shop shift or blank frames during the sampled Shop and reward prompt transitions across all seven languages. During the earlier language sweep, Pro changed from Purchased to Buy Now. The cause was not established.
- Restore reported no purchases before a new KRW 7,500 Google Play test order. Play confirmed success without charge. Shop showed Purchased before and after Restore Purchases. After restoring the release APK (SHA-256 prefix `5a886f32`) with app data retained, the location picker opened without an ad gate. This does not verify a clean-install restore.
- Play Console recorded the refund at 14:03 UTC. Shop initially retained Purchased after restart and restore. The tester later saw ₩7,500 again after reopening the app. Order history did not list a separate revocation event. Both map and location prompts returned on the next release check.

Follow-up on the `18db443` release and Android Back fix

- The installed release matched SHA-256 prefix `f9edc68b`. The equivalent test-ad build was used for the seven-language pass across Home, selection, date and time controls, Shop and both reward prompts. No blank frames were detected in those sampled transitions. This was not an exhaustive check of every button state. Category changes briefly showed thumbnail placeholders.
- Android Back failed to dismiss the map. The first QA rebuild after production retained live ad units and lacked the QA reward key. Verification blocked installation. After cache separation and stricter checks, the QA APK (`923c1790`) passed. Lint, formatting, TypeScript and 49 automated tests passed.
- On the fixed QA APK, Back dismissed the map and returned from a marker photo to the map. Tokyo filtering returned the expected test photo. Single and batch deletion removed only the three QA images. A Google test ad granted access and the gate returned after the QA minute. The SDK transition still showed about 266 ms of dark startup and one dark frame on dismissal (about 8 ms).
- The original release APK was restored with app data intact. Google Play confirmed a no-charge ₩7,500 test purchase. Purchased persisted through Restore Purchases and both features opened without prompts after restart. Clean-install restoration remains unverified. The `18db443` release APK and AAB predate the Android Back and cache changes.

- The release APK and AAB built from `01e4927` predate both the search counter fix and the schema 12 location update. On Galaxy Jump2, Google Play confirmed a no-charge test purchase at KRW 7,500. Pro remained active after restart and Restore Purchases, with no Settings banner and no ad gate for the map or location picker. A clean-install restore was not tested.
- The Android QA sessions used Google test ads and a one-minute reward. After the three test images were deleted, both Android and User Data showed 1,153 photos. The updated QA APK (`89db7e8c` SHA-256 prefix) retained two date searches, one time search and one location search after a force-stop and relaunch. A cancelled picker added nothing. Ten dark frames were observed during the transition into the test ad. The original release APK was restored and its hash verified.
- The later shared location changes passed Expo lint, Prettier, TypeScript with unused checks and all 48 Node tests. SQLite regression tests cover the map and picker, overnight ranges, changed coordinates and migration from schema 11 under Android and iOS platform settings. Repeat the original schema 12 case on iOS TestFlight with photos from Canada, South Korea and Japan.
- On Galaxy Jump2 (Android 16), the `e8e34dd` release APK showed Canada, Japan and South Korea with Toronto, Tokyo and Seoul on first opening the location picker. Filtering to Tokyo returned the expected test image. Map zoom and marker navigation worked. The seven-language pass sampled the gallery, visible selection count, date, time, location and Shop. The three QA images were deleted individually and in a pair on the subsequent QA build and verified absent from MediaStore.
- Shop and the returning header now apply the current safe-area insets on the first render. The previous Shop card could shift down about 72 physical pixels on entry. On the modified QA APK (SHA-256 prefix `a055f415`), two English entries showed the purchase button at the same height from its first detected frame. TypeScript, lint, formatting and 48 tests passed. The Google test ad opened with about 0.46 seconds of dark frames before creative content. No blank frame was detected on return to the map. The location picker also opened during the one-minute QA reward and the map gate returned after expiry. The production APK from `e8e34dd` predates the inset fix.
- Cleanup removed the unused `updateUserData` setter, two constant home states and their unreachable error view and styles. The picker reads `preparingLocationList` directly for both the overlay and the accessible progress label. The pre-fix QA APK (`4ff959d8` SHA-256 prefix) was removed. Its verification record and the later counter-fix APK were retained.

### Home filters and map

At `46d8e60`, Expo lint, Prettier, TypeScript with unused checks and all 45 Node tests passed. All seven app languages share the same 131 keys. The map uses `loadingMapLocations` for both coordinate and WebView loading. The two older preparation strings and the map-only message override were removed. This check did not include a native build or device session.

On a device, compare first and repeat opens using the same photo library, filters and network. Check the following during photo loading and again after indexing finishes.

- Open Date, apply a range, then tap Time while Date closes. Only the last requested sheet should open. Closing without View should preserve the applied range.
- Open All Locations after changing the date or language. Check that the countries match the current range and language.
- After unlocking the map, measure time to the first usable map and time to the first representative photo separately. Try a range with no GPS data, then reopen a populated range. Check for stale markers, blank frames and background movement during transitions.

### Android build 43 maintenance after Play upload

Expo lint, Prettier, TypeScript with unused checks and all 38 Node tests passed. The audit found references for the 32 tracked assets, 133 translation keys across seven app languages and eight native photo sync and purchase methods. Three intermediate local ad-transition QA APKs were removed. The comparison builds, SQLite reproduction APK, latest optimized QA APK, release artifacts and verification records were retained.

### Maintenance review after `9f65a0f`

The review found references to all 32 tracked assets, all 133 translation keys in each of seven languages, and all eight native photo sync and purchase methods. Expo lint, Prettier, TypeScript with unused checks and all 38 Node tests passed during that review.

### December 21, 2026 maintenance

The localized iOS permission prompt, updated Sunny catalog, credits and Search outlines postdate both iOS 1.0.5 (44) and Android 1.0.6 (42). Use a new iOS build for resubmission and check the permission prompt before sending it to Apple.

Before the map loading change, Expo lint, Prettier, TypeScript with unused checks and all 38 Node tests passed. A separate local check parsed the Xcode project and plist, verified the seven localized photo prompts in the Resources phase and checked that the add-only permission was disabled. The catalog contains 16 icons at 256 × 256.

### Android 1.0.7 (43) device checks, December 21, 2026

Galaxy Jump2 (SM-M336K, Android 16) ran the sideloaded release from `f82d98c` (SHA-256 `c11fbf255150de1e0b7881187cdca6a8afbd0775f6671f3a03a2776332e01b3c`). The Sunny catalog, R.S. credit, Search outlines, selection counts and main filter layouts were checked across the release and QA sessions. The seven-language checks sampled key screens. They did not exercise every external link or transaction state.

Two release map openings each showed four nearly white frames. The map now keeps the existing loading indicator visible while the WebView initializes. The same-signed QA update (SHA-256 `35a4b19076919ddcb837e34afc4f727d3fffe8f9d80d25b49d5de411c5999f75`) showed the indicator and no blank frames in a 200-frame repeat. The original APK and AAB from `f82d98c` predate both the map and rewarded transition fixes in `9f65a0f`.

The QA build showed Google test ads. The 60-second reward hid the Settings banner and unlocked map and location search. The banner returned after expiry. The follow-up measurements below distinguish the gallery flash from the dark frames in the Google ad window. Filtering by Paris isolated the three test images. Deleting them returned both MediaStore and User Data to 1,151 photos. Google Play confirmed a no-charge test purchase at ₩7,500 after the prior entitlement was revoked. The restored release APK retained Pro after a cold start and Restore Purchases. This did not exercise a clean-install restore, fresh UMP choices, production ad serving or the full two-hour timer.

### Android rewarded ad transition, December 21, 2026

On Galaxy Jump2 (SM-M336K, Android 16, three-button navigation), two recordings of the QA build above showed the undimmed gallery for 180 and 150 ms between popup removal and Google AdActivity. The nearly black frames that followed already contained Google's Test Ad label (399 and 224 ms before creative content). An experimental fade resumed on dismissal and was removed.

The first Android fix kept the popup's dim color on the host while a feature request was pending without its popup. The current transition uses a fixed 80% black backdrop on the gallery during handoff and fades it out over 360 ms on return. An entry animation can pause behind AdActivity and resume as a flash on dismissal. The backdrop accepts no input and stays behind the SDK window. Popup removal, the single next-frame show request, consent, rewards and dismissal callbacks are unchanged.

The signed QA update (SHA-256 `4422b82e60928a43faa42a4537d45b1315070586943ca5a551b8fbfebfbb4fde`) kept the gallery dim through map ad entry. Mean RGB channel value on the same gallery changed from 205 to 112 on a 0–255 scale. SDK startup still showed a dark surface for 373 ms. One black frame (~9 ms) was recorded at dismissal. The map opened after one earned callback. These observations cover test inventory only and do not establish a reduction in SDK startup time.

Location search also held at 112 before the SDK window appeared. It displayed the Test Ad label on black for 141 ms. Dismissal had no black frame, though the normal gallery appeared briefly before the location sheet slid up. Both flows logged one show, open, reward and close each. Popup cancellation restored the gallery. TypeScript, Expo lint, Prettier and 38 Node tests passed. The original release APK was restored and its hash verified.

### Android 1.0.7 (43) rewarded handoff follow-up

Galaxy Jump2 (Android 16, three-button navigation), QA APK SHA-256 `4e3a169a78c1700dd64d11ec8a92ea37b06d85f6a41583717ae0649b010edc72`. In one map and one location-search recording, the gallery stayed near 41/255 before and after the SDK window. Neither recording showed a full-brightness gallery flash. Each flow logged one show, open, reward and close and opened the requested feature. The SDK Test Ad label appeared over dark content for approximately 266 ms and 161 ms respectively. Each dismissal still had two black frames (about 16 ms and 19 ms). The transition is not flash-free. The original release APK was restored and its hash matched. These measurements cover the QA build only.

The remaining 16–19 ms black interval on dismissal was accepted for this version. This decision applies only to the measured dismissal interval, not to SDK startup time.

### Android 1.0.6 (42), December 19, 2026

On Galaxy Jump2, the QA APK hid the Settings banner after a test ad and enabled map and location search. The banner request resumed 60 seconds after the reward, and both features required an ad again. The QA prompt retained the production two-hour wording. A Google Play test repurchase succeeded at ₩7,500 without a charge. Restore Purchases preserved ownership, including after restart. Restoring from a clean installation and waiting out the full two-hour production reward were not tested. The original release APK was restored and its SHA-256 matched the pre-test file.

### Settings banner during rewarded access

This change follows the Android 1.0.5 (41) rebuild from `4ce24e3`. TypeScript with unused checks, Expo lint, Prettier and all 38 Node tests passed. A separate in-memory check of the reward provider simulated storage, ad callbacks, the clock and foreground return. The banner stayed hidden during restoration and active rewards, became eligible at expiry for free users and stayed hidden for Pro owners. See the build 42 device checks above.

### Android 1.0.5 (41) release rebuild, December 19, 2026

The sideloaded Galaxy Jump2 (SM-M336K, Android 16) APK matched the release rebuild from `4ce24e3` (SHA-256 `55dfa95b9c4bf0f0edbf4ff6e19718d0325cca9d669ae482767d916f44a7bcf1`). Selection changed from one photo to 35 visible photos to zero. Delete was disabled at zero. The dimmed filters remained uniform without white rectangles. No unexpected background flashes were observed in the recorded transitions.

With an existing Pro test purchase, Settings showed no banner and Shop showed Purchased after tapping Restore Purchases and after a cold restart. The map and location selector opened without a reward prompt. Grouped markers, photo opening, return to map and zoom worked. Map access persisted after restart. This run did not exercise a new checkout or restoration without local purchase data.

### Android 1.0.5 (41), December 19, 2026

The signed APK and AAB from `5e57750` passed local artifact verification. Both contained production AdMob units, Google UMP, the two-hour reward configuration, Play Billing 9.2.1 and the Pro product ID. The AAB (SHA-256 `0d818ee5be2017cc36dfd4f2f01c152c451e75f2cd81dcd0c7f58c2f5ccbd2ae`) included the matching R8 mapping. R8 reported stack map warnings in Play services Auth 21.5.0. Neither artifact was uploaded during this run.

Galaxy Jump2 (SM-M336K, Android 16) used the sideloaded release APK from `5e57750` (SHA-256 `ff7dbd3d823972299ff4a579f299de05dd59659281627af97b1dd37f1b445fb6`). The release APK was restored by a data-preserving update after QA and its hash matched. UMP reported GDPR did not apply in this session. The European form and production ad delivery were not exercised.

Google Play returned ₩7,500 for PicQly Pro. The older product lookup failure below did not recur online. Before purchase, restore reported no purchases. Cancelling checkout returned to Shop. A Google Play test order using the always-approves test card succeeded without a charge. Shop showed Purchased after restore and a cold restart. The Settings banner was removed and both map and location search opened without a reward prompt. Restoration after clearing data or reinstalling from Play remains unverified.

The temporary QA APK (SHA-256 `a2878a89efc2307e3e6ce21bfb08f354f483d00ff156fa251b0c10cea0c82482`) included an Android compositing fix for white rectangles behind dimmed filter text during selection. The corrected filters rendered uniformly. The original release APK and AAB predate that fix. A test banner and rewarded test ad appeared. Brief black frames were visible during the transition to and from the full-screen ad. Map and location access worked during the one-minute QA grant and the prompt returned after expiry. The two-hour release interval was not timed.

The QA map showed roads, labels and a group of three disposable geotagged photos in Toronto. Tapping the group opened the newest photo shown on its marker. Returning to the map and using both zoom buttons worked. On the release APK, the location sheet opened after changing the time range. The same city appeared in both sampled ranges, so this run did not establish whether cities outside a selected range disappear. Large geotagged libraries, multiple countries and iOS map behavior remain unverified.

Deleting two test photos together and one from the viewer returned Total Photos from 1,143 to 1,140, matching MediaStore. Sampled deletion frames showed no full-grid flash. Applying a different filter could briefly show thumbnail placeholders.

The release pass covered English, Korean, Japanese, Traditional Chinese, Simplified Chinese, French and Spanish on Home, Settings, Shop, selection, date, time, location and both reward prompts. Sampled controls had visible labels or icons. Longer French and Spanish deselection labels fit at a smaller size. This was not an exhaustive tap test of every action in every locale. External links, sending shared photos, pending transactions and refunds were not exercised. Wi-Fi and English were restored after testing.

After the selection-mode fix, Expo lint, Prettier, TypeScript with unused-local and unused-parameter checks, and all 38 Node tests passed. All seven translation dictionaries contained the same 133 keys.

### Map and location filters, December 18, 2026

After making `PlaceDateTimeRange` private to `lib/db/photoMetadataDb.ts`, Expo lint, Prettier, TypeScript with unused-local and unused-parameter checks, and all 38 Node tests passed. The type change leaves the date and time queries unchanged. This check did not include a native build or device session.

### Version management cleanup, December 17, 2026

After removing `scripts/confirm-testflight-registration.cjs` and `scripts/ios-version-migration.json`, Expo lint, Prettier, TypeScript with unused-local and unused-parameter checks, and all 34 Node tests passed. These checks did not include a native build or a store transaction.

### Google Play internal testing, December 17, 2026

Only version 40 was distributed internally. Verification bundle 39 remained in the library. A Galaxy Jump2 installed version 1.0.4 (40) through Google Play with a license tester account. Android reported installer `com.android.vending` and granted billing permission. Total Photos matched MediaStore at 1,132. Select 35 selected 35 photos, and the all-dates search opened without an ad. No photos were deleted.

Before purchase, Restore Purchases reported no purchases at 11:17 EST. Play Billing connected successfully but returned `PRODUCT_NOT_FOUND` (3) for `picqly_pro_lifetime` (type `inapp`) despite the active console entry. The response persisted at 11:09:55 EST after clearing only the Play Store cache and reopening the app through Play. Retrying after returning to the foreground and again at 11:20:19 EST after a cold launch from Play produced the same result. Checkout stayed disabled without a price. No purchase reset was needed. A successful test-card purchase, Pro access and restoration after purchase remain unverified.

### Galaxy Jump2 regression check, December 17, 2026

Both Android QA APKs reported 1.0.4 (40) and used test ads. The installed SHA-256 hashes distinguished the builds. The comparison covered the same deletion and Settings transitions on a Galaxy Jump2 (SM-M336K).

| Recorded behavior                      | Commit `877fb67` (hash prefix `86761ACC`) | Working tree based on `877fb67` (hash prefix `F7475780`)                    |
| -------------------------------------- | ----------------------------------------- | --------------------------------------------------------------------------- |
| Two test photos deleted from the grid  | One blank grid frame                      | No blank grid frame observed                                                |
| One test photo deleted from the viewer | One blank grid frame                      | No blank grid frame observed                                                |
| Settings banner                        | One or two black frames                   | No black frames across three Settings entries and two returns from the Shop |

On the updated build, **Total Photos** matched Android MediaStore at 1,135 after adding three test images, 1,133 after batch deletion and 1,132 after individual deletion. Narrowing the search to 23 matches left the library count at 1,132. Only the test images were deleted. These observations cover the sampled Android transitions with test ads. iOS and live ad rendering were outside this check.

After the device check, cleanup removed a commented-out import and hook call from Home. The post-cleanup checks passed Expo lint, Prettier, TypeScript (including unused locals and parameters) and all 34 Node tests. Each of the seven locales contained 133 translation keys.

### Earlier checks

On December 17, 2026, Galaxy Jump2 testing covered the release APK and a later QA APK with test ads. The checks included seven-language Shop layouts, the language picker, restore with no purchases, scrolling, selection, batch and individual deletion of three QA images, a test banner and a rewarded ad. The map showed the test marker, roads and place names. The reward prompt returned when checked about 73 seconds after closing the ad on the one-minute QA build. The exact expiry time and the full UMP form flow were not verified.

The first recordings showed a brief grid placeholder after batch deletion and a dark frame in the banner area. The initial deletion fade and two-frame banner delay still showed both issues on `877fb67`. The regression check above covers the subsequent Android changes.

The follow-up cleanup replaced the Home page-loading hook with `fetchAssetsPage`. The paging test distinguishes the library count from the filtered count. The banner tests check first load, refresh failure and stale callbacks. All 34 Node tests, Expo lint, Prettier and TypeScript with unused-local and unused-parameter checks passed.

After the first QA run, the Galaxy Jump2 was restored to the original 1.0.4 (40) release APK and its SHA-256 matched the original file. Local cleanup removed the December 16 QA APKs from `bad70de` and `4478953` and later the December 17 QA APK based on `ebaf705`. The build records, the two-minute QA APK from `8fae461` and both one-minute comparison APKs listed above were retained.

On December 17, 2026, the Shop cleanup removed the unused public export of the internal price quote type and the redundant Settings translation key for the Pro row. The row reads its label from the seven Shop translations. All 33 Node tests passed, including eight Pro tests. Expo lint, Prettier and TypeScript with unused-local and unused-parameter checks passed. This cleanup did not include a native build or device QA.

The Pro tests exercise the production price formatter and simulate checkout, cancellation, pending approval, restore, loss of ownership, query failures and foreground refresh. They also check the price fields used by both native bridges. The Android artifact verifier checks the billing permission, Play Billing version and native product ID in addition to the existing ad checks. Those checks do not confirm product availability or a completed payment.

On December 17, 2026, the Galaxy Jump2 ran a custom QA APK based on `8fae461` with a two-minute reward and standard popup text. After the test ad, the map opened at 116.4 seconds and required another ad at 120.9 seconds. UMP reported that GDPR did not apply, so this run did not cover accepting or rejecting the European form. The run also covered filters, slideshow, map zoom and individual and batch deletion of three test images.

That APK predates the backup exclusions and grid changes. Android restored a backup while photo access remained off. The missing initial prompt may have resulted from restored permission history. Fast scrolling briefly exposed loading placeholders. On the next build, compare fresh install, backup restore and in-place update behavior, then repeat fast swipes with the same library and filters. Check for blank rows, flicker and changes to the scroll position during page loads.

The source changes above passed all 25 Node tests, TypeScript with unused-local and unused-parameter checks, Prettier and Expo lint (zero errors or warnings). These checks do not exercise native backup restoration or measure scrolling performance.

On December 17, 2026, the cleanup based on `8cbf562` passed all 25 Node tests, TypeScript with unused-local and unused-parameter checks, and Prettier. Expo lint reported no errors or warnings. The new filter test covers country and city selections and media types that ignore location. No native build or device QA was performed in this pass.

On December 16, 2026, all 15 Node tests passed, including two checks for visible selection boundaries. Prettier and TypeScript with unused-local and unused-parameter checks passed. Expo lint reported zero errors and 21 warnings (19 Hook dependency warnings and two array-style warnings). All 29 files under `assets/` have references.

Automated checks cover page requests and cursors, overnight and location filters, visible row ranges, and when to reuse or refill rows after deletion. `tests/place-options.test.cjs` runs the place queries against an in-memory database using `node:sqlite` (tested with Node.js 24.22.2). Other tests use simulated timers for slideshow cancellation and a simulated map for cluster radius settings, marker updates and photo order. They do not exercise native photo deletion or a live map. On Android and iOS, check partial rows after scrolling, selection changes during loading, and flicker when entering or leaving selection mode. Use disposable photos to verify cancellation, deletion, and scroll position after deleting from a later page.

The resource review at `5cf082a` found references to all 29 tracked images and icons. The Settings and Not Found screens are default exports loaded by Expo Router. No additional unused files, resources or APIs were identified.

At `5cf082a`, all 13 Node tests and the Prettier check passed. Expo lint reported no errors and 21 warnings (19 Hook dependency warnings and two array-style warnings). The TestFlight regression test checks the live iOS banner and rewarded IDs, the two-hour grant, and rejection of test mode or a mismatched placement. These checks cover source configuration only. Confirm the packaged IDs in the actual IPA and verify ad behavior on a registered test device.

On December 12, 2026, Galaxy Jump2 (Android 16) QA used the installed 1.0.4 (40) APK from `1111822`. The seven-language pass covered Home, Settings and its internal pages, the date and time sheets, and both reward prompts. English checks also covered grid scrolling, media toggles, filter presets, search, photo detail and slideshow navigation. No background jump or blank frame was observed in the sampled popup transitions. Live ad interactions, reward-gated features, external destinations, sharing and deletion were excluded.

The installed build attempted banner loads after Wi-Fi disconnected. The source now rechecks connectivity on Settings focus and before a scheduled banner retry. It also improves footer contrast and touch targets, fits long Settings titles, corrects French and Spanish labels and keeps the Japanese location offer from wrapping onto a single trailing character. All 12 Node tests passed, including a simulated stale-network regression. These changes still need device verification in a new build.

The December 12 cleanup removed 17 unused translation keys in each of seven languages, including the obsolete 12-hour offer. Each language now has the same 127 keys. Location search still shows the estimate before starting, then the percentage and current phase. Spacing between the two progress labels now uses a margin in place of an empty text row.

The December 12 maintenance pass after the Settings banner changes covered 11 passing Node tests, zero Expo lint errors and 21 warnings. TypeScript passed with `--noEmit --noUnusedLocals --noUnusedParameters`. The three banner tests simulate retry limits across remounts, recovery after connectivity and consent changes, and view reuse after refresh failures or width changes. They do not exercise the native SDK.

The earlier banner maintenance pass flagged 58 of 73 files in Prettier. After the subsequent Settings and reward prompt edits, Prettier 3.6.2 with `--end-of-line auto --check` flagged 62 of 73 files (tracked TS, TSX, JS and CJS files plus `app.json`, `eas.json`, `firebase.json`, `package.json` and `tsconfig.json`). The banner controller was formatted without a repository-wide rewrite. The follow-up check passed all 12 Node tests and the TypeScript unused-symbol check. Expo lint reported 19 React Hook dependency warnings and two array-style warnings, with no errors.

The separate formatting pass on December 12, 2026 normalized those 62 files. All 73 then passed `npm run format:check`. The normalized syntax trees and parsed JSON values matched the pre-format revision. All 12 tests and TypeScript checks passed again. Lint retained the same 21 warnings and zero errors.

The follow-up audit at `79841fb` accounted for all 29 tracked images and icons, including six referenced by `app.json`. All seven locales had the same 127 translation keys. The hidden theme selector and its translations remain intentionally available for reuse. The audit found no additional files, resources or APIs safe to remove.

For every UI QA pass, open and close the tested screens and popups while watching the background for jumps and flashes. Check button icons, text contrast, wrapping and tap results, including edges and gaps between adjacent controls. Try photo controls over both light and dark images.

On December 12, 2026, a Galaxy Jump2 (SM-M336K, Android 16) received a data-preserving update to QA 1.0.4 (39) from the working tree based on `67daa16`. The installed APK matched SHA-256 `0935B8F47744DC1A286AB23357D763A4DF109C3DC8678B7574B72578399FEB86`. A swipe shortly after cold launch moved the grid. The scroll hint, media types, date and time presets, location selections, test-ad unlocks, map zoom and markers, viewer and slideshow responded. Sharing stopped at the system chooser and deletion was cancelled. Sampled transitions showed no full-screen blank frame or unexpected vertical movement of the visible home logo. This check cannot rule out brief flicker between frames.

The home filters and date actions stayed on one line in all seven in-app languages. The Japanese Screenshots label was unusually small. White viewer controls and metadata were hard to see on bright photos, and the AsyncStorage package name crowded its version in Open Source Info. The three layout changes described above were made after this APK was built and still need device verification. This pass did not cover external destinations, destructive confirmations, all localized screens, iOS or release-only optimizations.

On December 10, 2026, the Play Console production draft included build 37, seven store listing languages, and 177 countries and regions plus the rest of the world. Build 37 requested video access, which blocked the photo-only permission declaration. Production build 1.0.3 (38) replaced it with photo-only access. The Play-signed verification APK from internal draft 39 completed package ownership registration for `com.photoapp.fe`. The console then accepted the 18 changes for the first production submission and showed automated checks in progress.

On December 10, the PicQly GA4 realtime report filtered to iOS showed both `app_launched` and `tap_date_filter`. These platform totals confirm receipt from iOS. They do not identify an individual TestFlight session.

In December 10–11 Android QA, device-specific APKs based on `1d3b8b1` forced the European UMP test geography for the Galaxy Jump2 and SUAAT S3 separately. On the Jump2, denying and then granting consent updated Firebase Analytics storage, and the grant persisted across a cold launch. The launch request was recorded and uploaded once. DebugView later showed the Jump2 with a separate `user_engagement` event, and receipt of the measured launch event remained unverified.

On the SUAAT S3, UMP displayed the standard form with **Manage options**, and accepting it set Firebase Analytics storage to granted. After consent, the app recorded one `app_launched` and one `tap_date_filter` in the same process. The SDK logged an HTTP 204 response for each upload, but the S3 and its events did not appear in GA4 DebugView during the check. The Firebase support form confirmed submission of the inquiry.

On December 10, 2026, the eight advertising and reward tests passed. After the location selector cleanup, Expo ESLint reported 21 warnings and zero errors. On Galaxy M33, build 36 showed the All Time selection changing correctly, Others (No Location) last in the country list, and a grouped marker through a zoom-in and zoom-out. The viewport-edge disappearance scenario remains unverified.

On December 10, the installed first-review APK 1.0.2 (37), built from `ccef7be`, matched the exported APK SHA-256 (`1882f09f61604ac18b3104262bdb3a3a929b7a1faf8d0d59efd1d6633177830b`) on a Galaxy M33 running Android 16. The All and Search controls were fully visible. The All label changed between yellow and white with selection, and the time sheet showed the pressed text feedback. Deselecting Toronto retained Daegu, and deselecting Canada removed Toronto from the available city list. Date and time searches applied their drafts, and an All Dates search loaded further photo pages on swipe. The map showed roads, Toronto, Richmond Hill, Markham and a grouped photo marker after zooming out. UMP recorded `IABTCF_gdprApplies=0` at startup. The consent form under conditions requiring it and the actual two-hour reward expiry were not verified. The reward-expiry check was stopped at the user's request.

- After the photo-permission cleanup, Expo ESLint reported zero errors and 21 warnings, and all eight automated tests passed. TypeScript passed with `--noEmit --noUnusedLocals --noUnusedParameters`. The project excludes `dist/` so archived release sources are outside the current app's type check.
- On the SUAAT S3, the inspected camera JPEG and transferred iPhone image copies lacked embedded GPS coordinates. They appeared in the photo grid and could not provide map markers. To verify marker rendering on that device, use a transferred file whose coordinates are confirmed on the tablet.
- `npm test` also covers ad profiles, reward duration and storage keys, live-ad preflight rejection, and mocked rewarded and banner ad lifecycles. Banner tests cover connectivity checks, retry limits across remounts, consent and foreground changes, refresh failures and width changes.
- Device checks cover native ad playback and UMP, language startup and manual recovery, and the date, time, and location sheets. Opening and closing the sheets should keep the main screen stable. On Android, Back should close the open location selector without applying its draft. On the map, country shading should follow the filtered results and photo markers should remain tappable.
- For overnight filtering, use photos before and after midnight to check both ends of the range. Confirm that repeating **View** keeps the same end date and that the list, total, and map agree.
- Use a filter that matches more than 30 photos and swipe through successive pages. Verify that the active filter and total stay correct and that the grid maintains newest-first order without duplicate assets. The `[PhotoLoad] db query range` log reports `pageQueryMs` and `countQueryMs` separately. A null `after` value identifies a first-page query.
- Deny photo access, check the inline notice and **Open Settings** button, then grant access in Settings and verify that the grid reloads.

The local Android QA APK from November 30, 2026 (`1.0.0 (32)`) was installed on a Galaxy M33 with Android 16. On that APK, successive swipes loaded up to 270 of 408 matching photos, and the Past Week and 06:00–11:59 filters together returned 27 photos. The device showed a test ad and granted the reward. The UMP form and exact expiry time were unverified. That APK predates the location selector Back update and the later performance changes. On build 35, Android Back and the close button both discarded the location draft on the Galaxy M33. The iOS display URI cache still needs an iPhone check.

## Project layout

- `app/` contains Expo Router screens and layouts. Home (`app/(tabs)/index.tsx`) coordinates requests, filters, loaded pages and cache invalidation. See [Module boundaries](#module-boundaries) for the grid, viewer and background hooks.
- Home uses `lib/services/photoAssetPages.ts` for photo library page requests, asset and database row conversion, and cursor selection. `lib/photoFilters.ts` evaluates local date, time, media and location conditions.
- `components/usePhotoSelection.tsx` handles selection controls, confirmation and device deletion. `lib/photoSelectionStore.ts` tracks selected IDs and notifies subscribers. `lib/photoDeletion.ts` checks loaded IDs and determines whether Home can refill the grid after deletion. `lib/gridThumbnail.ts` shares cache keys and selects local thumbnail warmup candidates.
- Home calls `components/useHomeSlideshow.ts` once to coordinate warmup, playback, pause and close. Home still clears the timer on unmount and renders the detail viewer.
- `components/DateTimeFilter.tsx` coordinates the three filter sheets. `lib/filterSheetTransition.ts` queues taps during dismissal, and `lib/filterWheels.ts` caches localized month labels and maps native taps to rows. `lib/photoFilters.ts` checks whether indexed countries match the current date, time and language.
- `components/ShowOnMap.tsx` renders the map and photo details. `components/useMapMarkers.ts` manages WebView messages and thumbnail requests. `lib/geo/photoMarkers.ts` indexes photos by URI and computes changes. `lib/geo/mapWebView.ts` generates the Leaflet document and handles clustering, thumbnail priorities and photo order when a marker is tapped.
- `components/` contains shared UI and app providers.
- `lib/db/`, `lib/services/`, and `lib/geo/` contain the photo index, sync, and offline location lookup. `lib/photoList.ts` contains the photo ordering, deduplication, and page merge functions.
- `modules/photo-sync/` contains the Android and iOS native photo-sync implementation. Its Android module also registers `PhotoGridCommitView` for the Home grid.
- Settings and the reward popup route (`app/(tabs)/shop.tsx`) share `components/ProShop.tsx` and translations from `constants/pro.ts`. `components/usePro.ts` connects the app lifecycle and UI to `lib/proStore.ts`. The Android and iOS purchase bridges live in `modules/pro/`.
