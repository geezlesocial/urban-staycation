Set-StrictMode -Version Latest

function Get-CmsCredentialClassification {
    [CmdletBinding()]
    param([AllowNull()][string]$Credential)

    if ([string]::IsNullOrEmpty($Credential)) {
        return [pscustomobject]@{ Valid = $false; Role = $null; Category = 'empty-credential' }
    }
    if ($Credential -ne $Credential.Trim() -or $Credential -match '\s') {
        return [pscustomobject]@{ Valid = $false; Role = $null; Category = 'credential-whitespace' }
    }

    if ($Credential.StartsWith('sb_secret_', [StringComparison]::Ordinal)) {
        $suffix = $Credential.Substring('sb_secret_'.Length)
        if ($suffix -cmatch '^[A-Za-z0-9_-]{32,}$') {
            return [pscustomobject]@{ Valid = $true; Role = 'service_role'; Category = 'modern-secret-key-format' }
        }
        return [pscustomobject]@{ Valid = $false; Role = $null; Category = 'malformed-secret-key-format' }
    }
    if ($Credential.StartsWith('sb_publishable_', [StringComparison]::Ordinal)) {
        return [pscustomobject]@{ Valid = $false; Role = 'anon'; Category = 'publishable-key-not-allowed' }
    }
    if ($Credential.StartsWith('sbp_', [StringComparison]::Ordinal)) {
        return [pscustomobject]@{ Valid = $false; Role = $null; Category = 'personal-access-token-not-allowed' }
    }

    $segments = $Credential.Split('.')
    $badSegments = @($segments | Where-Object { $_ -notmatch '^[A-Za-z0-9_-]+$' })
    if ($segments.Count -ne 3 -or $badSegments.Count -gt 0) {
        return [pscustomobject]@{ Valid = $false; Role = $null; Category = 'malformed-credential-format' }
    }

    try {
        $headerText = ConvertFrom-CmsBase64Url -Value $segments[0]
        $payloadText = ConvertFrom-CmsBase64Url -Value $segments[1]
        $header = $headerText | ConvertFrom-Json -ErrorAction Stop
        $claims = $payloadText | ConvertFrom-Json -ErrorAction Stop
        if ([string]$header.alg -ne 'HS256' -or [string]::IsNullOrWhiteSpace([string]$claims.role)) {
            return [pscustomobject]@{ Valid = $false; Role = $null; Category = 'malformed-legacy-jwt' }
        }
        $expiry = $claims.PSObject.Properties['exp']
        if ($expiry -and [long]$expiry.Value -le [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()) {
            return [pscustomobject]@{ Valid = $false; Role = [string]$claims.role; Category = 'expired-legacy-jwt' }
        }
        if ([string]$claims.role -eq 'service_role') {
            return [pscustomobject]@{ Valid = $true; Role = 'service_role'; Category = 'legacy-service-role-jwt-format' }
        }
        if ([string]$claims.role -eq 'anon') {
            return [pscustomobject]@{ Valid = $false; Role = 'anon'; Category = 'anonymous-jwt-not-allowed' }
        }
        return [pscustomobject]@{ Valid = $false; Role = [string]$claims.role; Category = 'incorrect-credential-role' }
    } catch {
        return [pscustomobject]@{ Valid = $false; Role = $null; Category = 'malformed-legacy-jwt' }
    }
}

function ConvertFrom-CmsBase64Url {
    param([Parameter(Mandatory)][string]$Value)

    $base64 = $Value.Replace('-', '+').Replace('_', '/')
    switch ($base64.Length % 4) {
        2 { $base64 += '==' }
        3 { $base64 += '=' }
        1 { throw 'invalid-base64url' }
    }
    return [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($base64))
}

function ConvertTo-CmsSecureStringText {
    param([Parameter(Mandatory)][Security.SecureString]$SecureString)

    $pointer = [IntPtr]::Zero
    try {
        $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($SecureString)
        return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    } finally {
        if ($pointer -ne [IntPtr]::Zero) {
            [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
        }
    }
}

function Set-CmsCredentialDirectoryAcl {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$Path)

    if ($env:OS -ne 'Windows_NT') {
        throw 'credential-storage-acl-unavailable'
    }
    [void][IO.Directory]::CreateDirectory($Path)

    try {
        $currentSid = [Security.Principal.WindowsIdentity]::GetCurrent().User
        $systemSid = New-Object Security.Principal.SecurityIdentifier('S-1-5-18')
        $security = New-Object Security.AccessControl.DirectorySecurity
        $security.SetAccessRuleProtection($true, $false)
        $security.SetOwner($currentSid)
        foreach ($sid in @($currentSid, $systemSid)) {
            $rule = New-Object Security.AccessControl.FileSystemAccessRule(
                $sid,
                [Security.AccessControl.FileSystemRights]::FullControl,
                ([Security.AccessControl.InheritanceFlags]::ContainerInherit -bor
                    [Security.AccessControl.InheritanceFlags]::ObjectInherit),
                [Security.AccessControl.PropagationFlags]::None,
                [Security.AccessControl.AccessControlType]::Allow
            )
            [void]$security.AddAccessRule($rule)
        }

        $directory = New-Object IO.DirectoryInfo($Path)
        $directory.SetAccessControl($security)
        Test-CmsCredentialDirectoryAcl -Path $Path | Out-Null
    } catch {
        if ($_.Exception.Message -match '^credential-storage-acl-') { throw }
        throw 'credential-storage-acl-failed'
    }
}

function Test-CmsCredentialDirectoryAcl {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$Path)

    if ($env:OS -ne 'Windows_NT') { throw 'credential-storage-acl-unavailable' }
    try {
        $directory = New-Object IO.DirectoryInfo($Path)
        if (!$directory.Exists) { throw 'credential-storage-acl-missing' }
        $actual = $directory.GetAccessControl()
        if (!$actual.AreAccessRulesProtected) { throw 'credential-storage-acl-inherited' }
        $currentSid = [Security.Principal.WindowsIdentity]::GetCurrent().User
        $systemSid = New-Object Security.Principal.SecurityIdentifier('S-1-5-18')
        $allowedSids = @($currentSid.Value, $systemSid.Value)
        $rules = $actual.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])
        foreach ($rule in $rules) {
            if ($rule.IdentityReference.Value -notin $allowedSids -or
                $rule.AccessControlType -ne [Security.AccessControl.AccessControlType]::Allow -or
                ($rule.FileSystemRights -band [Security.AccessControl.FileSystemRights]::FullControl) -ne
                    [Security.AccessControl.FileSystemRights]::FullControl) {
                throw 'credential-storage-acl-not-restricted'
            }
        }
        return $true
    } catch {
        if ($_.Exception.Message -match '^credential-storage-acl-') { throw }
        throw 'credential-storage-acl-failed'
    }
}

