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
