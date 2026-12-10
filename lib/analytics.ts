// Web previews intentionally do not send mobile app analytics.
export async function recordAnalyticsEvent(
  _name: string,
  _parameters?: Record<string, string | number>,
) {}

export function recordAnalyticsLaunch() {}