function Get-CmsCredentialStorePaths {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$ProjectRoot)

    $localAppData = [Environment]::GetFolderPath([Environment+SpecialFolder]::LocalApplicationData)
    if ([string]::IsNullOrWhiteSpace($localAppData)) {
        throw 'credential-localappdata-unavailable'
    }
    $secureDirectory = Join-Path $localAppData 'My Urban Staycation\Credentials'
    return [pscustomobject]@{
        Directory = $secureDirectory
        Primary = Join-Path $secureDirectory 'cms-service-key.dpapi'
        Legacy = Join-Path $ProjectRoot '.cms-service-key.dpapi'
    }
}

function Write-CmsCredentialEnvelopeAtomic {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$Path,
        [Parameter(Mandatory)][string]$Contents
    )

    $directory = Split-Path -Parent $Path
    Set-CmsCredentialDirectoryAcl -Path $directory
    $temporaryPath = Join-Path $directory ('.cms-key-' + [Guid]::NewGuid().ToString('N') + '.tmp')
    $stream = $null
    try {
        $encoding = New-Object Text.UTF8Encoding($false)
        $bytes = $encoding.GetBytes($Contents)
        $stream = [IO.File]::Open($temporaryPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
        $stream.Write($bytes, 0, $bytes.Length)
        $stream.Flush($true)
        $stream.Dispose()
        $stream = $null

        if ([IO.File]::Exists($Path)) {
            [IO.File]::Replace($temporaryPath, $Path, $null)
        } else {
            [IO.File]::Move($temporaryPath, $Path)
        }
    } finally {
        if ($stream) { $stream.Dispose() }
        if ([IO.File]::Exists($temporaryPath)) {
            Remove-Item -LiteralPath $temporaryPath -Force -ErrorAction SilentlyContinue
        }
    }
}

