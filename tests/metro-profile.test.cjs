const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const test = require("node:test");

test("Metro separates QA, release and changed public ad settings", () => {
  const version = (qa, banner) =>
    execFileSync(
      process.execPath,
      ["-e", 'process.stdout.write(require("./metro.config").cacheVersion)'],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          EXPO_PUBLIC_PICQLY_QA_APK: String(qa),
          EXPO_PUBLIC_USE_TEST_ADS: String(qa),
          EXPO_PUBLIC_ADMOB_ANDROID_BANNER_ID: banner,
        },
      },
    );
  const release = version(false, "first");
  assert.notEqual(release, version(true, "first"));
  assert.notEqual(release, version(false, "second"));
});
