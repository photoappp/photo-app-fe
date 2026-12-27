const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");

const windows = { skip: process.platform !== "win32" };
test("tablet splash exits once after Expo installs its startup gate", async () => {
  const plugin = require("../plugins/withTabletSplash.cjs");
  const apply = plugin({}).mods.android.mainActivity;
  const contents = [
    "    SplashScreenManager.registerOnActivity(this)",
    "    super.onCreate(null)",
    "    hideAppNavigationBars()",
  ].join("\n");
  const result = await apply({ modResults: { language: "kt", contents } });
  const first = result.modResults.contents;
  assert.ok(first.startsWith(contents));
  assert.match(
    first,
    /SDK_INT >= 31 && resources.configuration.smallestScreenWidthDp >= 600/,
  );
  assert.equal(first.split("clearOnExitAnimationListener()").length, 2);
  assert.equal((await apply(result)).modResults.contents, first);
});

test("Android Gradle compatibility changes survive repeated preparation", async () => {
  const {
    assignments,
    targets,
  } = require("../plugins/androidGradleCompat.cjs");
  const optimize = require("../plugins/withAndroidReleaseOptimization.cjs");
  const apply = async (name, contents) => {
    const mod = optimize({}).mods.android[name];
    const result = await mod({ modResults: { language: "groovy", contents } });
    return result.modResults.contents;
  };
  const project = await apply(
    "projectBuildGradle",
    "classpath('com.android.tools.build:gradle')\nmaven { url 'https://www.jitpack.io' }",
  );
  assert.match(project, /com.android.tools.build:gradle:8\.12\.1/);
  assert.match(project, /url = '/);
  assert.equal(await apply("projectBuildGradle", project), project);
  const settings = await apply("settingsGradle", "plugins {\n}\n");
  assert.match(settings, /foojay-resolver-convention/);
  assert.equal(await apply("settingsGradle", settings), settings);
  const method = "implementation 'group:name:1.0'";
  assert.equal(
    assignments("buildConfig true\n" + method),
    "buildConfig = true\n" + method,
  );
  assert.equal(
    assignments('ReactNative.module.applyReactNativeDependency("api")'),
    'dependencies { api("com.facebook.react:react-android") }',
  );
  for (const file of targets) {
    const source = fs.readFileSync(file, "utf8");
    assert.ok(assignments(source) === source, file);
  }
});

test(
  "Windows rejects SDK XML 4 for AGP 8 and keeps the host SDK intact",
  windows,
  () => {
    const script = String.raw`
    $ErrorActionPreference='Stop'
    . ./scripts/android-build-support.ps1
    $installed=$false
    $xml='repository2/03'
    function Test-Path($LiteralPath) {
      return $installed -or $LiteralPath.StartsWith('C:\host')
    }
    function Select-String($LiteralPath, $Pattern, [switch]$Quiet) {
      return $xml -match $Pattern
    }
    if ((Resolve-PicQlyAndroidSdk C:\project C:\host) -ne 'C:\host') {throw 'compatible host'}
    $xml='repository2/04'
    foreach ($installed in @($false,$true)) {
      try { Resolve-PicQlyAndroidSdk C:\project C:\host; throw 'accepted XML 4' }
      catch { if ($_.Exception.Message -notlike 'Missing or incompatible*') {throw} }
    }
    $xml='repository2/03'
    if ((Resolve-PicQlyAndroidSdk C:\project C:\host) -notlike '*android-sdk-agp8') {throw 'isolated SDK'}
  `;
    execFileSync("pwsh", ["-NoProfile", "-Command", script]);
  },
);

test("Android prebuild keeps one Auth constraint and optimized R8 rules", async () => {
  const optimize = require("../plugins/withAndroidReleaseOptimization.cjs");
  const apply = async (contents) => {
    const mod = optimize({}).mods.android.appBuildGradle;
    const result = await mod({ modResults: { language: "groovy", contents } });
    return result.modResults.contents;
  };
  const source = [
    'proguardFiles getDefaultProguardFile("proguard-android.txt")',
    "dependencies {",
    '    implementation("com.facebook.react:react-android")',
    "}",
  ].join("\n");
  const once = await apply(source);
  assert.equal(await apply(once), once);
  assert.match(
    once,
    /constraints\s*\{\s*implementation\("com\.google\.android\.gms:play-services-auth:21\.5\.1"\)/,
  );
  assert.match(once, /proguard-android-optimize\.txt/);
  assert.doesNotMatch(
    once,
    /dontwarn|ignorewarnings|resolutionStrategy\.force/,
  );
  await assert.rejects(apply(source.replace("dependencies {", "other {")));
});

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

test("Android release cache and resource preflight", windows, () => {
  const script = String.raw`
    $ErrorActionPreference='Stop'
    Set-StrictMode -Version Latest
    . ./scripts/android-build-support.ps1
    $source='C:\dev\photo-app-fe'
    if ((Get-AndroidBuildRoot $source $false) -ne 'C:\dev\pql45') {throw 'release path'}
    if ((Get-AndroidBuildRoot $source $true) -ne $source) {throw 'QA path'}
    if ((Get-AndroidBuildRoot $PWD.Path $true) -ne $PWD.Path) {throw 'local QA'}
    $plan=Get-AndroidCachePlan "$PWD/nonexistent-cache" -WarningVariable warnings
    if (!$warnings -or $plan.missingAbis.Count -ne 4) {throw 'cold warning'}
    function Get-ChildItem($Filter) { if ($Filter -eq '*.o') {return 'file.o'}; [pscustomobject]@{DirectoryName='C:\warm';FullName='cache'} }
    function Get-Content { return "CMAKE_CACHEFILE_DIR:INTERNAL=$cacheDir" }
    function Test-Path {return $true}
    $cacheDir='C:/warm'
    if ((Get-AndroidCachePlan $source).missingAbis.Count) {throw 'warm'}
    $cacheDir='C:/moved'
    if ((Get-AndroidCachePlan $source).missingAbis.Count -ne 4) {throw 'relocated'}
    function Get-CimInstance($ClassName) {
      if ($ClassName -eq 'Win32_OperatingSystem') {
        return [pscustomobject]@{FreePhysicalMemory=8GB/1KB; FreeVirtualMemory=$available/1KB}
      }
      if ($busy) {return [pscustomobject]@{Name='ninja.exe';ProcessId=444}}
    }
    $session=@{Workers=2}
    $busy=$true
    try { Wait-AndroidHeadroom $session 0; throw 'missed Ninja' } catch {if ($_ -notlike '*PID 444*') {throw}}
    $busy=$false
    $available=3GB
    try { Wait-AndroidHeadroom $session 0; throw 'low memory' } catch {if ($_ -notlike '*4 GiB*') {throw}}
    function Start-Sleep { $script:available=5GB }
    $result=Wait-AndroidHeadroom $session
    if ($result.availableMiB -ne 5120 -or $session.Workers -ne 1) {throw 'worker limit'}
  `;
  execFileSync("pwsh", ["-NoProfile", "-Command", script]);
});

test(
  "Android checkout only advances clean main to the requested commit",
  windows,
  () => {
    const script = String.raw`
    $ErrorActionPreference='Stop'
    Set-StrictMode -Version Latest
    . ./scripts/android-build-support.ps1
    function Test-Path {return $true}
    function Get-ChildItem {}
    function Get-Item { [pscustomobject]@{Attributes=0} }
    function Invoke-CheckoutGit($Repo,$Arguments) {
      switch ($Arguments[0]) {
        'rev-parse' {
          if ($Arguments[1] -eq '--show-toplevel') {return $Repo}
          if ($Arguments[1] -eq 'origin/main') {return $remote}
          return $script:revision
        }
        'remote' {return 'https://github.com/photoappp/photo-app-fe.git'}
        'branch' {return 'main'}
        'status' {return $dirty}
        'diff' {return $lock}
        'merge' {
          if ($Arguments -notcontains '--ff-only' -or $Arguments -notcontains '--no-overwrite-ignore') {throw 'unsafe update'}
          $script:revision=$Arguments[-1]
          $script:updates++
        }
        'fetch' {}
        'merge-base' {}
        default {throw 'unexpected git operation'}
      }
    }
    $updates=0; $revision='old'; $remote='new'; $dirty='changed'; $lock=''
    try { Sync-ReleaseCheckout 'repo' 'new'; throw 'dirty' } catch {if ($_ -notlike '*clean PicQly*') {throw}}
    $dirty=''; $remote='other'
    try { Sync-ReleaseCheckout 'repo' 'new'; throw 'drift' } catch {if ($_ -notlike '*Remote main changed*') {throw}}
    $remote='new'; $lock='package-lock.json'
    try { Sync-ReleaseCheckout 'repo' 'new'; throw 'lock' } catch {if ($_ -notlike '*Dependency inputs changed*') {throw}}
    if ($updates) {throw 'unsafe checkout'}
    $lock=''
    Sync-ReleaseCheckout 'repo' 'new'
    Sync-ReleaseCheckout 'repo' 'new'
    if ($updates -ne 1) {throw 'redundant checkout'}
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
