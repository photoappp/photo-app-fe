// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expoConfig,
  {
    files: [
      "scripts/**/*.cjs",
      "tests/**/*.cjs",
      "scripts/export-translations.js",
    ],
    languageOptions: {
      sourceType: "commonjs",
      globals: { __dirname: "readonly", __filename: "readonly" },
    },
  },
  {
    ignores: ["dist/*", ".expo/**"],
  },
]);