function Protect-CmsCredentialFile {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][Security.SecureString]$SecureCredential,
        [Parameter(Mandatory)][string]$CredentialFile,
        [Parameter(Mandatory)][string]$ExpectedProjectId,
        [Parameter(Mandatory)][string]$ExpectedHost
    )

    if ($env:OS -ne 'Windows_NT') { throw 'dpapi-unavailable' }
    $credential = ConvertTo-CmsSecureStringText -SecureString $SecureCredential
    $classification = Get-CmsCredentialClassification -Credential $credential
    if (!$classification.Valid -or $classification.Role -ne 'service_role') {
        if ($classification.Category -eq 'incorrect-credential-role') { throw 'incorrect-credential-role' }
        throw $classification.Category
    }
    if ([string]::IsNullOrWhiteSpace($ExpectedProjectId) -or [string]::IsNullOrWhiteSpace($ExpectedHost)) {
        throw 'credential-project-binding-unavailable'
    }

    $protected = ConvertFrom-SecureString -SecureString $SecureCredential -ErrorAction Stop
    $envelope = @{
        version = 1
        projectId = $ExpectedProjectId.Trim().ToLowerInvariant()
        host = $ExpectedHost.Trim().ToLowerInvariant()
        protectedCredential = $protected
    } | ConvertTo-Json -Compress

    $roundTripSecure = $null
    try {
        $roundTripSecure = ConvertTo-SecureString -String $protected -ErrorAction Stop
        $roundTrip = ConvertTo-CmsSecureStringText -SecureString $roundTripSecure
        if ($roundTrip -cne $credential) { throw 'dpapi-roundtrip-mismatch' }
        $roundTripClassification = Get-CmsCredentialClassification -Credential $roundTrip
        if (!$roundTripClassification.Valid -or $roundTripClassification.Role -ne 'service_role') {
            throw 'dpapi-roundtrip-invalid-role'
        }
    } catch {
        if ($_.Exception.Message -match '^dpapi-roundtrip-') { throw }
        throw 'dpapi-protection-failed'
    } finally {
        if ($roundTripSecure) { $roundTripSecure.Dispose() }
    }
    Write-CmsCredentialEnvelopeAtomic -Path $CredentialFile -Contents $envelope
}

function Read-CmsCredentialFile {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][string]$CredentialFile,
        [Parameter(Mandatory)][string]$ExpectedProjectId,
        [Parameter(Mandatory)][string]$ExpectedHost
    )

    if (!(Test-Path -LiteralPath $CredentialFile -PathType Leaf)) { throw 'missing-credential-file' }
    if ($env:OS -ne 'Windows_NT') { throw 'dpapi-unavailable' }

    try {
        $json = [IO.File]::ReadAllText($CredentialFile)
    } catch {
        throw 'unreadable-credential-file'
    }
    try {
        $envelope = $json | ConvertFrom-Json -ErrorAction Stop
    } catch {
        throw 'invalid-credential-envelope'
    }
    if ($null -eq $envelope -or
        !$envelope.PSObject.Properties['version'] -or
        !$envelope.PSObject.Properties['projectId'] -or
        !$envelope.PSObject.Properties['host'] -or
        !$envelope.PSObject.Properties['protectedCredential']) {
        throw 'invalid-credential-envelope'
    }
    $envelopeVersion = 0
    if (![int]::TryParse([string]$envelope.version, [ref]$envelopeVersion)) {
        throw 'invalid-credential-envelope'
    }
    if ($envelopeVersion -ne 1) { throw 'unsupported-credential-envelope-version' }
    if ([string]$envelope.projectId -cne $ExpectedProjectId.Trim().ToLowerInvariant()) {
        throw 'credential-project-mismatch'
    }
    if ([string]$envelope.host -cne $ExpectedHost.Trim().ToLowerInvariant()) {
        throw 'credential-host-mismatch'
    }
    if ([string]::IsNullOrWhiteSpace([string]$envelope.protectedCredential)) {
        throw 'invalid-credential-envelope'
    }

    $secureCredential = $null
    try {
        $secureCredential = ConvertTo-SecureString -String ([string]$envelope.protectedCredential) -ErrorAction Stop
    } catch {
        throw 'dpapi-decryption-failed'
    }
    try {
        $credential = ConvertTo-CmsSecureStringText -SecureString $secureCredential
        $classification = Get-CmsCredentialClassification -Credential $credential
        if (!$classification.Valid -or $classification.Role -ne 'service_role') {
            if ($classification.Category -eq 'incorrect-credential-role') { throw 'incorrect-credential-role' }
            throw $classification.Category
        }
        return [pscustomobject]@{
            Credential = $credential
            Role = $classification.Role
            Category = $classification.Category
        }
    } finally {
        $secureCredential.Dispose()
    }
}

function Remove-CmsCredentialFiles {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string[]]$CredentialFiles)

    $removed = 0
    foreach ($file in ($CredentialFiles | Select-Object -Unique)) {
        if (Test-Path -LiteralPath $file -PathType Leaf) {
            try {
                Remove-Item -LiteralPath $file -Force -ErrorAction Stop
                $removed++
            } catch {
                throw 'credential-removal-failed'
            }
        }
    }
    return $removed
}

Export-ModuleMember -Function @(
    'Get-CmsCredentialClassification',
    'Get-CmsCredentialStorePaths',
    'Test-CmsCredentialDirectoryAcl',
    'Protect-CmsCredentialFile',
    'Read-CmsCredentialFile',
    'Remove-CmsCredentialFiles'
)
