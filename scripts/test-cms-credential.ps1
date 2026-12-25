[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') {
    throw 'This test requires Windows user-scoped DPAPI.'
}

$modulePath = Join-Path (Split-Path -Parent $PSScriptRoot) 'scripts\CmsCredential.psm1'
Import-Module -Name $modulePath -Force
$projectId = 'rxxghbklppwbvnirzfzr'
$hostName = "$projectId.supabase.co"
$localAppData = [Environment]::GetFolderPath([Environment+SpecialFolder]::LocalApplicationData)
$testDirectory = Join-Path $localAppData ('My Urban Staycation\CredentialTests\' + [Guid]::NewGuid().ToString('N'))
$credentialFile = Join-Path $testDirectory 'synthetic-credential.dpapi'
$runnerFile = Join-Path $testDirectory 'fresh-process.ps1'
$checks = 0

function Assert-Test {
    param([bool]$Condition, [string]$Name)
    if (!$Condition) { throw "Credential test failed: $Name" }
    $script:checks++
}

function ConvertTo-TestBase64Url {
    param([string]$Value)
    return [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($Value)).TrimEnd('=').Replace('+', '-').Replace('/', '_')
}

try {
    [void][IO.Directory]::CreateDirectory($testDirectory)
    $syntheticSecret = 'sb_secret_' + ('Z' * 40)
    $legacyHeader = ConvertTo-TestBase64Url -Value '{"alg":"HS256","typ":"JWT"}'
    $legacyPayload = ConvertTo-TestBase64Url -Value '{"role":"service_role","iat":1798243200}'
    $syntheticLegacyServiceRole = "$legacyHeader.$legacyPayload.c3ludGhldGlj"
    $anonymousPayload = ConvertTo-TestBase64Url -Value '{"role":"anon","iat":1798243200}'
    $syntheticAnonymous = "$legacyHeader.$anonymousPayload.c3ludGhldGlj"
    $wrongRolePayload = ConvertTo-TestBase64Url -Value '{"role":"authenticated","iat":1798243200}'
    $syntheticWrongRole = "$legacyHeader.$wrongRolePayload.c3ludGhldGlj"

    Assert-Test ((Get-CmsCredentialClassification $syntheticSecret).Category -eq 'modern-secret-key-format') 'modern secret format accepted'
    Assert-Test ((Get-CmsCredentialClassification $syntheticLegacyServiceRole).Category -eq 'legacy-service-role-jwt-format') 'legacy service-role format accepted'
    Assert-Test ((Get-CmsCredentialClassification 'sb_publishable_synthetic').Category -eq 'publishable-key-not-allowed') 'publishable key rejected'
    Assert-Test ((Get-CmsCredentialClassification 'sbp_fc_synthetic').Category -eq 'personal-access-token-not-allowed') 'Supabase personal access token rejected'
    Assert-Test ((Get-CmsCredentialClassification $syntheticAnonymous).Category -eq 'anonymous-jwt-not-allowed') 'anonymous JWT rejected'
    Assert-Test ((Get-CmsCredentialClassification $syntheticWrongRole).Category -eq 'incorrect-credential-role') 'non-service JWT role rejected'
    Assert-Test ((Get-CmsCredentialClassification 'sb_secret_short').Category -eq 'malformed-secret-key-format') 'short secret rejected'
    Assert-Test ((Get-CmsCredentialClassification "$syntheticSecret`n").Category -eq 'credential-whitespace') 'surrounding whitespace rejected'
    Assert-Test ((Get-CmsCredentialClassification 'personal-token-synthetic').Category -eq 'malformed-credential-format') 'unrecognized token rejected'
    Assert-Test ((Get-CmsCredentialClassification 'synthetic-database-password').Category -eq 'malformed-credential-format') 'database password rejected'

    $secure = ConvertTo-SecureString -String $syntheticSecret -AsPlainText -Force
    try {
        Protect-CmsCredentialFile -SecureCredential $secure -CredentialFile $credentialFile `
            -ExpectedProjectId $projectId -ExpectedHost $hostName
    } finally {
        $secure.Dispose()
    }
    Assert-Test (Test-Path -LiteralPath $credentialFile -PathType Leaf) 'encrypted envelope created'
    Assert-Test (Test-CmsCredentialDirectoryAcl -Path $testDirectory) 'credential directory ACL restricted to current user and SYSTEM'

    $stored = Read-CmsCredentialFile -CredentialFile $credentialFile -ExpectedProjectId $projectId -ExpectedHost $hostName
    Assert-Test ($stored.Credential -ceq $syntheticSecret -and $stored.Role -eq 'service_role') 'DPAPI round-trip exact'

    $bytesBefore = [Convert]::ToBase64String([IO.File]::ReadAllBytes($credentialFile))
    $invalidSecure = ConvertTo-SecureString -String 'sb_publishable_synthetic' -AsPlainText -Force
    try {
        try {
            Protect-CmsCredentialFile -SecureCredential $invalidSecure -CredentialFile $credentialFile `
                -ExpectedProjectId $projectId -ExpectedHost $hostName
            throw 'Expected invalid type rejection.'
        } catch {
            Assert-Test ($_.Exception.Message -match 'publishable-key-not-allowed') 'invalid replacement rejected before write'
        }
    } finally {
        $invalidSecure.Dispose()
    }
    $bytesAfter = [Convert]::ToBase64String([IO.File]::ReadAllBytes($credentialFile))
    Assert-Test ($bytesBefore -ceq $bytesAfter) 'previous valid envelope preserved after invalid replacement'

    try {
        Read-CmsCredentialFile -CredentialFile $credentialFile -ExpectedProjectId 'differentprojectref' -ExpectedHost $hostName | Out-Null
        throw 'Expected project binding mismatch.'
    } catch {
        Assert-Test ($_.Exception.Message -match 'credential-project-mismatch') 'project mismatch rejected'
    }
    try {
        Read-CmsCredentialFile -CredentialFile $credentialFile -ExpectedProjectId $projectId -ExpectedHost 'different.supabase.co' | Out-Null
        throw 'Expected host binding mismatch.'
    } catch {
        Assert-Test ($_.Exception.Message -match 'credential-host-mismatch') 'host mismatch rejected'
    }

    @'
param([string]$ModulePath, [string]$CredentialFile, [string]$ExpectedProjectId, [string]$ExpectedHost)
$ErrorActionPreference = 'Stop'
Import-Module -Name $ModulePath -Force
try {
    $value = Read-CmsCredentialFile -CredentialFile $CredentialFile -ExpectedProjectId $ExpectedProjectId -ExpectedHost $ExpectedHost
    if ($value.Role -ne 'service_role' -or $value.Category -ne 'modern-secret-key-format') { exit 6 }
    Write-Output 'fresh-process-dpapi=passed;role=service_role'
    exit 0
} catch {
    Write-Output 'fresh-process-dpapi=failed;category=redacted'
    exit 7
}
'@ | Set-Content -LiteralPath $runnerFile -Encoding UTF8

    $powershell = Join-Path $PSHOME 'powershell.exe'
    $childOutput = & $powershell -NoProfile -ExecutionPolicy Bypass -File $runnerFile `
        -ModulePath $modulePath -CredentialFile $credentialFile -ExpectedProjectId $projectId -ExpectedHost $hostName
    $childExit = $LASTEXITCODE
    Assert-Test ($childExit -eq 0 -and ($childOutput -join "`n") -match 'fresh-process-dpapi=passed;role=service_role') 'fresh PowerShell process DPAPI load'

    $removed = Remove-CmsCredentialFiles -CredentialFiles @($credentialFile)
    Assert-Test ($removed -eq 1 -and !(Test-Path -LiteralPath $credentialFile)) 'credential container removal'
    Write-Output "CMS credential tests passed: $checks checks, Windows DPAPI, synthetic values only. Remote Supabase authentication was not tested."
} finally {
    Remove-Item -LiteralPath $testDirectory -Recurse -Force -ErrorAction SilentlyContinue
}
