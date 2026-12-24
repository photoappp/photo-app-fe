[CmdletBinding()]
param(
    [Parameter(Mandatory)][System.Collections.IDictionary]$Record,
    [Parameter(Mandatory)][string]$OutputDir,
    [Parameter(Mandatory)][string]$AdAppId,
    [Parameter(Mandatory)][string]$AndroidBuildTools,
    [Parameter(Mandatory)][string]$ApkAnalyzer,
    [string]$BundletoolJar,
    [switch]$Apk,
    [switch]$Aab
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$qa = $Record.mode -eq 'QA'

function Read-Tool([string]$Command, [string[]]$Arguments, [string]$LogName) {
    $lines = & $Command @Arguments 2>&1
    $code = $LASTEXITCODE
    $lines | Set-Content -LiteralPath (Join-Path $OutputDir $LogName)
    if ($code -ne 0) { throw "Artifact check failed (exit $code). See $LogName." }
    return $lines -join "`n"
}

function Assert-Manifest([xml]$Manifest, [switch]$Base) {
    $android = 'http://schemas.android.com/apk/res/android'
    $attributes = [System.Xml.XmlNamespaceManager]::new($Manifest.NameTable)
    $attributes.AddNamespace('android', $android)
    if (-not $Manifest.SelectSingleNode("/manifest/uses-permission[@android:name='com.android.vending.BILLING']", $attributes) -or
        -not $Manifest.SelectSingleNode("/manifest/application/meta-data[@android:name='com.google.android.play.billingclient.version' and @android:value='9.2.1']", $attributes)) {
        throw 'Missing PicQly Pro billing permission or unexpected Play Billing version.'
    }
    $required = $Manifest.SelectNodes("/manifest/uses-feature[not(@android:required='false')]", $attributes)
    if ($required.Count) {
        throw ('Unexpected mandatory hardware features: ' + (($required | ForEach-Object {
            $_.GetAttribute('name', $android)
        }) -join ', '))
    }
    if (-not $Base) { return }
    $sdk = $Manifest.SelectSingleNode('/manifest/uses-sdk')
    $application = $Manifest.SelectSingleNode('/manifest/application')
    if ($Manifest.DocumentElement.GetAttribute('package') -cne $Record.package -or
        $Manifest.DocumentElement.GetAttribute('versionName', $android) -cne $Record.versionName -or
        $Manifest.DocumentElement.GetAttribute('versionCode', $android) -ne [string]$Record.versionCode -or
        [int]$sdk.GetAttribute('targetSdkVersion', $android) -lt 36 -or
        $application.GetAttribute('debuggable', $android) -eq 'true') {
        throw 'Unexpected packaged application identity, version, target SDK or debug flag.'
    }
    $adMetadata = $Manifest.SelectSingleNode(
        "/manifest/application/meta-data[@android:name='com.google.android.gms.ads.APPLICATION_ID']", $attributes)
    if (-not $adMetadata -or $adMetadata.GetAttribute('value', $android) -cne $AdAppId) {
        throw 'The packaged AdMob App ID does not match the requested ad profile.'
    }
    $features = @('android.hardware.screen.portrait', 'android.hardware.wifi')
    foreach ($feature in $features) {
        if (-not $Manifest.SelectSingleNode("/manifest/uses-feature[@android:name='$feature' and @android:required='false']", $attributes)) {
            throw "The packaged app must mark $feature optional."
        }
    }
    return [int]$sdk.GetAttribute('targetSdkVersion', $android)
}

function Get-Bytes($Entry) {
    $stream = $Entry.Open()
    $memory = [System.IO.MemoryStream]::new()
    try {
        $stream.CopyTo($memory)
        return ,$memory.ToArray()
    } finally {
        $memory.Dispose()
        $stream.Dispose()
    }
}

function Assert-Payload($Zip, [string[]]$UmpClasses) {
    $abiCounts = [ordered]@{}
    $missingConsent = $UmpClasses
    $missingRecords = @('Lexpo/modules/kotlin/records/Field;', 'Lexpo/modules/sqlite/OpenDatabaseOptions;')
    $proProduct = $false
    foreach ($entry in $Zip.Entries) {
        if ($entry.FullName -match '^(?:[^/]+/)?lib/(arm64-v8a|armeabi-v7a|x86_64|x86)/[^/]+\.so$') {
            $abi = $Matches[1]
            $abiCounts[$abi] = 1 + [int]$abiCounts[$abi]
            if ($abi -in 'arm64-v8a', 'x86_64') {
                $elf = Get-Bytes $entry
                if ($elf.Length -lt 64 -or [BitConverter]::ToUInt32($elf, 0) -ne 0x464C457F -or
                    $elf[4] -ne 2 -or $elf[5] -ne 1) { throw "Unexpected ELF format in $($entry.FullName)." }
                $offset = [BitConverter]::ToUInt64($elf, 32)
                $size = [BitConverter]::ToUInt16($elf, 54)
                $count = [BitConverter]::ToUInt16($elf, 56)
                if ($size -lt 56 -or -not $count -or ($offset + $size * $count) -gt $elf.Length) {
                    throw "Invalid ELF program header table in $($entry.FullName)."
                }
                $loads = 0
                for ($i = 0; $i -lt $count; $i++) {
                    $header = [int]($offset + $size * $i)
                    if ([BitConverter]::ToUInt32($elf, $header) -eq 1) {
                        $loads++
                        if ([BitConverter]::ToUInt64($elf, $header + 48) -lt 16384) {
                            throw "ELF PT_LOAD is not 16 KiB aligned in $($entry.FullName)."
                        }
                    }
                }
                if (-not $loads) { throw "No ELF PT_LOAD in $($entry.FullName)." }
            }
        } elseif ($entry.FullName -match '^(?:[^/]+/dex/)?classes\d*\.dex$') {
            $dex = [Text.Encoding]::ASCII.GetString((Get-Bytes $entry))
            $missingConsent = @($missingConsent | Where-Object { !$dex.Contains($_) })
            $missingRecords = @($missingRecords | Where-Object { !$dex.Contains($_) })
            if ($dex.Contains('picqly_pro_lifetime')) { $proProduct = $true }
        }
    }
    foreach ($abi in 'arm64-v8a', 'armeabi-v7a', 'x86_64', 'x86') {
        if (-not $abiCounts[$abi]) { throw "Required ABI missing: $abi" }
    }
    $bundle = $Zip.GetEntry('assets/index.android.bundle') ?? $Zip.GetEntry('base/assets/index.android.bundle')
    if (!$bundle) { throw 'Missing Android JavaScript bundle.' }
    if ($missingConsent.Count) { throw "Missing packaged UMP evidence: $missingConsent" }
    if ($missingRecords.Count) { throw "Missing Expo record metadata types: $missingRecords" }
    if (-not $proProduct) { throw 'Missing PicQly Pro native product ID.' }
    $jsBundle = [Text.Encoding]::ASCII.GetString((Get-Bytes $bundle))
    $hasQaGrant = $jsBundle.Contains('earnedLocationUnlockedUntil.androidQaApk')
    if ($hasQaGrant -ne $qa) { throw 'Android bundle has the wrong reward profile.' }
    $liveUnits = @([regex]::Matches($jsBundle, 'ca-app-pub-(?!3940256099942544/)[0-9]{16}/[0-9]{10}') |
        ForEach-Object { $_.Value } | Sort-Object -Unique)
    if ($qa) {
        if ($liveUnits.Count) { throw 'QA bundle contains production ad units.' }
    } elseif ($liveUnits.Count -ne 2 -or
        $env:EXPO_PUBLIC_ADMOB_ANDROID_BANNER_ID -eq $env:EXPO_PUBLIC_ADMOB_ANDROID_REWARDED_ID -or
        $liveUnits -cnotcontains $env:EXPO_PUBLIC_ADMOB_ANDROID_BANNER_ID -or
        $liveUnits -cnotcontains $env:EXPO_PUBLIC_ADMOB_ANDROID_REWARDED_ID) {
        throw 'Android bundle must contain the configured live banner and rewarded ad units.'
    }
    if ($Record.testAds -and (
        -not $jsBundle.Contains('ca-app-pub-3940256099942544') -or
        -not $jsBundle.Contains('6300978111') -or -not $jsBundle.Contains('5224354917'))) {
        throw 'The Android bundle is missing the official test ad unit markers.'
    }
    return $abiCounts
}

function Read-R8Metrics($Zip) {
    $entry = $Zip.GetEntry('BUNDLE-METADATA/com.android.tools/r8.json')
    if (-not $entry) { throw 'Missing AAB R8 metadata.' }
    $r8 = [Text.Encoding]::UTF8.GetString((Get-Bytes $entry)) | ConvertFrom-Json
    $metrics = [ordered]@{
        dexBytes = ($Zip.Entries | Where-Object FullName -Match '^[^/]+/dex/classes\d*\.dex$' | Measure-Object Length -Sum).Sum
    }
    foreach ($category in 'Optimization','Shrinking','Obfuscation') {
        $flag = if ($category -eq 'Optimization') { 'isOptimizationsEnabled' } else { "is${category}Enabled" }
        $excluded = $r8.stats."no${category}Percentage"
        if ($r8.options.$flag -isnot [bool] -or !$r8.options.$flag -or
            $excluded -isnot [ValueType] -or $excluded -is [bool] -or $excluded -lt 0 -or $excluded -gt 100) {
            throw "Disabled or invalid R8 $category metadata ($excluded)."
        }
        $metrics["${category}Percent"] = [math]::Round(100.0 - $excluded, 2)
    }
    return $metrics
}

$artifacts = [ordered]@{}
$timer = [Diagnostics.Stopwatch]::StartNew()
$copyTimer = [Diagnostics.Stopwatch]::new()
function Copy-AndroidExport([string]$LiteralPath, [string]$Destination) {
    $copyTimer.Start()
    try { Copy-Item -LiteralPath $LiteralPath -Destination $Destination }
    finally { $copyTimer.Stop() }
}
$mapping = 'android/app/build/outputs/mapping/release/mapping.txt'
$archivedMapping = Join-Path $OutputDir 'mapping.txt'
$baseName = 'PicQlyV' + $Record.versionName.Replace('.', '')
if ($qa) { $baseName += '-QA' }
$sourceMap = 'android/app/build/generated/sourcemaps/react/release/index.android.bundle.map'
if (-not (Test-Path -LiteralPath $sourceMap -PathType Leaf)) { throw 'Missing matching Hermes source map.' }
$savedSourceMap = Join-Path $OutputDir 'index.android.bundle.map'
Copy-AndroidExport -LiteralPath $sourceMap -Destination $savedSourceMap
$Record.hermesSourceMapSha256 = (Get-FileHash -LiteralPath $savedSourceMap -Algorithm SHA256).Hash
$symbols = 'android/app/build/outputs/native-debug-symbols/release/native-debug-symbols.zip'
if (Test-Path -LiteralPath $symbols -PathType Leaf) {
    $savedSymbols = Join-Path $OutputDir 'native-debug-symbols.zip'
    Copy-AndroidExport -LiteralPath $symbols -Destination $savedSymbols
    $Record.nativeDebugSymbolsSha256 = (Get-FileHash -LiteralPath $savedSymbols -Algorithm SHA256).Hash
}
$configuration = 'android/app/build/outputs/mapping/release/configuration.txt'
if (!(Select-String -LiteralPath $configuration -SimpleMatch 'proguard-android-optimize.txt' -Quiet) -or
    (Select-String -LiteralPath $configuration -Pattern '^\s*-(dontoptimize|dontshrink|dontobfuscate)\b' -Quiet)) {
    throw 'Unexpected merged R8 rules for the release variant.'
}
Copy-AndroidExport -LiteralPath $configuration -Destination (Join-Path $OutputDir 'configuration.txt')
if (-not (Select-String -LiteralPath $mapping -Pattern '^\S+ -> \S+:$' -Quiet)) {
    throw 'The release mapping is missing class records.'
}
Copy-AndroidExport -LiteralPath $mapping -Destination $archivedMapping
$Record.mappingSha256 = (Get-FileHash -LiteralPath $archivedMapping -Algorithm SHA256).Hash
# R8 can inline the two UMP calls into the RN bridge and remove the facade.
# Require the mapped bridge and consent type in DEX, plus proof of the call sites.
$bridge = 'io.invertase.googlemobileads.ReactNativeGoogleMobileAdsConsentModule'
$facade = 'com.google.android.ump.UserMessagingPlatform'
$info = 'com.google.android.ump.ConsentInformation'
$mapped = @{}
$inBridge = $false
$getInfo = $showForm = $false
foreach ($line in [IO.File]::ReadLines($archivedMapping)) {
    if ($line.StartsWith(' ')) {
        if ($inBridge) {
            if ($line.Contains("$facade.getConsentInformation(")) { $getInfo = $true }
            if ($line.Contains("$facade.loadAndShowConsentFormIfRequired(")) { $showForm = $true }
        }
    } elseif (!$line.StartsWith('#')) {
        $inBridge = $line.StartsWith("$bridge -> ")
        if ($inBridge -or $line.StartsWith("$info -> ") -or $line.StartsWith("$facade -> ")) {
            $from, $to = $line.TrimEnd(':') -split ' -> '
            $mapped[$from] = $to
        }
    }
}
$required = @($bridge, $info)
if ($mapped[$facade] -like 'R8$$REMOVED$$CLASS*') {
    if (!$getInfo -or !$showForm) { throw 'Missing inlined UMP consent calls in the RN bridge.' }
    $Record.umpEvidence = 'inlined consent information and form calls'
} else {
    $required += $facade
    $Record.umpEvidence = 'retained UMP facade'
}
$umpClasses = foreach ($name in $required) {
    if (!$mapped[$name]) { throw "Missing UMP mapping for $name" }
    'L' + $mapped[$name].Replace('.', '/') + ';'
}

foreach ($format in 'apk', 'aab') {
    if (($format -eq 'apk' -and -not $Apk) -or ($format -eq 'aab' -and -not $Aab)) { continue }
    $native = if ($format -eq 'apk') {
        'android/app/build/outputs/apk/release/app-release.apk'
    } else {
        'android/app/build/outputs/bundle/release/app-release.aab'
    }
    $native = (Resolve-Path -LiteralPath $native).Path
    $zip = [System.IO.Compression.ZipFile]::OpenRead($native)
    try {
        if ($format -eq 'apk') {
            $signing = Read-Tool "$AndroidBuildTools/apksigner.bat" @('verify', '--verbose', '--print-certs', $native) 'apk-signing.log'
            $certificate = [regex]::Match($signing, 'Signer #1 certificate SHA-256 digest:\s*([0-9a-f]+)', 'IgnoreCase').Groups[1].Value
            $null = Read-Tool "$AndroidBuildTools/zipalign.exe" @('-c', '-P', '16', '4', $native) 'apk-alignment.log'
            $manifest = Read-Tool $ApkAnalyzer @('manifest', 'print', $native) 'apk-manifest.xml'
            $target = Assert-Manifest ([xml]$manifest) -Base
        } else {
            $null = Read-Tool java @('-jar', $BundletoolJar, 'validate', "--bundle=$native") 'aab-structure.log'
            $alignment = Read-Tool java @('-jar', $BundletoolJar, 'dump', 'config', "--bundle=$native") 'aab-config.log'
            if ($alignment -notmatch 'PAGE_ALIGNMENT_16K') { throw 'The AAB does not request 16 KiB page alignment.' }
            $certificateInfo = Read-Tool keytool @('-printcert', '-jarfile', $native) 'aab-certificate.log'
            $certificate = [regex]::Match($certificateInfo, 'SHA256:\s*([0-9a-f:]+)', 'IgnoreCase').Groups[1].Value.Replace(':', '')
            # Jarsigner strict mode reports the expected self-signed upload certificate as bit 4.
            $signature = & jarsigner -verify -verbose -certs -strict $native 2>&1
            $exit = $LASTEXITCODE
            $signature | Set-Content -LiteralPath (Join-Path $OutputDir 'aab-signing.log')
            if ($exit -notin 0, 4 -or $signature -match 'unsigned entries|not yet valid|has expired|disabled algorithm' -or
                ($exit -eq 4 -and -not ($signature -match 'self-signed|unable to find valid certification path'))) {
                throw 'AAB signature or signed-entry coverage did not pass. See aab-signing.log.'
            }
            foreach ($item in $zip.Entries) {
                if ($item.FullName -match '^([^/]+)/manifest/AndroidManifest\.xml$') {
                    $module = $Matches[1]
                    $manifest = Read-Tool java @('-jar', $BundletoolJar, 'dump', 'manifest', "--bundle=$native", "--module=$module") "aab-$module-manifest.xml"
                    if ($module -eq 'base') { $target = Assert-Manifest ([xml]$manifest) -Base }
                    else { Assert-Manifest ([xml]$manifest) }
                }
            }
            & "$PSScriptRoot/verify-aab-mapping.ps1" -AabPath $native -MappingPath $archivedMapping
            $Record.r8 = Read-R8Metrics $zip
        }
        if ($certificate -ine $Record.signerSha256) { throw "Unexpected $format signer certificate." }
        $abiCounts = Assert-Payload $zip $umpClasses
    } finally { $zip.Dispose() }
    $destination = Join-Path $OutputDir "$baseName.$format"
    Copy-AndroidExport -LiteralPath $native -Destination $destination
    [IO.File]::SetLastWriteTimeUtc($destination, [DateTime]::UtcNow)
    $exported = Get-Item -LiteralPath $destination
    $sha256 = (Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash
    if ($sha256 -ne (Get-FileHash -LiteralPath $native -Algorithm SHA256).Hash -or
        [math]::Abs(([DateTime]::UtcNow - $exported.LastWriteTimeUtc).TotalMinutes) -gt 2) {
        throw 'Artifact export hash or timestamp did not pass.'
    }
    $artifacts[$format] = [ordered]@{
        file = $exported.Name; sha256 = $sha256; exportedUtc = $exported.LastWriteTimeUtc.ToString('o')
        targetSdk = $target; abiLibraryCounts = $abiCounts; umpPackaged = $true; testAdMarkersVerified = $Record.testAds
    }
}
$Record.artifacts = $artifacts
$Record.artifactVerification = 'passed'
$Record.exportCopySeconds = [math]::Round($copyTimer.Elapsed.TotalSeconds, 3)
$Record.verificationAndExportSeconds = [math]::Round($timer.Elapsed.TotalSeconds, 2)
$Record | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath (Join-Path $OutputDir 'build-verification.json')
Write-Output "Verified Android artifacts: $OutputDir"
