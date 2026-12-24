function Resolve-PicQlyAndroidSdk([string]$Root, [string]$HostSdk) {
    # AGP 8.12 reads repository2 through v3. Never rewrite Android Studio's SDK.
    $local = Join-Path $Root 'dist/android-sdk-agp8'
    $unsupported = 'repository2/(?:0[4-9]|[1-9]\d)'
    $platform = 'platforms/android-36/package.xml'
    if (!(Test-Path -LiteralPath $local)) {
        $metadata = Join-Path $HostSdk $platform
        if ((Test-Path -LiteralPath $metadata) -and
            !(Select-String -LiteralPath $metadata -Pattern $unsupported -Quiet)) {
            return $HostSdk
        }
    }
    foreach ($package in @('platforms/android-36', 'build-tools/36.0.0', 'build-tools/35.0.0',
                           'ndk/27.1.12297006', 'cmake/3.22.1', 'platform-tools')) {
        $metadata = Join-Path $local "$package/package.xml"
        if (!(Test-Path -LiteralPath $metadata) -or
            (Select-String -LiteralPath $metadata -Pattern $unsupported -Quiet)) {
            throw "Missing or incompatible $metadata. See README 'Windows local Android builds' for SDK setup."
        }
    }
    return $local
}

function Assert-AndroidHostAvailable {
    # Windows-wide snapshot, without recording command lines or inspecting other projects.
    $active = @(Get-CimInstance Win32_Process -Filter "Name='java.exe' OR Name='javaw.exe' OR Name='ninja.exe'" -ErrorAction Stop |
        Where-Object { $_.Name -eq 'ninja.exe' -or $_.CommandLine -match 'org\.gradle\.(wrapper\.GradleWrapperMain|launcher\.GradleMain)\b|-jar\s+"?[^"]*gradle-wrapper\.jar\b' })
    if ($active.Count) { throw "Gradle or Ninja is already running (PID $($active.ProcessId -join ', ')). Wait for it to finish before starting PicQly." }
}

function Enter-AndroidBuild {
    $mutex = [Threading.Mutex]::new($false, 'Global\SunnyInnovationLab.AndroidBuild')
    $owned = $false
    try {
        try { $owned = $mutex.WaitOne(0) }
        catch [Threading.AbandonedMutexException] {
            $owned = $true
            Write-Warning 'The previous Android build owner exited. Checking for surviving build processes.'
        }
        if (-not $owned) { throw 'Another Android build holds the host lock. Wait for it to finish.' }
        Assert-AndroidHostAvailable
        return $mutex
    } catch {
        if ($owned) { $mutex.ReleaseMutex() }
        $mutex.Dispose()
        throw
    }
}

function Get-AndroidBuildRoot([string]$Source, [bool]$QA) {
    # Keep this machine's existing CMake paths, including across version bumps.
    if (!$QA -and $Source -eq 'C:\dev\photo-app-fe') { return 'C:\dev\pql45' }
    return $Source
}

function Invoke-CheckoutGit([string]$Repo, [string[]]$Arguments) {
    $output = & git -C $Repo @Arguments
    if ($LASTEXITCODE) { throw "Build checkout check failed: git $($Arguments[0]) in $Repo." }
    return $output
}

