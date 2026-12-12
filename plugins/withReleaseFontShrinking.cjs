const { withDangerousMod } = require("expo/config-plugins");
const { mkdir, writeFile } = require("node:fs/promises");
const path = require("node:path");

// Generic string constants like "in" cause the shrinker to keep Expo dev-menu
// fonts. Only discard these exact names in shrunk Android release variants.
const rules = `<?xml version="1.0" encoding="utf-8"?>
<resources xmlns:tools="http://schemas.android.com/tools"
    tools:discard="@font/inter_bold,@font/inter_medium,@font/inter_regular,@font/inter_semibold" />
`;

module.exports = function withReleaseFontShrinking(config) {
  return withDangerousMod(config, [
    "android",
    async (mod) => {
      const raw = path.join(
        mod.modRequest.platformProjectRoot,
        "app",
        "src",
        "release",
        "res",
        "raw",
      );
      await mkdir(raw, { recursive: true });
      await writeFile(path.join(raw, "picqly_dev_menu_fonts.xml"), rules);
      return mod;
    },
  ]);
};
