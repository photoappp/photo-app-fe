const { getDefaultConfig } = require("expo/metro-config");
const { createHash } = require("node:crypto");

module.exports = (() => {
  const config = getDefaultConfig(__dirname);
  // Keep the project-local Android toolchain out of Metro's file map.
  config.resolver.blockList = [
    ...config.resolver.blockList,
    /[\\/]dist[\\/]android-sdk-agp8[\\/]/,
  ];

  // Expo inlines public values. A Gradle rerun can still reuse Metro transforms.
  const publicEnv = Object.keys(process.env)
    .filter((name) => name.startsWith("EXPO_PUBLIC_"))
    .sort()
    .map((name) => [name, process.env[name]]);
  const profile = createHash("sha256")
    .update(JSON.stringify(publicEnv))
    .digest("hex");
  config.cacheVersion = `${config.cacheVersion}:${profile}`;

  config.transformer.babelTransformerPath = require.resolve(
    "react-native-svg-transformer",
  );
  config.resolver.assetExts = config.resolver.assetExts.filter(
    (ext) => ext !== "svg",
  );
  config.resolver.sourceExts = [...config.resolver.sourceExts, "svg"];

  return config;
})();
