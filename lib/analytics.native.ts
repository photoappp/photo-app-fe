import { getAnalytics, logEvent } from "@react-native-firebase/analytics";
import { Platform } from "react-native";

type EventParameters = Record<string, string | number>;

let launchRequested = false;

export async function recordAnalyticsEvent(
  name: string,
  parameters?: EventParameters,
) {
  try {
    await logEvent(getAnalytics(), name, parameters);
  } catch (error) {
    console.warn(`[Analytics] Could not record ${name}`, error);
  }
}

export function recordAnalyticsLaunch() {
  if (launchRequested) return;
  launchRequested = true;
  void recordAnalyticsEvent("app_launched", {
    platform: Platform.OS,
    env: __DEV__ ? "dev" : "prod",
  });
}
