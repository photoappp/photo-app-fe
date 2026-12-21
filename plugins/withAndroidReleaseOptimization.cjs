const { withAppBuildGradle } = require("expo/config-plugins");

module.exports = function withAndroidReleaseOptimization(config) {
  return withAppBuildGradle(config, (mod) => {
    const gradle = mod.modResults;
    const defaults =
      /getDefaultProguardFile\(\s*["']proguard-android(?:-optimize)?\.txt["']\s*\)/g;
    if (gradle.contents.match(defaults)?.length !== 1) {
      throw new Error(
        "Expected one Android default ProGuard file in app/build.gradle.",
      );
    }
    gradle.contents = gradle.contents.replace(
      defaults,
      'getDefaultProguardFile("proguard-android-optimize.txt")',
    );
    return mod;
  });
};