function Assert-ReleaseCheckout([string]$Repo) {
    if (!(Test-Path -LiteralPath "$Repo/.git" -PathType Container) -or
        ((Get-Item -LiteralPath $Repo).Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        (Invoke-CheckoutGit $Repo @('rev-parse','--show-toplevel')).Replace('/', '\') -ne $Repo -or
        (Invoke-CheckoutGit $Repo @('remote','get-url','origin')) -cne 'https://github.com/photoappp/photo-app-fe.git' -or
        (Invoke-CheckoutGit $Repo @('branch','--show-current')) -cne 'main' -or
        (Invoke-CheckoutGit $Repo @('status','--porcelain=v1','--untracked-files=all'))) {
        throw "Expected an existing clean PicQly main checkout at $Repo. A new checkout requires a cold native build."
    }
}

function Sync-ReleaseCheckout([string]$Repo, [string]$Commit) {
    Assert-ReleaseCheckout $Repo
    if (!(Test-Path "$Repo/node_modules/.package-lock.json") -or
        (Get-ChildItem -LiteralPath $Repo -Force -File -Filter '.env*' | Where-Object Name -ne '.env.example')) {
        throw "Check installed dependencies and remove conflicting local environment overrides from the build checkout before use: $Repo."
    }
    if ((Invoke-CheckoutGit $Repo @('rev-parse','HEAD')) -cne $Commit) {
        Invoke-CheckoutGit $Repo @('fetch','--no-tags','origin','refs/heads/main:refs/remotes/origin/main')
        if ((Invoke-CheckoutGit $Repo @('rev-parse','origin/main')) -cne $Commit) { throw 'Remote main changed. Review the release commit.' }
        Invoke-CheckoutGit $Repo @('merge-base','--is-ancestor','HEAD',$Commit)
        if (Invoke-CheckoutGit $Repo @('diff','--name-only','HEAD',$Commit,'--','package-lock.json','.npmrc')) {
            throw "Dependency inputs changed. Prepare locked dependencies for $Commit in $Repo first. Native recompilation may be required."
        }
        Invoke-CheckoutGit $Repo @('merge','--ff-only','--no-overwrite-ignore',$Commit)
        Assert-ReleaseCheckout $Repo
    }
    if ((Invoke-CheckoutGit $Repo @('rev-parse','HEAD')) -cne $Commit -or
        (Invoke-CheckoutGit $Repo @('rev-parse','origin/main')) -cne $Commit) { throw 'Unexpected release checkout revision.' }
}

function Wait-AndroidHeadroom([hashtable]$Session, [int]$TimeoutSeconds = 60) {
    $watch = [Diagnostics.Stopwatch]::StartNew()
    do {
        Assert-AndroidHostAvailable
        $os = Get-CimInstance Win32_OperatingSystem -ErrorAction Stop
        $free = [Math]::Min([long]$os.FreePhysicalMemory, [long]$os.FreeVirtualMemory) * 1KB
        if ($free -ge 4GB) { break }
        if ($watch.Elapsed.TotalSeconds -ge $TimeoutSeconds) { throw 'Less than 4 GiB memory available. Free memory before starting Gradle.' }
        Write-Warning 'Waiting for at least 4 GiB physical and virtual memory before starting Android work.'
        Start-Sleep -Seconds 5
    } while ($true)
    if ($free -lt 6GB -or ((Test-Path 'android/gradle.properties' -PathType Leaf) -and
        (Select-String -LiteralPath 'android/gradle.properties' -Pattern '^\s*org\.gradle\.workers\.max\s*[=:]\s*1\s*$' -Quiet))) {
        $Session.Workers = 1
        $env:CMAKE_BUILD_PARALLEL_LEVEL = '1'
    }
    return @{ availableMiB = [int]($free / 1MB); workers = $Session.Workers; waitedSeconds = [Math]::Round($watch.Elapsed.TotalSeconds, 2) }
}

function Get-AndroidCachePlan {
    [CmdletBinding()]
    param([string]$Root)
    $missing = @(foreach ($abi in 'armeabi-v7a','arm64-v8a','x86','x86_64') {
        $dirs = Get-ChildItem -Path "$Root/android/app/.cxx/RelWithDebInfo/*/$abi/CMakeCache.txt" -File -ErrorAction SilentlyContinue
        $ready = foreach ($cache in $dirs) {
            $dir = $cache.DirectoryName
            $expected = 'CMAKE_CACHEFILE_DIR:INTERNAL=' + $dir.Replace('\','/')
            if ((Get-Content -LiteralPath $cache.FullName) -contains $expected -and
                (Test-Path "$dir/build.ninja") -and (Test-Path "$dir/.ninja_log") -and
                (Get-ChildItem -LiteralPath $dir -Recurse -File -Filter '*.o' | Select-Object -First 1)) { $true; break }
        }
        if (!$ready) { $abi }
    })
    $history = Test-Path "$Root/android/.gradle" -PathType Container
    Write-Host "Android build checkout: $Root"
    if ($missing.Count -or !$history) {
        Write-Warning "Native recompilation possible. Gradle history present: $history. Missing C++ intermediates: $($missing -join ', ')."
    }
    return @{ root = $Root; missingAbis = $missing; gradleHistory = $history; diskFreeMiB = [int]([IO.DriveInfo]::new([IO.Path]::GetPathRoot($Root)).AvailableFreeSpace / 1MB) }
}

function Update-AndroidAdsPatch {
    # The first 16.3.3 patch covered Kotlin only. Complete that exact split
    # state without reinstalling native dependencies. Full postinstall still runs.
    $patch = 'patches/react-native-google-mobile-ads+16.3.3.patch'
    $file = 'node_modules/react-native-google-mobile-ads/android/app-json.gradle'
    if (!(Test-Path $patch) -or !(Test-Path $file)) { return }
    & git apply --check "--include=$file" $patch 2>$null
    if ($LASTEXITCODE) { return }
    & git apply --reverse --check "--exclude=$file" $patch 2>$null
    if ($LASTEXITCODE -eq 0) {
        Write-Host 'Completing the Kotlin-only AdMob patch with the Gradle configuration change.'
        Invoke-CheckoutGit '.' @('apply',"--include=$file",$patch)
    }
}

function Get-AndroidSnapshot {
    $raw = & node scripts/android-preparation.cjs
    if ($LASTEXITCODE -ne 0) { throw 'Could not inspect native preparation inputs.' }
    $snapshot = $raw | ConvertFrom-Json
    if ($snapshot.inputs -cnotmatch '^[a-f0-9]{64}$' -or $snapshot.outputs -cnotmatch '^[a-f0-9]{64}$') {
        throw 'Incomplete native preparation inputs.'
    }
    return $snapshot
}

function Get-PreparationReason($Snapshot, [string]$Stamp) {
    if (-not $Snapshot.installedLock) { return 'no-installed-lock' }
    if (-not (Test-Path -LiteralPath $Stamp -PathType Leaf)) { return 'first-run' }
    try { $previous = Get-Content -LiteralPath $Stamp -Raw | ConvertFrom-Json -AsHashtable }
    catch { Write-Warning 'Invalid native preparation stamp.'; return 'invalid-stamp' }
    if ($previous -isnot [Collections.IDictionary] -or $previous['schema'] -ne 1 -or $previous['status'] -cne 'passed') { return 'incomplete' }
    if ($previous['inputs'] -cne $Snapshot.inputs) { return 'inputs-changed' }
    if ($previous['outputs'] -cne $Snapshot.outputs) { return 'outputs-changed' }
    return 'reuse'
}

function Set-AndroidStage([string]$Name) {
    $now = $clock.Elapsed.TotalSeconds
    if ($timing.stage) { $timing.seconds[$timing.stage] = [Math]::Round($now - $timing.started, 3) }
    $timing.stage = $Name
    $timing.started = $now
}
