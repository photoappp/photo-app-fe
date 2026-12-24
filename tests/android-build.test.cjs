const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");

const windows = { skip: process.platform !== "win32" };
test(
  "Android build separates QA, production and ephemeral report paths",
  windows,
  () => {
    const inspect = (qa, dir) =>
      JSON.parse(
        execFileSync(process.execPath, ["scripts/android-preparation.cjs"], {
          encoding: "utf8",
          env: {
            ...process.env,
            EAS_BUILD_PLATFORM: "android",
            EXPO_PUBLIC_PICQLY_QA_APK: String(qa),
            PICQLY_BUILD_REPORT_DIR: dir,
          },
        }),
      );
    const first = inspect(false, "first");
    assert.deepEqual(inspect(false, "second"), first);
    assert.notEqual(inspect(true, "first").inputs, first.inputs);
    assert.match(first.outputs, /^[a-f0-9]{64}$/);
  },
);

test(
  "Android preparation, contention and failed stage accounting",
  windows,
  () => {
    const script = String.raw`
    $ErrorActionPreference='Stop'
    Set-StrictMode -Version Latest
    . ./scripts/android-build-support.ps1
    function Test-Path { return $true }
    function Get-Content { return ($saved | ConvertTo-Json) }
    $snap=@{inputs='A';outputs='B';installedLock=$true}
    $saved=@{schema=1;status='passed';inputs='A';outputs='B'}
    if ((Get-PreparationReason $snap 'stamp') -ne 'reuse') {throw 'reuse'}
    $saved.outputs='C'
    if ((Get-PreparationReason $snap 'stamp') -ne 'outputs-changed') {throw 'outputs'}
    $saved.inputs='D'
    if ((Get-PreparationReason $snap 'stamp') -ne 'inputs-changed') {throw 'inputs'}
    $saved.status='pending'
    if ((Get-PreparationReason $snap 'stamp') -ne 'incomplete') {throw 'incomplete'}
    $snap.installedLock=$false
    if ((Get-PreparationReason $snap 'stamp') -ne 'no-installed-lock') {throw 'lock'}
    function Get-CimInstance { return [pscustomobject]@{Name='java.exe';CommandLine=$line;ProcessId=123} }
    $line='org.gradle.launcher.daemon.bootstrap.GradleDaemon'
    Assert-AndroidHostAvailable
    foreach ($line in @('org.gradle.wrapper.GradleWrapperMain','java -jar "C:\Android App\gradle\wrapper\gradle-wrapper.jar" assembleRelease')) {
      try { Assert-AndroidHostAvailable; throw 'missed collision' } catch { if ($_.Exception.Message -notlike '*PID 123*') {throw} }
    }
    $clock=[Diagnostics.Stopwatch]::StartNew()
    $timing=[ordered]@{stage='host';started=0;seconds=[ordered]@{}}
    Set-AndroidStage 'compile'
    Set-AndroidStage 'finished'
    if (!$timing.seconds.Contains('host') -or !$timing.seconds.Contains('compile')) {throw 'timing'}
  `;
    execFileSync("pwsh", ["-NoProfile", "-Command", script]);
  },
);

test("Android build keeps shared release tasks, signing and verification", () => {
  const wrapper = fs.readFileSync("scripts/build-android.ps1", "utf8");
  const init = fs.readFileSync(
    "scripts/picqly-android-local.init.gradle",
    "utf8",
  );
  for (const token of [
    "verify-shop-currency.cjs",
    "verify-android-signing.ps1",
    "check-store-ads.cjs",
    ":app:assembleRelease",
    ":app:bundleRelease",
    "--build-cache",
    "Start-SunnyAndroidSession",
    "--max-workers=$($sunnySession.Workers)",
    "Stop-SunnyAndroidSession",
    "verify-picqly-android.ps1",
    "ReleaseMutex()",
  ])
    assert.ok(wrapper.includes(token), token);
  const optimizer = fs.readFileSync("scripts/android-optimizer.ps1", "utf8");
  assert.match(optimizer, /\$workers = \[Math\]::Min\(2,/);
  assert.match(optimizer, /if \(\$free -lt 6GB\) \{ \$workers = 1 \}/);
  assert.doesNotMatch(
    wrapper,
    /--clean|--rerun-tasks|reactNativeArchitectures/,
  );
  for (const token of [
    "CMAKE_JOB_POOL_COMPILE",
    "CMAKE_JOB_POOL_LINK",
    "gradle-tasks.json",
    "release.shrinkResources",
  ])
    assert.ok(init.includes(token), token);
});
