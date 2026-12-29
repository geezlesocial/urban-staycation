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
$localForwardPorts = @($localAppPort, $localApiPort)
$expectedAppForward = "127.0.0.1:$localAppPort`:127.0.0.1:$remoteAppPort"
$expectedApiForward = "127.0.0.1:$localApiPort`:127.0.0.1:$remoteApiPort"

Import-Module (Join-Path $PSScriptRoot 'CodespacePreview.Helpers.psm1') -Force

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
    $code = & $curl.Source --noproxy '*' --silent --output NUL --write-out '%{http_code}' --max-time 3 $Uri 2>$null
    return ($LASTEXITCODE -eq 0 -and [string]$code -eq '200')
}
function Find-Tunnel {
    param(
        [Parameter(Mandatory = $true)][string]$CodespaceName,
        [Parameter(Mandatory = $true)][string]$HostAlias,
        [Parameter(Mandatory = $true)][string]$SshConfigPath,
        [Parameter(Mandatory = $true)][string]$MarkerPath
    )
    $processes = @(Get-CimInstance Win32_Process -Filter "Name = 'ssh.exe'" -ErrorAction SilentlyContinue)
    $matches = @()
    foreach ($process in $processes) {
        if ($process.CommandLine -and (Test-CodespaceHelperTunnelCommandLine -CommandLine $process.CommandLine -HostAlias $HostAlias -SshConfigPath $SshConfigPath -ForwardMarkers @($expectedAppForward, $expectedApiForward))) {
            $matches += [pscustomobject]@{ ProcessId = [int]$process.ProcessId; MarkerVerified = $false; CommandLineVerified = $true }
        }
    }

    if (Test-Path -LiteralPath $MarkerPath -PathType Leaf) {
        try { $marker = Get-Content -LiteralPath $MarkerPath -Raw | ConvertFrom-Json -ErrorAction Stop }
        catch { $marker = $null }
        if ($marker) {
            $markerId = 0
            try { $markerId = [int]$marker.processId } catch { $markerId = 0 }
            $process = Get-Process -Id $markerId -ErrorAction SilentlyContinue
            if ($process -and $process.ProcessName -eq 'ssh') {
                try { $startTicks = [long]$process.StartTime.ToUniversalTime().Ticks }
                catch { $startTicks = 0L }
                if ((Test-CodespaceTunnelMarker -Marker $marker -Codespace $CodespaceName -HostAlias $HostAlias -SshConfigPath $SshConfigPath -ProcessId $markerId -ProcessStartTimeUtcTicks $startTicks -ForwardMarkers @($expectedAppForward, $expectedApiForward)) -and
                    @($matches | Where-Object ProcessId -eq $markerId).Count -eq 0) {
                    $matches += [pscustomobject]@{ ProcessId = $markerId; MarkerVerified = $true; CommandLineVerified = $false }
                }
            }
        }
    }
    return $matches
}
function Write-TunnelMarker {
    param([string]$MarkerPath, [string]$CodespaceName, [string]$HostAlias, [string]$SshConfigPath, [int]$ProcessId)
    $process = Get-Process -Id $ProcessId -ErrorAction Stop
    if ($process.ProcessName -ne 'ssh') { throw 'The forwarding process is not OpenSSH; tunnel ownership was not recorded.' }
    $startTicks = [long]$process.StartTime.ToUniversalTime().Ticks
    $marker = [ordered]@{
        schemaVersion = 1
        codespace = $CodespaceName
        hostAlias = $HostAlias
        sshConfigPath = [IO.Path]::GetFullPath($SshConfigPath)
        processId = $ProcessId
        processStartTimeUtcTicks = $startTicks
        forwardMarkers = @($expectedAppForward, $expectedApiForward)
    }
    $temporaryPath = "$MarkerPath.$PID.$([guid]::NewGuid().ToString('N')).tmp"
    try {
        [IO.File]::WriteAllText($temporaryPath, ($marker | ConvertTo-Json -Depth 4), (New-Object System.Text.UTF8Encoding($false)))
        if ([IO.File]::Exists($MarkerPath)) { [IO.File]::Replace($temporaryPath, $MarkerPath, $null) }
        else { [IO.File]::Move($temporaryPath, $MarkerPath) }
    }
    finally { Remove-Item -LiteralPath $temporaryPath -Force -ErrorAction SilentlyContinue }
}
function Remove-TunnelMarkerForProcess {
    param([string]$MarkerPath, [int]$ProcessId)
    if (-not (Test-Path -LiteralPath $MarkerPath -PathType Leaf)) { return }
    if (Get-Process -Id $ProcessId -ErrorAction SilentlyContinue) { return }
    try { $marker = Get-Content -LiteralPath $MarkerPath -Raw | ConvertFrom-Json -ErrorAction Stop }
    catch { return }
    if ([int]$marker.processId -eq $ProcessId) { Remove-Item -LiteralPath $MarkerPath -Force -ErrorAction Stop }
}
function Get-ForwardListeners {
    # Windows may report OpenSSH listener rows through either netstat or the
    # TCP table, and may leave the latter's State blank. Merge both views and
    # require exact loopback addresses, process ownership, and HTTP health.
    $netstat = (Get-Command netstat.exe -ErrorAction Stop).Source
    $lines = & $netstat -ano -p tcp
    if ($LASTEXITCODE -ne 0) { throw 'Could not inspect Windows TCP listeners safely.' }
    $netstatListeners = @(ConvertFrom-CodespaceNetstatListeners -Lines $lines -Ports $localForwardPorts)
    $tcpRows = @(Get-NetTCPConnection -LocalPort $localForwardPorts -ErrorAction SilentlyContinue)
    return ,@(Merge-CodespaceForwardListeners -NetstatListeners $netstatListeners -TcpRows $tcpRows -Ports $localForwardPorts)
}
function Stop-OwnedTunnel {
    param([Parameter(Mandatory = $true)][int]$ProcessId)
    if (Get-Process -Id $ProcessId -ErrorAction SilentlyContinue) {
        Stop-Process -Id $ProcessId -ErrorAction Stop
    }
    for ($attempt = 0; $attempt -lt 10; $attempt++) {
        if (-not (Get-Process -Id $ProcessId -ErrorAction SilentlyContinue)) { return }
        Start-Sleep -Milliseconds 250
    }
    throw 'The matching stale SSH tunnel did not exit; it was not force-terminated.'
}

