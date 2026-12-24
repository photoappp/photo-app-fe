const fs = require("node:fs");

// Only Groovy setters reported by Gradle for the SDK 54 dependencies.
// Keep actual method calls (e.g. minSdkVersion, implementation) intact.
const reviewed = {
  expo: "54.0.38",
  "expo-constants": "18.0.14",
  "expo-dev-client": "6.0.21",
  "expo-dev-launcher": "6.0.21",
  "expo-dev-menu": "7.0.19",
  "expo-dev-menu-interface": "2.0.0",
  "expo-json-utils": "0.15.0",
  "expo-manifests": "1.0.11",
  "expo-modules-core": "3.0.30",
  "expo-updates-interface": "2.0.0",
  "@react-native-async-storage/async-storage": "2.2.0",
  "@react-native-firebase/analytics": "26.4.2",
  "@react-native-firebase/app": "26.4.2",
  "react-native-gesture-handler": "2.28.0",
  "react-native-google-mobile-ads": "16.3.3",
  "react-native-localize": "3.6.1",
  "react-native-reanimated": "4.1.6",
  "react-native-worklets": "0.5.1",
  "react-native-safe-area-context": "5.6.2",
  "react-native-screens": "4.16.0",
  "react-native-share": "12.2.4",
  "react-native-svg": "15.12.1",
  "react-native-webview": "13.15.0",
};
const scriptPath = (name) => `node_modules/${name}/android/build.gradle`;

function assignments(source) {
  return (
    source
      .replace(
        /^([ \t]*)(namespace|ndkVersion|canBePublished|buildConfig|viewBinding|compose|prefab|prefabPublishing|abortOnError|multiDexEnabled|url|headers|version|compileSdk|signingConfig|shrinkResources|crunchPngs|useLegacyPackaging|ignoreAssetsPattern)[ \t]+(?=["'\w])/gm,
        "$1$2 = ",
      )
      .replace(/^(\s*)url\((".*")\)$/gm, "$1url = $2")
      .replace(
        "maven { url 'https://www.jitpack.io'",
        "maven { url = 'https://www.jitpack.io'",
      )
      // Invertase 1.5 adds a legacy Maven repo with deprecated url/name setters.
      // The RN Gradle plugin already provides the matching react-android version.
      .replace(
        /^ReactNative\.module\.applyReactNativeDependency\("api"\)$/gm,
        'dependencies { api("com.facebook.react:react-android") }',
      )
  );
}

if (require.main === module) {
  for (const [name, expected] of Object.entries(reviewed)) {
    const file = scriptPath(name);
    const source = fs.readFileSync(file, "utf8");
    const updated = assignments(source);
    if (source === updated) continue;
    const { version } = require(`../node_modules/${name}/package.json`);
    if (version !== expected) {
      throw new Error(
        `Review Gradle setters for ${name} ${version} before patching.`,
      );
    }
    fs.writeFileSync(file, updated);
  }
}

module.exports = {
  assignments,
  targets: Object.keys(reviewed).map(scriptPath),
};
