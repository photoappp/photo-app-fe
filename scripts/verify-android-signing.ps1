[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$ApplicationId,

    [Parameter(Mandatory = $true)]
    [string]$KeyFileName,

    [Parameter(Mandatory = $true)]
    [string]$PropertiesFileName,

    [Parameter(Mandatory = $true)]
    [string]$ExpectedSha256,

    [Parameter(Mandatory = $true)]
    [string]$ExpectedStoreFileValue,

    [Parameter(Mandatory = $true)]
    [string]$ExpectedKeyAlias,

    [string]$SigningRoot = 'C:\AndroidSigning',

    [string]$CertificateFileName = 'upload_certificate.pem',

    [string]$KeytoolPath = 'keytool'
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Normalize-Fingerprint {
    param([Parameter(Mandatory = $true)][string]$Value)

    $normalized = ($Value -replace '[^0-9A-Fa-f]', '').ToUpperInvariant()
    if ($normalized.Length -ne 64) {
        throw 'Expected SHA-256 must contain exactly 64 hexadecimal characters.'
    }
    return $normalized
}

function Require-ExactFile {
    param([Parameter(Mandatory = $true)][string]$Path)

    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        throw "Required signing file is missing: $Path"
    }
    return [System.IO.Path]::GetFullPath($Path)
}

function Read-PropertiesFile {
    param([Parameter(Mandatory = $true)][string]$Path)

    $properties = @{}
    foreach ($line in Get-Content -LiteralPath $Path) {
        $trimmed = $line.Trim()
        if ($trimmed.Length -eq 0 -or $trimmed.StartsWith('#') -or $trimmed.StartsWith('!')) {
            continue
        }

        $separator = $trimmed.IndexOf('=')
        if ($separator -lt 1) {
            throw "Invalid properties entry in $Path"
        }

        $name = $trimmed.Substring(0, $separator).Trim()
        $value = $trimmed.Substring($separator + 1).Trim()
        if ($properties.ContainsKey($name)) {
            throw "Duplicate properties key: $name"
        }
        $properties[$name] = $value
    }
    return $properties
}

function Get-Sha256FromKeytoolOutput {
    param([Parameter(Mandatory = $true)][string]$Output)

    $match = [regex]::Match($Output, 'SHA256\s*:\s*([0-9A-Fa-f:]{64,95})')
    if (-not $match.Success) {
        throw 'keytool output did not contain a SHA-256 fingerprint.'
    }
    return Normalize-Fingerprint $match.Groups[1].Value
}

$rootPath = [System.IO.Path]::GetFullPath($SigningRoot).TrimEnd('\', '/')
$applicationPath = [System.IO.Path]::GetFullPath((Join-Path $rootPath $ApplicationId))
$expectedPrefix = $rootPath + [System.IO.Path]::DirectorySeparatorChar
if (-not $applicationPath.StartsWith($expectedPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw 'Resolved application signing directory escapes the configured signing root.'
}
if ([System.IO.Directory]::GetParent($applicationPath).FullName.TrimEnd('\', '/') -ne $rootPath) {
    throw 'Application signing directory must be a direct child of the signing root.'
}

$keyPath = Require-ExactFile (Join-Path $applicationPath $KeyFileName)
$propertiesPath = Require-ExactFile (Join-Path $applicationPath $PropertiesFileName)
$certificatePath = Require-ExactFile (Join-Path $applicationPath $CertificateFileName)
$expectedFingerprint = Normalize-Fingerprint $ExpectedSha256

$properties = Read-PropertiesFile $propertiesPath
foreach ($requiredName in @('storeFile', 'storePassword', 'keyPassword', 'keyAlias')) {
    if (-not $properties.ContainsKey($requiredName) -or [string]::IsNullOrWhiteSpace($properties[$requiredName])) {
        throw "Required properties value is missing: $requiredName"
    }
}

$configuredStore = ($properties['storeFile'] -replace '\\\\', '\').Replace('\', '/')
$expectedStore = ($ExpectedStoreFileValue -replace '\\\\', '\').Replace('\', '/')
if (-not $configuredStore.Equals($expectedStore, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw 'storeFile does not match the explicitly allowed value.'
}

$keytoolCommand = Get-Command $KeytoolPath -ErrorAction Stop
if ($properties['keyAlias'] -cne $ExpectedKeyAlias) {
    throw 'Configured key alias does not match the independently expected alias.'
}
$secretSuffix = [Guid]::NewGuid().ToString('N')
$storeEnvName = 'MOBILE_SIGNING_STORE_' + $secretSuffix
$keyEnvName = 'MOBILE_SIGNING_KEY_' + $secretSuffix
try {
    [Environment]::SetEnvironmentVariable($storeEnvName, $properties['storePassword'], 'Process')
    [Environment]::SetEnvironmentVariable($keyEnvName, $properties['keyPassword'], 'Process')
    $keyOutput = & $keytoolCommand.Source -list -v -keystore $keyPath -alias $ExpectedKeyAlias -storepass:env $storeEnvName 2>&1
    if ($LASTEXITCODE -ne 0) {
        throw 'keytool could not read the selected keystore and alias.'
    }
    $keyFingerprint = Get-Sha256FromKeytoolOutput ($keyOutput -join [Environment]::NewLine)
    if ($keyFingerprint -ne $expectedFingerprint) {
        throw 'Keystore certificate fingerprint does not match the expected SHA-256.'
    }
    # Exercise the existing private key without changing the keystore.
    # Capture and discard the public CSR; never export or submit it.
    $csrOutput = & $keytoolCommand.Source -certreq -keystore $keyPath -alias $ExpectedKeyAlias -storepass:env $storeEnvName -keypass:env $keyEnvName 2>&1
    if ($LASTEXITCODE -ne 0 -or ($csrOutput -join [Environment]::NewLine) -notmatch '-----BEGIN (NEW )?CERTIFICATE REQUEST-----') {
        throw 'Existing private-key signing capability could not be verified.'
    }
} finally {
    [Environment]::SetEnvironmentVariable($storeEnvName, $null, 'Process')
    [Environment]::SetEnvironmentVariable($keyEnvName, $null, 'Process')
    $csrOutput = $null
    $properties['storePassword'] = $null
    $properties['keyPassword'] = $null
}
$certificateOutput = & $keytoolCommand.Source -printcert -file $certificatePath 2>&1
if ($LASTEXITCODE -ne 0) {
    throw 'keytool could not read the upload certificate PEM.'
}
$certificateFingerprint = Get-Sha256FromKeytoolOutput ($certificateOutput -join [Environment]::NewLine)
if ($certificateFingerprint -ne $expectedFingerprint) {
    throw 'PEM certificate fingerprint does not match the expected SHA-256.'
}

[pscustomobject]@{
    Status = 'source-credential-checks-passed'
    CertificateMatch = 'passed'
    PrivateKeySigningCapability = 'passed'
    ExpectedAliasMatch = 'passed'
    CertificateValidity = 'not-verified'
    EffectiveBuildSigningConfiguration = 'not-verified'
    ArtifactSignature = 'not-verified'
    Scope = 'Expected alias, keystore/PEM certificate identity and existing private-key CSR signing only; not release readiness.'
    ApplicationId = $ApplicationId
    KeyAlias = $properties['keyAlias']
    Sha256 = $expectedFingerprint
    SigningDirectory = $applicationPath
}
