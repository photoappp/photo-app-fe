# Read-only structural and byte-match gate. Does not prove R8 compatibility,
# same-build provenance, signing, runtime behavior, or Play registration.
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$AabPath,
    [Parameter(Mandatory = $true)][string]$MappingPath
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Get-StreamSha256([System.IO.Stream]$Stream) {
    $algorithm = [System.Security.Cryptography.SHA256]::Create()
    try {
        return ([BitConverter]::ToString($algorithm.ComputeHash($Stream))).Replace('-', '').ToLowerInvariant()
    } finally { $algorithm.Dispose() }
}

$aabStream = $null
$mapStream = $null
$archive = $null
try {
    $aab = Get-Item -LiteralPath $AabPath
    $mapping = Get-Item -LiteralPath $MappingPath
    if ($aab.PSIsContainer -or $mapping.PSIsContainer) { throw 'Expected two files.' }
    if ($aab.Extension -ine '.aab') { throw 'AabPath must identify an AAB.' }
    if ($aab.Length -eq 0 -or $mapping.Length -eq 0) { throw 'AAB or mapping is empty.' }
    if ($aab.FullName -eq $mapping.FullName) { throw 'AAB and mapping must be distinct files.' }

    Add-Type -AssemblyName System.IO.Compression
    # Permit readers only while verifying so inputs cannot change between checks.
    $aabStream = [IO.File]::Open($aab.FullName, 'Open', 'Read', 'Read')
    $mapStream = [IO.File]::Open($mapping.FullName, 'Open', 'Read', 'Read')
    $archive = [IO.Compression.ZipArchive]::new($aabStream, [IO.Compression.ZipArchiveMode]::Read, $true)
    if (@($archive.Entries | Where-Object { $_.FullName -ceq 'base/manifest/AndroidManifest.xml' }).Count -ne 1) {
        throw 'AAB must contain exactly one base manifest.'
    }
    $entryName = 'BUNDLE-METADATA/com.android.tools.build.obfuscation/proguard.map'
    $entries = @($archive.Entries | Where-Object { $_.FullName -ceq $entryName })
    if ($entries.Count -ne 1) { throw 'AAB must contain exactly one R8/ProGuard mapping entry.' }
    $entry = $entries[0]
    if ($entry.Length -eq 0 -or $entry.Length -ne $mapping.Length) {
        throw 'Embedded mapping is empty or differs in length from the supplied mapping.'
    }
    $entryStream = $entry.Open()
    try { $embeddedHash = Get-StreamSha256 $entryStream } finally { $entryStream.Dispose() }
    $mappingHash = Get-StreamSha256 $mapStream
    if ($embeddedHash -cne $mappingHash) { throw 'Embedded and supplied mapping SHA-256 mismatch.' }

    $mapStream.Position = 0
    $utf8 = [Text.UTF8Encoding]::new($false, $true)
    $reader = [IO.StreamReader]::new($mapStream, $utf8, $true, 4096, $true)
    $hasClassMapping = $false
    try {
        while ($null -ne ($line = $reader.ReadLine())) {
            if ($line -match '^\S+ -> \S+:$') { $hasClassMapping = $true }
        }
    } finally { $reader.Dispose() }
    if (-not $hasClassMapping) { throw 'Mapping has no class mapping record; empty/comment-only placeholders are rejected.' }

    $aabStream.Position = 0
    $aabHash = Get-StreamSha256 $aabStream
    [pscustomobject]@{
        Check = 'aab-mapping-structure-and-byte-match'
        Status = 'passed'
        AabPath = $aab.FullName
        AabSha256 = $aabHash
        MappingPath = $mapping.FullName
        MappingSha256 = $mappingHash
        EmbeddedEntry = $entryName
        MappingBytes = $entry.Length
        CheckedAtUtc = [DateTime]::UtcNow.ToString('o')
        Scope = 'Structure and byte equality only; wrapper must verify build provenance and remaining release checks.'
    } | ConvertTo-Json -Compress
} catch {
    [Console]::Error.WriteLine('AAB mapping gate FAILED: ' + $_.Exception.Message)
    exit 1
} finally {
    if ($null -ne $archive) { $archive.Dispose() }
    if ($null -ne $mapStream) { $mapStream.Dispose() }
    if ($null -ne $aabStream) { $aabStream.Dispose() }
}
