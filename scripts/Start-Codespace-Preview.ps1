[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [ValidateSet('Start', 'Status', 'Stop')]
    [string]$Action = 'Start',
    [string]$Codespace,
    [string]$Repository = 'geezlesocial/urban-staycation'
)
$ErrorActionPreference = 'Stop'
$localAppPort = 18080
$localApiPort = 54321
$remoteAppPort = 8080
$remoteApiPort = 54321

function Invoke-Gh {
    param([Parameter(Mandatory = $true)][string[]]$Arguments)
    $result = & gh @Arguments
    if ($LASTEXITCODE -ne 0) { throw "GitHub CLI failed (exit $LASTEXITCODE): $($Arguments[0])" }
    return $result
}
function Resolve-Codespace {
    if ($Codespace) { return $Codespace }
    $rows = @(Invoke-Gh @('codespace', 'list', '--repo', $Repository, '--json', 'name,state') | ConvertFrom-Json)
    $available = @($rows | Where-Object { $_.state -eq 'Available' })
    if ($available.Count -eq 1) { return [string]$available[0].name }
    if ($rows.Count -eq 1) { return [string]$rows[0].name }
    throw 'Specify -Codespace when selection is ambiguous.'
}
function Invoke-RemoteScript {
    param([Parameter(Mandatory = $true)][string]$Name, [Parameter(Mandatory = $true)][string]$Script, [string]$Mode)
    $normalizedScript = $Script.Replace("`r`n", "`n")
    $payload = [Text.Encoding]::UTF8.GetBytes($normalizedScript)
    $encoded = [Convert]::ToBase64String($payload)
    $remoteCommand = "printf '%s' '$encoded' | base64 -d | bash -s -- $Mode"
    $result = & gh codespace ssh --codespace $Name -- $remoteCommand
    if ($LASTEXITCODE -ne 0) { throw 'Remote operation failed; no container or volume was removed.' }
    return $result
}
function Test-Http200 {
    param([string]$Uri)
    $curl = Get-Command curl.exe -ErrorAction Stop
    $code = & $curl.Source --noproxy '*' --silent --output NUL --write-out '%{http_code}' --max-time 6 $Uri 2>$null
    return ($LASTEXITCODE -eq 0 -and [string]$code -eq '200')
}
function Find-Tunnel {
    $alias = "cs.$Codespace.feature-platform-foundation-admin"
    Get-CimInstance Win32_Process -Filter "Name = 'ssh.exe'" -ErrorAction SilentlyContinue |
        Where-Object {
            $_.CommandLine -and $_.CommandLine.Contains($alias) -and
            $_.CommandLine.Contains('127.0.0.1:18080:127.0.0.1:8080') -and
            $_.CommandLine.Contains('127.0.0.1:54321:127.0.0.1:54321')
        } | Select-Object -First 1
}

$Codespace = Resolve-Codespace
$state = [string](Invoke-Gh @('api', "/user/codespaces/$Codespace", '--jq', '.state') | Select-Object -First 1)
$remoteScript = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'codespace-preview.sh'))

if ($Action -eq 'Stop') {
    if ($state -eq 'Available') {
        if (-not $PSCmdlet.ShouldProcess($Codespace, 'Gracefully stop Vite and stop the existing Codespace; preserve all volumes')) { return }
        [void](Invoke-RemoteScript -Name $Codespace -Script $remoteScript -Mode 'Stop')
        $tunnel = Find-Tunnel
        if ($tunnel) { Stop-Process -Id $tunnel.ProcessId -ErrorAction SilentlyContinue }
        [void](Invoke-Gh @('codespace', 'stop', '--codespace', $Codespace))
    }
    Write-Output 'Existing Codespace stopped; no containers, images, or volumes were removed.'
    return
}
if ($Action -eq 'Status') {
    if ($state -ne 'Available') { Write-Output "Codespace state: $state"; return }
    $remoteResult = Invoke-RemoteScript -Name $Codespace -Script $remoteScript -Mode 'Status'
    if ($remoteResult) { $remoteResult | ForEach-Object { Write-Output $_ } }
    Write-Output 'Read-only status completed.'
    return
}
if ($state -eq 'Shutdown') {
    [void](Invoke-Gh @('api', '--method', 'POST', "/user/codespaces/$Codespace/start"))
    $ready = $false
    for ($i = 0; $i -lt 90; $i++) {
        Start-Sleep -Seconds 2
        $state = [string](Invoke-Gh @('api', "/user/codespaces/$Codespace", '--jq', '.state') | Select-Object -First 1)
        if ($state -eq 'Available') { $ready = $true; break }
    }
    if (-not $ready) { throw 'Existing Codespace did not start; no replacement was attempted.' }
}
if ($state -ne 'Available') { throw "Codespace state is '$state'; refusing to create or replace it." }

$remoteResult = Invoke-RemoteScript -Name $Codespace -Script $remoteScript -Mode 'Start'
if ($remoteResult) { $remoteResult | ForEach-Object { Write-Output $_ } }
[void](Invoke-Gh @('codespace', 'ports', 'visibility', '8080:private', '--codespace', $Codespace))
$config = Invoke-Gh @('codespace', 'ssh', '--codespace', $Codespace, '--config')
$hostLine = @($config | Where-Object { $_ -match '^Host\s+' } | Select-Object -First 1)
if (-not $hostLine) { throw 'Codespaces SSH config is missing its host alias.' }
$hostAlias = ($hostLine -replace '^Host\s+', '').Trim()
$configDir = Join-Path $env:LOCALAPPDATA 'MyUrbanStaycation'
New-Item -ItemType Directory -Path $configDir -Force | Out-Null
$configPath = Join-Path $configDir 'codespace-ssh.config'
Set-Content -LiteralPath $configPath -Value $config -Encoding ASCII
if (-not (Find-Tunnel)) {
    $listeners = @(Get-NetTCPConnection -State Listen -LocalPort $localAppPort,$localApiPort -ErrorAction SilentlyContinue)
    if ($listeners.Count) { throw 'A requested port is occupied by another process; it was left untouched.' }
    $ssh = (Get-Command ssh.exe -ErrorAction Stop).Source
    $stdout = Join-Path $configDir 'ssh.stdout.log'
    $stderr = Join-Path $configDir 'ssh.stderr.log'
    $sshArgumentLine = '-F "' + $configPath + '" ' + $hostAlias + ' -o BatchMode=yes -N -L 127.0.0.1:18080:127.0.0.1:8080 -L 127.0.0.1:54321:127.0.0.1:54321'
    $tunnel = Start-Process -FilePath $ssh -ArgumentList $sshArgumentLine -WindowStyle Hidden -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
}
$healthy = $false
for ($i = 0; $i -lt 30; $i++) {
    if ((Test-Http200 'http://127.0.0.1:18080/') -and
        (Test-Http200 'http://127.0.0.1:18080/auth') -and
        (Test-Http200 'http://127.0.0.1:54321/auth/v1/health')) { $healthy = $true; break }
    if ($tunnel -and $tunnel.HasExited) { break }
    Start-Sleep -Seconds 1
}
if (-not $healthy) { throw 'Loopback checks failed; no unrelated process was stopped.' }
Write-Output "Codespace: $Codespace"
Write-Output 'Application: http://127.0.0.1:18080/ (HTTP 200)'
Write-Output 'Authentication: http://127.0.0.1:18080/auth (HTTP 200)'
Write-Output 'Local Supabase Auth health: HTTP 200'
Write-Output 'SSH forwards bind only to 127.0.0.1.'
