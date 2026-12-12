const { withAndroidManifest } = require("expo/config-plugins");

module.exports = function withOptionalPortrait(config) {
  return withAndroidManifest(config, (mod) => {
    const { manifest } = mod.modResults;
    const optionalFeatures = ["android.hardware.screen.portrait"];
    const qa =
      process.env.EXPO_PUBLIC_PICQLY_QA_APK === "true" &&
      process.env.EXPO_PUBLIC_USE_TEST_ADS === "true";
    if (qa || process.env.PICQLY_ANDROID_SIGNING_PROPERTIES) {
      // expo-network's ACCESS_WIFI_STATE permission implies Wi-Fi hardware.
      optionalFeatures.push("android.hardware.wifi");
    }
    const features = manifest["uses-feature"] ?? [];
    manifest["uses-feature"] = [
      ...features.filter(
        (feature) => !optionalFeatures.includes(feature.$["android:name"]),
      ),
      ...optionalFeatures.map((name) => {
        const current = features.find(
          (feature) => feature.$["android:name"] === name,
        );
        return {
          ...current,
          $: {
            ...current?.$,
            "android:name": name,
            "android:required": "false",
          },
        };
      }),
    ];
    return mod;
  });
};
