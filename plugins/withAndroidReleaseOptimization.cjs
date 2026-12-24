const {
  CodeGenerator,
  withAppBuildGradle,
  withGradleProperties,
} = require("expo/config-plugins");

module.exports = function withAndroidReleaseOptimization(config) {
  config = withGradleProperties(config, (mod) => {
    const settings = {
      "org.gradle.caching": "true",
      "org.gradle.jvmargs": "-Xmx2048m -XX:MaxMetaspaceSize=768m",
    };
    for (const [key, value] of Object.entries(settings)) {
      const rows = mod.modResults.filter((row) => row.key === key);
      if (!rows.length) mod.modResults.push({ type: "property", key, value });
      for (const row of rows) row.value = value;
    }
    return mod;
  });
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
    // Firebase App requests 21.5.0. Constrain it only if present and allow newer SDKs.
    gradle.contents = CodeGenerator.mergeContents({
      src: gradle.contents,
      tag: "picqly-play-services-auth",
      anchor: /^dependencies\s*\{\s*$/,
      offset: 1,
      comment: "//",
      newSrc: `    constraints {
        implementation("com.google.android.gms:play-services-auth:21.5.1") {
            because("Avoid invalid constructor stack maps in Play services Auth 21.5.0 during R8 optimization")
        }
    }`,
    }).contents;
    return mod;
  });
};
