import { Platform } from "react-native";

export const codexSideRewardPreview =
  Platform.OS === "web" &&
  __DEV__ &&
  process.env.EXPO_PUBLIC_CODEX_SIDE_PREVIEW === "1" &&
  ["localhost", "127.0.0.1", "[::1]"].includes(globalThis.location?.hostname);

const isAndroidQaApk =
  Platform.OS === "android" &&
  process.env.EXPO_PUBLIC_PICQLY_QA_APK === "true" &&
  process.env.EXPO_PUBLIC_USE_TEST_ADS === "true";

const testAdsFlag = process.env.EXPO_PUBLIC_USE_TEST_ADS;
export const useTestAdUnits =
  testAdsFlag === "true" || (__DEV__ && testAdsFlag === undefined);

export const earnedAccessDurationMs = isAndroidQaApk
  ? 60_000
  : 2 * 60 * 60 * 1000;

// QA must neither consume a production grant nor write one.
export const earnedAccessStorageKey = isAndroidQaApk
  ? "earnedLocationUnlockedUntil.androidQaApk"
  : "earnedLocationUnlockedUntil";
