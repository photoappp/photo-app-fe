# Run in PowerShell 7. The signing inputs stay in C:/AndroidSigning.
[CmdletBinding()]
param(
    [ValidateSet('QA', 'APK', 'AAB', 'Both')]
    [string]$Mode = 'QA',
    [ValidateRange(1, 2100000000)][int]$VersionCode,
    [string]$BundletoolJar,
    [switch]$FirstReview
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$PSNativeCommandUseErrorActionPreference = $false

function Invoke-Logged([string]$Command, [string[]]$Arguments, [string]$Log) {
    & $Command @Arguments 2>&1 | Tee-Object -FilePath $Log
    if ($LASTEXITCODE -ne 0) { throw "Command failed (exit $LASTEXITCODE). See $Log." }
}

$root = Split-Path -Parent $PSScriptRoot
$qa = $Mode -eq 'QA'
if ($qa -and $FirstReview) { throw 'FirstReview requires APK, AAB, or Both release mode.' }
$testAds = $qa -or $FirstReview
$adProfile = if ($qa) { 'android-qa-apk' } elseif ($FirstReview) { 'android-first-review' } else { 'production' }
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
if ($FirstReview) {
    $environment.EXPO_PUBLIC_ADMOB_ANDROID_BANNER_ID = ''
    $environment.EXPO_PUBLIC_ADMOB_ANDROID_REWARDED_ID = ''
}
Push-Location $root
try {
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
    $sdk = $env:ANDROID_HOME
    if (-not $sdk) { throw 'Set ANDROID_HOME to the installed Android SDK.' }
    $tools = Join-Path $sdk 'build-tools/36.0.0'
    $analyzer = Join-Path $sdk 'cmdline-tools/latest/bin/apkanalyzer.bat'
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

    & node scripts/check-store-ads.cjs
    if ($LASTEXITCODE -ne 0) { throw 'Ad configuration preflight failed.' }

    $runKind = if ($FirstReview) { 'first-review-' + $Mode.ToLowerInvariant() } else { $Mode.ToLowerInvariant() }
    $run = (New-Item -ItemType Directory -Path ("dist/picqly-android-local-{0}-{1}" -f
        $runKind, [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ'))).FullName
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

    Invoke-Logged 'npm.cmd' @('run', 'postinstall') (Join-Path $run 'dependency-patches.log')

    $timer = [Diagnostics.Stopwatch]::StartNew()
    Invoke-Logged "$root/node_modules/.bin/expo.cmd" @('prebuild', '--platform', 'android', '--no-install') (Join-Path $run prebuild.log)
    $record.nativeGenerationSeconds = [math]::Round($timer.Elapsed.TotalSeconds, 2)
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
    $tasks = @()
    if ($apk) { $tasks += ':app:assembleRelease' }
    if ($aab) { $tasks += ':app:bundleRelease' }
    $minify = (-not $qa).ToString().ToLowerInvariant()
    $timer.Restart()
    Push-Location android
    try {
        Invoke-Logged '.\gradlew.bat' ($tasks + @(
            '--init-script', "$PSScriptRoot/picqly-android-local.init.gradle", '--no-configuration-cache', '--console=plain',
            '-Dorg.gradle.jvmargs=-Xmx2048m -XX:MaxMetaspaceSize=768m',
            "-Pandroid.enableMinifyInReleaseBuilds=$minify", "-Pandroid.enableShrinkResourcesInReleaseBuilds=$minify"
        )) (Join-Path $run gradle.log)
    } finally { Pop-Location }
    $record.compileSeconds = [math]::Round($timer.Elapsed.TotalSeconds, 2)
    if (-not (Select-String -Path (Join-Path $run gradle.log) -Pattern '^BUILD SUCCESSFUL' -Quiet)) {
        throw 'Gradle did not report successful compilation.'
    }
    $record.compilation = 'passed'
    $record | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $recordPath
    & "$PSScriptRoot/verify-picqly-android.ps1" -Record $record -OutputDir $run -Apk:$apk -Aab:$aab `
        -AdAppId $adAppId -AndroidBuildTools $tools -ApkAnalyzer $analyzer -BundletoolJar $BundletoolJar
    if ($aab) {
        if ($record.artifactVerification -ne 'passed' -or -not $record.artifacts.aab) { throw 'Missing verified AAB record.' }
        & node (Join-Path $PSScriptRoot 'advance-release-version.cjs') android picqly $androidVersionName $VersionCode (Join-Path $run 'next-version.json') $record.artifacts.aab.sha256
        if ($LASTEXITCODE -ne 0) { throw 'AAB is retained and verified, but the next version was not advanced.' }
    }
} finally {
    Pop-Location
    foreach ($name in $savedEnvironment.Keys) {
        [Environment]::SetEnvironmentVariable($name, $savedEnvironment[$name], 'Process')
    }
}
