const { withDangerousMod, withMainActivity } = require("expo/config-plugins");
const {
  compositeImagesAsync,
  generateImageAsync,
  generateImageBackgroundAsync,
} = require("@expo/image-utils");
const { mkdir, writeFile } = require("node:fs/promises");
const path = require("node:path");

// Keep Expo's pre-draw gate. Let Android dismiss the starting window directly
// so the first home frame cannot be covered again by the exit animation.
function withTabletExit(config) {
  return withMainActivity(config, (mod) => {
    const activity = mod.modResults;
    const exit = `    if (android.os.Build.VERSION.SDK_INT >= 31 && resources.configuration.smallestScreenWidthDp >= 600) {
      splashScreen.clearOnExitAnimationListener()
    }`;
    if (activity.contents.replace(/\r\n/g, "\n").includes(exit)) return mod;
    const anchor =
      /super\.onCreate\(null\)(?:\r?\n    hideAppNavigationBars\(\))?/;
    if (activity.language !== "kt" || !anchor.test(activity.contents)) {
      throw new Error(
        "Cannot locate the Android splash handoff in MainActivity.",
      );
    }
    activity.contents = activity.contents.replace(anchor, `$&\n${exit}`);
    return mod;
  });
}

module.exports = (config) =>
  withDangerousMod(withTabletExit(config), [
    "android",
    async (mod) => {
      const { projectRoot, platformProjectRoot } = mod.modRequest;
      // A 132dp square fits inside the 192dp circular Android splash mask.
      // Supply a single bitmap so the system keeps the transparent padding.
      const size = 288 * 3;
      const logo = 132 * 3;
      const offset = (size - logo) / 2;
      const { source } = await generateImageAsync(
        { projectRoot },
        {
          src: path.resolve(projectRoot, "assets/images/ios-icon.png"),
          width: logo,
          height: logo,
          resizeMode: "contain",
        },
      );
      const background = await generateImageBackgroundAsync({
        width: size,
        height: size,
        backgroundColor: "transparent",
      });
      const image = await compositeImagesAsync({
        foreground: source,
        background,
        x: offset,
        y: offset,
      });
      const res = path.join(
        platformProjectRoot,
        "app/src/main/res/drawable-sw600dp-xxhdpi",
      );
      await mkdir(res, { recursive: true });
      await writeFile(path.join(res, "splashscreen_logo.png"), image);
      return mod;
    },
  ]);
