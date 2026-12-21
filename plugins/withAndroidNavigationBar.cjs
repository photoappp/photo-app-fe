const {
  withAndroidStyles,
  withDangerousMod,
  withMainActivity,
} = require("expo/config-plugins");
const { mkdir, writeFile } = require("node:fs/promises");
const path = require("node:path");

// Android 15+ draws behind the status bar. Keep Expo's color only on older OS versions.
const windowTheme = "PicQlyWindow";
const baseTheme = "Theme.AppCompat.DayNight.NoActionBar";
function withWindowTheme(config) {
  config = withAndroidStyles(config, (mod) => {
    const styles = mod.modResults.resources.style;
    const app = styles.find((style) => style.$.name === "AppTheme");
    if (!app || ![baseTheme, windowTheme].includes(app.$.parent)) {
      throw new Error("Unexpected PicQly Android theme parent");
    }
    const color = app.item.find(
      (item) => item.$.name === "android:statusBarColor",
    );
    let legacy = styles.find((style) => style.$.name === windowTheme);
    if (!legacy) {
      legacy = { $: { name: windowTheme, parent: baseTheme } };
      styles.push(legacy);
    }
    if (color) {
      legacy.item = [color];
      app.item = app.item.filter((item) => item !== color);
    }
    app.$.parent = windowTheme;
    return mod;
  });
  return withDangerousMod(config, [
    "android",
    async (mod) => {
      const dir = path.join(
        mod.modRequest.platformProjectRoot,
        "app/src/main/res/values-v35",
      );
      await mkdir(dir, { recursive: true });
      await writeFile(
        path.join(dir, "picqly_window.xml"),
        `<resources><style name="${windowTheme}" parent="${baseTheme}"><item name="android:windowLayoutInDisplayCutoutMode">always</item></style></resources>\n`,
      );
      return mod;
    },
  ]);
}

const CLASS_DECLARATION = /class MainActivity\s*:\s*ReactActivity\(\)\s*\{/;
const INITIALIZE = "super.onCreate(null)";
const APPLY_ON_CREATE = INITIALIZE + "\n    hideAppNavigationBars()";
const NAVIGATION_BAR_METHODS = `
  private val dialogFocusObservers =
    java.util.Collections.newSetFromMap(
      java.util.WeakHashMap<android.view.ViewTreeObserver, Boolean>()
    )
  private val dialogFocusListener =
    android.view.ViewTreeObserver.OnWindowFocusChangeListener { hideAppNavigationBars() }

  override fun onResume() {
    super.onResume()
    hideAppNavigationBars()
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    hideAppNavigationBars()
  }

  private fun hideAppNavigationBars() {
    if (isFinishing || isDestroyed) return
    val hostRoot = window.decorView
    val hostController = androidx.core.view.WindowCompat.getInsetsController(window, hostRoot)
    hostController.systemBarsBehavior =
      androidx.core.view.WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    hostController.hide(androidx.core.view.WindowInsetsCompat.Type.navigationBars())

    // React Native dialog windows have their own insets controller.
    // Leave the ad SDK's separate Activity to its immersive show option.
    if (android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.Q) return
    for (root in android.view.inspector.WindowInspector.getGlobalWindowViews()) {
      if (root === hostRoot || !root.isAttachedToWindow || !ownsWindowRoot(root)) continue
      if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
        root.windowInsetsController?.let { controller ->
          controller.systemBarsBehavior =
            android.view.WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
          controller.hide(android.view.WindowInsets.Type.navigationBars())
        }
      } else {
        @Suppress("DEPRECATION")
        root.systemUiVisibility = root.systemUiVisibility or
          android.view.View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
          android.view.View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
      }
      val observer = root.viewTreeObserver
      if (observer.isAlive && dialogFocusObservers.add(observer)) {
        observer.addOnWindowFocusChangeListener(dialogFocusListener)
      }
    }
  }

  private fun ownsWindowRoot(root: android.view.View): Boolean {
    var owner: android.content.Context = root.context
    while (owner is android.content.ContextWrapper) {
      if (owner === this) return true
      owner = owner.baseContext
    }
    return false
  }
`;

module.exports = function withAndroidNavigationBar(config) {
  return withMainActivity(withWindowTheme(config), (mod) => {
    const { language, contents } = mod.modResults;
    const source = contents.replace(/\r\n/g, "\n");
    if (language !== "kt") {
      throw new Error(
        "withAndroidNavigationBar requires a Kotlin MainActivity.",
      );
    }
    if (
      source.includes(NAVIGATION_BAR_METHODS) &&
      source.includes(APPLY_ON_CREATE)
    ) {
      return mod;
    }
    if (
      !CLASS_DECLARATION.test(source) ||
      source.split(INITIALIZE).length !== 2 ||
      /\bfun\s+(?:hideAppNavigationBars|onResume|onWindowFocusChanged)\s*\(/.test(
        source,
      )
    ) {
      throw new Error(
        "withAndroidNavigationBar could not update the Expo MainActivity template.",
      );
    }
    mod.modResults.contents = source
      .replace(
        CLASS_DECLARATION,
        (declaration) => declaration + NAVIGATION_BAR_METHODS,
      )
      .replace(INITIALIZE, APPLY_ON_CREATE);
    return mod;
  });
};
