# Run in PowerShell 7. The signing inputs stay in C:/AndroidSigning.
[CmdletBinding()]
param(
    [ValidateSet('QA', 'APK', 'AAB', 'Both')]
    [string]$Mode = 'QA',
    [ValidateRange(1, 2100000000)][int]$VersionCode,
    [string]$BundletoolJar
)

. (Join-Path $PSScriptRoot 'android-optimizer.ps1')
$sunnySession = Start-SunnyAndroidSession -QaApk:($Mode -eq 'QA')
try {
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/android-build-support.ps1"
Set-StrictMode -Version Latest
$PSNativeCommandUseErrorActionPreference = $false

function Invoke-Logged([string]$Command, [string[]]$Arguments, [string]$Log) {
    & $Command @Arguments 2>&1 | Tee-Object -FilePath $Log
    if ($LASTEXITCODE -ne 0) { throw "Command failed (exit $LASTEXITCODE). See $Log." }
}

$root = Split-Path -Parent $PSScriptRoot
$qa = $Mode -eq 'QA'
$testAds = $qa
$adProfile = if ($qa) { 'android-qa-apk' } else { 'production' }
$apk = $qa -or $Mode -in 'APK', 'Both'
$aab = $Mode -in 'AAB', 'Both'
$fingerprint = '1c232a6e3061dc1dc855bc95e79b7270c618b62043c5f7b3057f04c130ee9cf6'
$signingDir = 'C:/AndroidSigning/com.photoapp.fe'
$savedEnvironment = @{}
$environment = @{
    NODE_ENV = 'production'
    EAS_BUILD_PLATFORM = 'android'
    EAS_BUILD_PROFILE = $adProfile
    EXPO_PUBLIC_USE_TEST_ADS = $testAds.ToString().ToLowerInvariant()
    EXPO_PUBLIC_PICQLY_QA_APK = $(if ($qa) { 'true' } else { 'false' })
    PICQLY_ANDROID_SIGNING_PROPERTIES = "$signingDir/key.properties"
}
if ($qa) {
    $environment.EXPO_PUBLIC_ADMOB_ANDROID_BANNER_ID = $null
    $environment.EXPO_PUBLIC_ADMOB_ANDROID_REWARDED_ID = $null
}
$clock = [Diagnostics.Stopwatch]::StartNew()
$timing = [ordered]@{ stage = 'host'; started = 0; seconds = [ordered]@{}; retries = 0; status = 'failed' }
$mutex = $null
$run = $null
Push-Location $root
try {
    $runKind = $Mode.ToLowerInvariant()
    $run = (New-Item -ItemType Directory -Path ("dist/picqly-android-local-{0}-{1}" -f
        $runKind, [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ'))).FullName
    $mutex = Enter-AndroidBuild
    $buildRoot = Get-AndroidBuildRoot $root $qa
    $timing.cachePlan = Get-AndroidCachePlan $buildRoot
    $timing.beforePreparation = Wait-AndroidHeadroom $sunnySession
    Set-AndroidStage 'preflight'
    $environment.PICQLY_BUILD_REPORT_DIR = $run
    $config = (Get-Content -LiteralPath app.json -Raw | ConvertFrom-Json).expo
    if ($config.android.package -cne 'com.photoapp.fe') { throw 'Wrong Android package in app.json.' }
    $androidVersionName = [string]$config.android.version
    if ($androidVersionName -notmatch '^\d+(\.\d+)+$') { throw 'Invalid canonical Android version name.' }
    $versionProperty = $config.android.PSObject.Properties['versionCode']
    if (-not $VersionCode -and $versionProperty) { $VersionCode = [int]$versionProperty.Value }
    if ($VersionCode -lt 1 -or $VersionCode -gt 2100000000) { throw 'Provide the current verified Android version.' }
    $environment.PICQLY_ANDROID_VERSION_CODE = [string]$VersionCode
    foreach ($name in $environment.Keys) {
        $savedEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
        [Environment]::SetEnvironmentVariable($name, $environment[$name], 'Process')
    }
    # Resolve .env files with Expo's production precedence, as Metro does.
    & node -e 'const {get} = require("@expo/env"); const value = process.env.EXPO_PUBLIC_CARTO_API_KEY ?? get(process.cwd(), {silent:true}).env.EXPO_PUBLIC_CARTO_API_KEY; const sample = require("node:fs").readFileSync(".env.example", "utf8").match(/^EXPO_PUBLIC_CARTO_API_KEY=(.*)$/m)?.[1].trim(); if (!value?.trim() || value.trim() === sample || process.env.EXPO_NO_CLIENT_ENV_VARS) process.exit(1);'
    if ($LASTEXITCODE -ne 0) { throw 'Map configuration check failed. Set the PicQly client CARTO key in EXPO_PUBLIC_CARTO_API_KEY and enable Expo public environment variables before building.' }
    $head = git rev-parse HEAD
    $branch = git branch --show-current
    $status = @(git status --porcelain=v1 --untracked-files=all)
    if (-not $head -or -not $branch -or $LASTEXITCODE -ne 0) { throw 'No Git build provenance is available.' }
    if (-not $qa) {
        $upstream = git rev-parse --verify origin/main
        if ($branch -ne 'main' -or $upstream -ne $head -or $status.Count -or
            -not $versionProperty -or $versionProperty.Value -ne $VersionCode) {
            throw 'Release requires clean main matching origin/main and a committed app.json Android versionCode matching -VersionCode.'
        }
    }
    if ($aab) {
        if (-not $BundletoolJar -or -not (Test-Path -LiteralPath $BundletoolJar -PathType Leaf)) {
            throw 'Provide an installed bundletool JAR using -BundletoolJar for AAB verification.'
        }
        $BundletoolJar = (Resolve-Path -LiteralPath $BundletoolJar).Path
    }
    if (-not $env:ANDROID_HOME) { throw 'Set ANDROID_HOME to the installed Android SDK.' }
    $analyzer = Join-Path $env:ANDROID_HOME 'cmdline-tools/latest/bin/apkanalyzer.bat'
    $sdk = Resolve-PicQlyAndroidSdk $root $env:ANDROID_HOME
    Write-Host "PicQly Gradle SDK: $sdk"
    foreach ($name in @('ANDROID_HOME', 'ANDROID_SDK_ROOT')) {
        $savedEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
        [Environment]::SetEnvironmentVariable($name, $sdk, 'Process')
    }
    $tools = Join-Path $sdk 'build-tools/36.0.0'
    $required = @("$tools/apksigner.bat", "$tools/zipalign.exe", $analyzer, 'node_modules/.bin/expo.cmd')
    foreach ($path in $required) {
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Required build input is missing: $path" }
    }
    if (-not (Test-Path -LiteralPath "$sdk/platforms/android-36" -PathType Container)) {
        throw 'Install Android SDK Platform 36.'
    }
    if (-not (Test-Path -LiteralPath "$sdk/ndk/27.1.12297006" -PathType Container)) {
        throw 'Install Android NDK 27.1.12297006 for Expo SDK 54.'
    }
    if ((Get-Content -LiteralPath "$signingDir/expected-certificate-sha256.txt" -Raw).Trim() -ine $fingerprint) {
        throw 'The local certificate record differs from the established PicQly signing identity.'
    }
    $signer = & "$PSScriptRoot/verify-android-signing.ps1" -ApplicationId $config.android.package `
        -KeyFileName upload-key.jks -PropertiesFileName key.properties -ExpectedSha256 $fingerprint `
        -ExpectedStoreFileValue "$signingDir/upload-key.jks" `
        -ExpectedKeyAlias (Get-Content -LiteralPath "$signingDir/expected-key-alias.txt" -Raw).Trim()
    Write-Output $signer.Status
    & node -e 'const cert = new (require("node:crypto").X509Certificate)(require("node:fs").readFileSync(process.argv[1])); const now = Date.now(); process.exit(Number(now < Date.parse(cert.validFrom) || now > Date.parse(cert.validTo)));' "$signingDir/upload_certificate.pem"
    if ($LASTEXITCODE -ne 0) { throw 'The existing Android signing certificate did not pass validity checks.' }

    if ($buildRoot -ne $root) {
        Set-AndroidStage 'checkout'
        Assert-ReleaseCheckout $root
        # Forward the same Expo inputs without copying a local .env into the build clone.
        $localEnv = & node -e 'process.stdout.write(JSON.stringify(require("@expo/env").get(process.cwd(),{silent:true}).env))'
        if ($LASTEXITCODE) { throw 'Unable to resolve Expo environment.' }
        foreach ($entry in ($localEnv | ConvertFrom-Json -AsHashtable).GetEnumerator()) {
            if ($entry.Key -cnotmatch '^EXPO_PUBLIC_[A-Z0-9_]+$') { throw 'Review non-public .env inputs before using a separate build checkout.' }
            if ($null -eq [Environment]::GetEnvironmentVariable($entry.Key, 'Process')) {
                $savedEnvironment[$entry.Key] = $null
                [Environment]::SetEnvironmentVariable($entry.Key, $entry.Value, 'Process')
            }
        }
        Sync-ReleaseCheckout $buildRoot $head
        $root = $buildRoot
        Set-Location -LiteralPath $root
    }
    Set-AndroidStage 'storeChecks'
    $sunnyShopFlags = @()
    if ($env:SUNNY_LOCAL_QA_APK -eq '1') { $sunnyShopFlags += '--qa-apk' }
    $expoPlatform = $env:EAS_BUILD_PLATFORM
    try {
        if ($qa) { $env:EAS_BUILD_PLATFORM = $savedEnvironment.EAS_BUILD_PLATFORM }
        & node scripts/verify-shop-currency.cjs @sunnyShopFlags
    } finally { $env:EAS_BUILD_PLATFORM = $expoPlatform }
    if ($LASTEXITCODE) { throw 'Shop currency preflight failed. Build stopped.' }
    & node scripts/check-store-ads.cjs
    if ($LASTEXITCODE) { throw 'Ad configuration preflight failed.' }
    $sourceInputs = @(git ls-files --cached --others --exclude-standard | Sort-Object -Unique | ForEach-Object {
        if (Test-Path -LiteralPath $_ -PathType Leaf) {
            [ordered]@{ path = $_; sha256 = (Get-FileHash -LiteralPath $_ -Algorithm SHA256).Hash }
        }
    })
    $record = [ordered]@{
        sourceCommit = $head; sourceBranch = $branch; sourceStatus = $status; sourceInputs = $sourceInputs
        mode = $Mode; package = $config.android.package; versionName = $androidVersionName; versionCode = $VersionCode
        signerSha256 = $fingerprint; adProfile = $adProfile; testAds = $testAds; rewardMs = $(if ($qa) { 60000 } else { 7200000 })
        compilation = 'pending'; artifactVerification = 'pending'
    }
    $recordPath = Join-Path $run 'build-verification.json'
    $record | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $recordPath

    Set-AndroidStage 'patches'
    Update-AndroidAdsPatch
    Invoke-Logged 'npm.cmd' @('run', 'postinstall') (Join-Path $run 'dependency-patches.log')

    Set-AndroidStage 'snapshot'
    $stamp = Join-Path $root 'dist/picqly-android-preparation.json'
    $snapshot = Get-AndroidSnapshot
    $reason = Get-PreparationReason $snapshot $stamp
    $timing.preparation = $reason
    Set-AndroidStage 'prebuild'
    $timer = [Diagnostics.Stopwatch]::StartNew()
    if ($reason -eq 'reuse') {
        'Verified native inputs and generated files match.' | Tee-Object -FilePath (Join-Path $run prebuild.log)
    } else {
        '{"status":"pending"}' | Set-Content -LiteralPath $stamp
        Invoke-Logged "$root/node_modules/.bin/expo.cmd" @('prebuild', '--platform', 'android', '--no-install') (Join-Path $run prebuild.log)
        $updated = Get-AndroidSnapshot
        if ($updated.inputs -cne $snapshot.inputs) { throw 'Native inputs changed during Expo prebuild. Inspect the changes.' }
        $snapshot = $updated
    }
    $record.nativeGenerationSeconds = [math]::Round($timer.Elapsed.TotalSeconds, 2)
    Set-AndroidStage 'nativeChecks'
    $adAppId = $null
    foreach ($plugin in $config.plugins) {
        if ($plugin -is [array] -and $plugin[0] -eq 'react-native-google-mobile-ads') { $adAppId = $plugin[1].androidAppId }
    }
    if (-not $adAppId) { throw 'No configured Android AdMob App ID.' }
    $gradleApp = Get-Content -LiteralPath android/app/build.gradle -Raw
    if ($gradleApp -notmatch ('applicationId\s+[''"]' + [regex]::Escape($config.android.package) + '[''"]') -or
        $gradleApp -notmatch ('versionName\s+[''"]' + [regex]::Escape($androidVersionName) + '[''"]') -or
        -not (Select-String -Path android/app/src/main/AndroidManifest.xml -SimpleMatch $adAppId -Quiet)) {
        throw 'Generated Android identity, version, or AdMob App ID differs from app.json.'
    }
    if ($gradleApp -notmatch 'scripts/verify-shop-currency.cjs' -or
        -not (Select-String -LiteralPath android/gradle.properties -Pattern '^org.gradle.caching=true$' -Quiet) -or
        -not (Select-String -LiteralPath android/gradle.properties -Pattern '^org.gradle.jvmargs=-Xmx2048m -XX:MaxMetaspaceSize=768m$' -Quiet)) {
        throw 'Generated Android Shop gate or Gradle configuration is missing.'
    }
    if ($reason -ne 'reuse' -and $snapshot.installedLock) {
        @{ schema = 1; status = 'passed'; inputs = $snapshot.inputs; outputs = $snapshot.outputs } |
            ConvertTo-Json | Set-Content -LiteralPath $stamp
    }
    Set-AndroidStage 'headroom'
    $timing.beforeCompile = Wait-AndroidHeadroom $sunnySession
    $savedEnvironment.PICQLY_PREP_INPUTS = $env:PICQLY_PREP_INPUTS
    $env:PICQLY_PREP_INPUTS = $snapshot.inputs
    Set-AndroidStage 'compile'
    $tasks = @()
    if ($apk) { $tasks += ':app:assembleRelease' }
    if ($aab) { $tasks += ':app:bundleRelease' }
    $timer.Restart()
    Push-Location android
    try {
        Invoke-Logged '.\gradlew.bat' ($tasks + @(
            '--init-script', "$root/scripts/picqly-android-local.init.gradle", '--no-configuration-cache', '--console=plain',
            '--daemon', '--build-cache', "--max-workers=$($sunnySession.Workers)", '-Dorg.gradle.jvmargs=-Xmx2048m -XX:MaxMetaspaceSize=768m'
        )) (Join-Path $run gradle.log)
    } finally { Pop-Location }
    $record.compileSeconds = [math]::Round($timer.Elapsed.TotalSeconds, 2)
    $taskReport = Join-Path $run 'gradle-tasks.json'
    if (Test-Path -LiteralPath $taskReport) {
        $timing.taskOutcomes = (Get-Content -LiteralPath $taskReport -Raw | ConvertFrom-Json).outcomes
        Write-Host "Gradle task outcomes: $($timing.taskOutcomes | ConvertTo-Json -Compress)"
    }
    if (-not (Select-String -Path (Join-Path $run gradle.log) -Pattern '^BUILD SUCCESSFUL' -Quiet)) {
        throw 'Gradle did not report successful compilation.'
    }
    $record.compilation = 'passed'
    $record | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $recordPath
    Set-AndroidStage 'verifyAndExport'
    if (!$qa -and ((Invoke-CheckoutGit $root @('rev-parse','HEAD')) -cne $head -or
        (Invoke-CheckoutGit $root @('status','--porcelain=v1','--untracked-files=all')))) {
        throw 'Release checkout changed during compilation.'
    }
    & "$PSScriptRoot/verify-picqly-android.ps1" -Record $record -OutputDir $run -Apk:$apk -Aab:$aab `
        -AdAppId $adAppId -AndroidBuildTools $tools -ApkAnalyzer $analyzer -BundletoolJar $BundletoolJar
    if ($aab) {
        if ($record.artifactVerification -ne 'passed' -or -not $record.artifacts.aab) { throw 'Missing verified AAB record.' }
    }
    $timing.status = 'passed'
} finally {
    if ($mutex) { $mutex.ReleaseMutex(); $mutex.Dispose() }
    Pop-Location
    foreach ($name in $savedEnvironment.Keys) {
        [Environment]::SetEnvironmentVariable($name, $savedEnvironment[$name], 'Process')
    }
    if ($run) {
        if ($timing.status -eq 'failed') { $timing.failedStage = $timing.stage }
        Set-AndroidStage 'finished'
        $timing.totalSeconds = [Math]::Round($timing.started, 3)
        $timing.Remove('started')
        $timing | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $run 'build-timing.json')
    }
}

} finally {
    Stop-SunnyAndroidSession $sunnySession
}
