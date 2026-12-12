module.exports = ({ config }) => ({
  ...config,
  ...(process.env.EAS_BUILD_PLATFORM === "android"
    ? { version: config.android.version }
    : {}),
});