$Codespace = Resolve-Codespace
$state = [string](Invoke-Gh @('api', "/user/codespaces/$Codespace", '--jq', '.state') | Select-Object -First 1)
$remoteScript = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'codespace-preview.sh'))

if ($Action -eq 'Stop') {
    if ($state -eq 'Available') {
        if (-not $PSCmdlet.ShouldProcess($Codespace, 'Gracefully stop Vite and stop the existing Codespace; preserve all volumes')) { return }
        [void](Invoke-RemoteScript -Name $Codespace -Script $remoteScript -Mode 'Stop')
        $stopConfigPath = Join-Path (Join-Path $env:LOCALAPPDATA 'MyUrbanStaycation') 'codespace-ssh.config'
        $stopMarkerPath = Join-Path (Split-Path -Parent $stopConfigPath) 'codespace-tunnel-owner.json'
        $stopConfig = Invoke-Gh @('codespace', 'ssh', '--codespace', $Codespace, '--config')
        $stopHostLine = @($stopConfig | Where-Object { $_ -match '^Host\s+' } | Select-Object -First 1)
        if ($stopHostLine) {
            $stopHostAlias = ($stopHostLine -replace '^Host\s+', '').Trim()
            $stopTunnels = @(Find-Tunnel -CodespaceName $Codespace -HostAlias $stopHostAlias -SshConfigPath $stopConfigPath -MarkerPath $stopMarkerPath)
            if ($stopTunnels.Count -gt 1) { throw 'Multiple helper-owned SSH tunnels match this Codespace; the Codespace was not stopped.' }
            if ($stopTunnels.Count -eq 1) {
                Stop-OwnedTunnel -ProcessId ([int]$stopTunnels[0].ProcessId)
                Remove-TunnelMarkerForProcess -MarkerPath $stopMarkerPath -ProcessId ([int]$stopTunnels[0].ProcessId)
            }
        }
        [void](Invoke-Gh @('codespace', 'stop', '--codespace', $Codespace))
    }
    Write-Output 'Existing Codespace stopped; no containers, images, or volumes were removed.'
    return
}
if ($Action -eq 'Status') {
    if ($state -ne 'Available') { Write-Output "Codespace state: $state"; return }
    $remoteResult = Invoke-RemoteScript -Name $Codespace -Script $remoteScript -Mode 'Status'
    if ($remoteResult) { $remoteResult | ForEach-Object { Write-Output $_ } }
    $statusConfig = Invoke-Gh @('codespace', 'ssh', '--codespace', $Codespace, '--config')
    $statusHostLine = @($statusConfig | Where-Object { $_ -match '^Host\s+' } | Select-Object -First 1)
    if (-not $statusHostLine) { throw 'Codespaces SSH config is missing its host alias; local tunnel status is unverified.' }
    $statusHostAlias = ($statusHostLine -replace '^Host\s+', '').Trim()
    $statusConfigPath = Join-Path (Join-Path $env:LOCALAPPDATA 'MyUrbanStaycation') 'codespace-ssh.config'
    $statusMarkerPath = Join-Path (Split-Path -Parent $statusConfigPath) 'codespace-tunnel-owner.json'
    $statusTunnels = @(Find-Tunnel -CodespaceName $Codespace -HostAlias $statusHostAlias -SshConfigPath $statusConfigPath -MarkerPath $statusMarkerPath)
    if ($statusTunnels.Count -ne 1) { throw 'Expected one helper-owned SSH tunnel for status; local forwarding was not changed.' }
    $statusTunnelId = [int]$statusTunnels[0].ProcessId
    if (-not (Test-CodespaceLoopbackForwardListeners -Listeners (Get-ForwardListeners) -ProcessId $statusTunnelId -Ports $localForwardPorts)) {
        throw 'Status found a stale or non-loopback tunnel; it was left untouched.'
    }
    if (-not (Test-Http200 'http://127.0.0.1:18080/') -or
        -not (Test-Http200 'http://127.0.0.1:18080/auth') -or
        -not (Test-Http200 'http://127.0.0.1:54321/auth/v1/health')) {
        throw 'Status found a failed local HTTP check; forwarding was left untouched.'
    }
    Write-Output 'Windows loopback listeners: 18080 and 54321 (owned by the matching SSH tunnel)'
    Write-Output 'Local homepage, auth route, and Auth health: HTTP 200'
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
$configDir = Join-Path $env:LOCALAPPDATA 'MyUrbanStaycation'
New-Item -ItemType Directory -Path $configDir -Force | Out-Null
$configPath = Join-Path $configDir 'codespace-ssh.config'
$markerPath = Join-Path $configDir 'codespace-tunnel-owner.json'
if ($config -is [array]) { $config = $config -join [Environment]::NewLine }
$temporaryConfigPath = "$configPath.$PID.tmp"
try {
    Set-Content -LiteralPath $temporaryConfigPath -Value $config -Encoding ASCII
    Move-Item -LiteralPath $temporaryConfigPath -Destination $configPath -Force
}
finally {
    Remove-Item -LiteralPath $temporaryConfigPath -Force -ErrorAction SilentlyContinue
}
$hostAlias = ($hostLine -replace '^Host\s+', '').Trim()
$matchingTunnels = @(Find-Tunnel -CodespaceName $Codespace -HostAlias $hostAlias -SshConfigPath $configPath -MarkerPath $markerPath)
if ($matchingTunnels.Count -gt 1) { throw 'Multiple helper-owned SSH tunnels match this Codespace; none were stopped.' }

$tunnelProcessId = $null
$startedTunnel = $false
if ($matchingTunnels.Count -eq 1) {
    $candidate = $matchingTunnels[0]
    $listeners = Get-ForwardListeners
    if (Test-CodespaceLoopbackForwardListeners -Listeners $listeners -ProcessId ([int]$candidate.ProcessId) -Ports $localForwardPorts) {
        $tunnelProcessId = [int]$candidate.ProcessId
    }
    else {
        Stop-OwnedTunnel -ProcessId ([int]$candidate.ProcessId)
        Remove-TunnelMarkerForProcess -MarkerPath $markerPath -ProcessId ([int]$candidate.ProcessId)
    }
}
if ($null -eq $tunnelProcessId) {
    $listeners = Get-ForwardListeners
    if ($listeners.Count) { throw 'A requested port is occupied by a process other than the verified helper tunnel; it was left untouched.' }
    $ssh = (Get-Command ssh.exe -ErrorAction Stop).Source
    $stdout = Join-Path $configDir 'ssh.stdout.log'
    $stderr = Join-Path $configDir 'ssh.stderr.log'
    $sshArgumentLine = '-F "' + $configPath + '" ' + $hostAlias + ' -o BatchMode=yes -o ConnectTimeout=30 -o ExitOnForwardFailure=yes -N -L ' + $expectedAppForward + ' -L ' + $expectedApiForward
    $tunnel = Start-Process -FilePath $ssh -ArgumentList $sshArgumentLine -WindowStyle Hidden -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
    $tunnelProcessId = $tunnel.Id
    $startedTunnel = $true
    try { Write-TunnelMarker -MarkerPath $markerPath -CodespaceName $Codespace -HostAlias $hostAlias -SshConfigPath $configPath -ProcessId $tunnelProcessId }
    catch {
        try { Stop-OwnedTunnel -ProcessId $tunnelProcessId }
        finally { Remove-TunnelMarkerForProcess -MarkerPath $markerPath -ProcessId $tunnelProcessId }
        throw 'Could not persist the non-secret tunnel ownership marker; the new SSH process was stopped.'
    }
}
$healthy = $false
$lastListenerSummary = 'none'
$lastHttpSummary = 'not reached'
for ($attempt = 0; $attempt -lt 45; $attempt++) {
    $process = Get-Process -Id $tunnelProcessId -ErrorAction SilentlyContinue
    if (-not $process) { break }
    $listeners = Get-ForwardListeners
    if ($listeners.Count) {
        $lastListenerSummary = (@($listeners | ForEach-Object { "$($_.LocalAddress):$($_.LocalPort) pid=$($_.OwningProcess)" }) -join '; ')
    }
    if (Test-CodespaceLoopbackForwardListeners -Listeners $listeners -ProcessId $tunnelProcessId -Ports $localForwardPorts) {
        $rootOk = Test-Http200 'http://127.0.0.1:18080/'
        $authOk = Test-Http200 'http://127.0.0.1:18080/auth'
        $apiOk = Test-Http200 'http://127.0.0.1:54321/auth/v1/health'
        $lastHttpSummary = "root=$rootOk auth=$authOk api=$apiOk"
        if ($rootOk -and $authOk -and $apiOk) { $healthy = $true; break }
    }
    Start-Sleep -Seconds 1
}
if (-not $healthy) {
    if ($startedTunnel -and (Get-Process -Id $tunnelProcessId -ErrorAction SilentlyContinue)) {
        Stop-OwnedTunnel -ProcessId $tunnelProcessId
        Remove-TunnelMarkerForProcess -MarkerPath $markerPath -ProcessId $tunnelProcessId
    }
    throw "SSH forwarding acceptance failed. Observed listeners: $lastListenerSummary. HTTP checks: $lastHttpSummary. Only the newly started helper tunnel was stopped."
}
if ($matchingTunnels.Count -eq 1 -and -not $matchingTunnels[0].MarkerVerified) {
    Write-TunnelMarker -MarkerPath $markerPath -CodespaceName $Codespace -HostAlias $hostAlias -SshConfigPath $configPath -ProcessId $tunnelProcessId
}
Write-Output "Codespace: $Codespace"
Write-Output 'Application: http://127.0.0.1:18080/ (HTTP 200)'
Write-Output 'Authentication: http://127.0.0.1:18080/auth (HTTP 200)'
Write-Output 'Local Supabase Auth health: HTTP 200'
Write-Output 'SSH forwards bind only to 127.0.0.1.'
