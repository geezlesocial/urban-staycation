$ErrorActionPreference = 'Stop'
$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$modulePath = Join-Path $scriptRoot 'CodespacePreview.Helpers.psm1'
$launcherPath = Join-Path $scriptRoot 'Start-Codespace-Preview.ps1'
$remotePath = Join-Path $scriptRoot 'codespace-preview.sh'
Import-Module $modulePath -Force

function Assert-Result {
    param([bool]$Condition, [string]$Message)
    if (-not $Condition) { throw $Message }
}

$good = @(
    [pscustomobject]@{ LocalPort = 18080; LocalAddress = '127.0.0.1'; OwningProcess = 4100 },
    [pscustomobject]@{ LocalPort = 54321; LocalAddress = '127.0.0.1'; OwningProcess = 4100 }
)
# Get-NetTCPConnection can leave State empty for OpenSSH loopback listeners.
# Exercise the netstat parser against normal, wildcard, and non-listening rows.
$netstatRows = @(
    'TCP 127.0.0.1:18080 0.0.0.0:0 LISTENING 4100',
    'TCP 127.0.0.1:54321 0.0.0.0:0 LISTENING 4100',
    'TCP 0.0.0.0:54321 0.0.0.0:0 LISTENING 4101',
    'TCP 127.0.0.1:18080 127.0.0.1:50000 ESTABLISHED 4100',
    'TCP 127.0.0.1:60000 0.0.0.0:0 LISTENING 4100'
)
$parsedListeners = @(ConvertFrom-CodespaceNetstatListeners -Lines $netstatRows -Ports @(18080, 54321))
Assert-Result ($parsedListeners.Count -eq 3) 'Windows netstat listener parsing missed or admitted a row.'
Assert-Result (Test-CodespaceLoopbackForwardListeners -Listeners @($parsedListeners | Where-Object OwningProcess -eq 4100) -ProcessId 4100 -Ports @(18080, 54321)) 'Expected loopback listeners were not recognized among unrelated rows.'
Assert-Result (-not (Test-CodespaceLoopbackForwardListeners -Listeners $parsedListeners -ProcessId 4100 -Ports @(18080, 54321))) 'A wildcard listener conflict was not rejected.'
Assert-Result (-not (Test-CodespaceLoopbackForwardListeners -Listeners $parsedListeners -ProcessId 4101 -Ports @(18080, 54321))) 'A wildcard listener was accepted as the helper tunnel.'
Assert-Result (Test-CodespaceLoopbackForwardListeners -Listeners $good -ProcessId 4100 -Ports @(18080, 54321)) 'Valid dual loopback tunnel was rejected.'
Assert-Result (-not (Test-CodespaceLoopbackForwardListeners -Listeners @() -ProcessId 4100 -Ports @(18080, 54321))) 'An empty listener set was accepted.'
Assert-Result (-not (Test-CodespaceLoopbackForwardListeners -Listeners $null -ProcessId 4100 -Ports @(18080, 54321))) 'A null listener set was accepted.'
Assert-Result (-not (Test-CodespaceLoopbackForwardListeners -Listeners @($good[0]) -ProcessId 4100 -Ports @(18080, 54321))) 'A stale tunnel missing the API listener was accepted.'
$wrongOwner = @($good[0], [pscustomobject]@{ LocalPort = 54321; LocalAddress = '127.0.0.1'; OwningProcess = 4101 })
Assert-Result (-not (Test-CodespaceLoopbackForwardListeners -Listeners $wrongOwner -ProcessId 4100 -Ports @(18080, 54321))) 'A listener owned by another process was accepted.'
$wildcard = @($good[0], [pscustomobject]@{ LocalPort = 54321; LocalAddress = '0.0.0.0'; OwningProcess = 4100 })
Assert-Result (-not (Test-CodespaceLoopbackForwardListeners -Listeners $wildcard -ProcessId 4100 -Ports @(18080, 54321))) 'A non-loopback listener was accepted.'
$duplicate = @($good + [pscustomobject]@{ LocalPort = 18080; LocalAddress = '127.0.0.1'; OwningProcess = 4101 })
Assert-Result (-not (Test-CodespaceLoopbackForwardListeners -Listeners $duplicate -ProcessId 4100 -Ports @(18080, 54321))) 'A conflicting listener was accepted.'
$configPath = 'C:\Users\Test\AppData\Local\MyUrbanStaycation\codespace-ssh.config'
$alias = 'cs.potential-orbit.feature-platform-foundation-admin'
$appForward = '127.0.0.1:18080:127.0.0.1:8080'
$apiForward = '127.0.0.1:54321:127.0.0.1:54321'
$staleCommand = 'ssh.exe -F "' + $configPath + '" ' + $alias + ' -N -L ' + $appForward + ' -L ' + $apiForward
Assert-Result (Test-CodespaceHelperTunnelCommandLine -CommandLine $staleCommand -HostAlias $alias -SshConfigPath $configPath -ForwardMarkers @('127.0.0.1:18080:127.0.0.1:8080', '127.0.0.1:54321:127.0.0.1:54321')) 'A stale helper tunnel with one surviving forward was not identified.'
Assert-Result (-not (Test-CodespaceHelperTunnelCommandLine -CommandLine $staleCommand -HostAlias 'cs.other' -SshConfigPath $configPath -ForwardMarkers @('127.0.0.1:18080:127.0.0.1:8080', '127.0.0.1:54321:127.0.0.1:54321'))) 'An unrelated Codespace tunnel was identified as owned.'
Assert-Result (-not (Test-CodespaceHelperTunnelCommandLine -CommandLine $staleCommand -HostAlias $alias -SshConfigPath 'C:\other\ssh.config' -ForwardMarkers @('127.0.0.1:18080:127.0.0.1:8080', '127.0.0.1:54321:127.0.0.1:54321'))) 'A tunnel with a different config path was identified as owned.'
Assert-Result (-not (Test-CodespaceHelperTunnelCommandLine -CommandLine ('ssh.exe -F "' + $configPath + '" ' + $alias + ' -N -L ' + $appForward) -HostAlias $alias -SshConfigPath $configPath -ForwardMarkers @($appForward, $apiForward))) 'A partial or unrelated one-forward SSH process was identified as the helper tunnel.'
$marker = [pscustomobject]@{
    schemaVersion = 1
    codespace = 'potential-orbit-jj6rvwqjpvj4f4rg'
    hostAlias = $alias
    sshConfigPath = $configPath
    processId = 4100
    processStartTimeUtcTicks = 638000000000000000L
    forwardMarkers = @('127.0.0.1:18080:127.0.0.1:8080', '127.0.0.1:54321:127.0.0.1:54321')
}
$forwards = @('127.0.0.1:18080:127.0.0.1:8080', '127.0.0.1:54321:127.0.0.1:54321')
Assert-Result (Test-CodespaceTunnelMarker -Marker $marker -Codespace $marker.codespace -HostAlias $alias -SshConfigPath $configPath -ProcessId 4100 -ProcessStartTimeUtcTicks 638000000000000000L -ForwardMarkers $forwards) 'A current, exact helper tunnel marker was rejected.'
Assert-Result (-not (Test-CodespaceTunnelMarker -Marker $marker -Codespace 'different-codespace' -HostAlias $alias -SshConfigPath $configPath -ProcessId 4100 -ProcessStartTimeUtcTicks 638000000000000000L -ForwardMarkers $forwards)) 'A marker for another Codespace was accepted.'
Assert-Result (-not (Test-CodespaceTunnelMarker -Marker $marker -Codespace $marker.codespace -HostAlias $alias -SshConfigPath $configPath -ProcessId 4100 -ProcessStartTimeUtcTicks 638000000000000001L -ForwardMarkers $forwards)) 'A reused PID with a different process start time was accepted.'
$incompleteMarker = [pscustomobject]@{ schemaVersion = 1; codespace = $marker.codespace; hostAlias = $alias; sshConfigPath = $configPath; processId = 4100; processStartTimeUtcTicks = 638000000000000000L; forwardMarkers = @($forwards[0]) }
Assert-Result (-not (Test-CodespaceTunnelMarker -Marker $incompleteMarker -Codespace $marker.codespace -HostAlias $alias -SshConfigPath $configPath -ProcessId 4100 -ProcessStartTimeUtcTicks 638000000000000000L -ForwardMarkers $forwards)) 'An incomplete tunnel marker was accepted.'

$markerDirectory = Join-Path ([IO.Path]::GetTempPath()) ('urban-tunnel-marker-test-' + [guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($markerDirectory)
$markerFile = Join-Path $markerDirectory 'codespace-tunnel-owner.json'
try {
    Write-CodespaceTunnelMarkerAtomic -Path $markerFile -Marker $marker
    $firstWrite = Get-Content -LiteralPath $markerFile -Raw | ConvertFrom-Json
    Assert-Result (Test-CodespaceTunnelMarker -Marker $firstWrite -Codespace $marker.codespace -HostAlias $alias -SshConfigPath $configPath -ProcessId 4100 -ProcessStartTimeUtcTicks 638000000000000000L -ForwardMarkers $forwards) 'A newly created atomic marker failed ownership validation.'

    $staleMarker = [pscustomobject]@{
        schemaVersion = 1
        codespace = $marker.codespace
        hostAlias = $alias
        sshConfigPath = $configPath
        processId = 4099
        processStartTimeUtcTicks = 637999999999999999L
        forwardMarkers = $forwards
    }
    [IO.File]::WriteAllText($markerFile, ($staleMarker | ConvertTo-Json -Depth 4), (New-Object System.Text.UTF8Encoding($false)))
    Write-CodespaceTunnelMarkerAtomic -Path $markerFile -Marker $marker
    $replacedMarker = Get-Content -LiteralPath $markerFile -Raw | ConvertFrom-Json
    Assert-Result (Test-CodespaceTunnelMarker -Marker $replacedMarker -Codespace $marker.codespace -HostAlias $alias -SshConfigPath $configPath -ProcessId 4100 -ProcessStartTimeUtcTicks 638000000000000000L -ForwardMarkers $forwards) 'A stale existing marker was not atomically replaced with the current owner.'
    Assert-Result (-not (Test-CodespaceTunnelMarker -Marker $replacedMarker -Codespace $marker.codespace -HostAlias $alias -SshConfigPath $configPath -ProcessId 4099 -ProcessStartTimeUtcTicks 637999999999999999L -ForwardMarkers $forwards)) 'Replacing a stale marker retained its old process identity.'
    Assert-Result (@([IO.Directory]::GetFiles($markerDirectory)).Count -eq 1) 'Atomic marker replacement left temporary or backup artifacts.'
}
finally {
    if ([IO.File]::Exists($markerFile)) { [IO.File]::Delete($markerFile) }
    [IO.Directory]::Delete($markerDirectory, $false)
}

$tcpRows = @(
    [pscustomobject]@{ LocalAddress = '127.0.0.1'; LocalPort = 54321; RemoteAddress = '0.0.0.0'; RemotePort = 0; State = ''; OwningProcess = 4100 },
    [pscustomobject]@{ LocalAddress = '127.0.0.1'; LocalPort = 18080; RemoteAddress = '0.0.0.0'; RemotePort = 0; State = 'Closed'; OwningProcess = 4100 },
    [pscustomobject]@{ LocalAddress = '127.0.0.1'; LocalPort = 18080; RemoteAddress = '127.0.0.1'; RemotePort = 50000; State = 'Established'; OwningProcess = 4100 },
    [pscustomobject]@{ LocalAddress = '0.0.0.0'; LocalPort = 54321; RemoteAddress = '0.0.0.0'; RemotePort = 0; State = ''; OwningProcess = 4101 }
)
$mergedListeners = @(Merge-CodespaceForwardListeners -NetstatListeners @($good[0]) -TcpRows $tcpRows -Ports @(18080, 54321))
Assert-Result ($mergedListeners.Count -eq 3) 'TCP table fallback failed to merge blank-state/Closed rows or admitted a connected/wildcard row.'
Assert-Result (Test-CodespaceLoopbackForwardListeners -Listeners @($mergedListeners | Where-Object OwningProcess -eq 4100) -ProcessId 4100 -Ports @(18080, 54321)) 'Merged listener evidence did not accept both exact loopback forwards.'
$listenRow = [pscustomobject]@{ LocalAddress = '127.0.0.1'; LocalPort = 54321; RemoteAddress = '0.0.0.0'; RemotePort = 0; State = 'Listen'; OwningProcess = 4100 }
$listenMerged = @(Merge-CodespaceForwardListeners -NetstatListeners @() -TcpRows @($listenRow) -Ports @(54321))
Assert-Result ($listenMerged.Count -eq 1) 'A normal TCP table Listen row was not recognized.'

$tokens = $null
$parseErrors = $null
[void][System.Management.Automation.Language.Parser]::ParseFile($launcherPath, [ref]$tokens, [ref]$parseErrors)
Assert-Result ($parseErrors.Count -eq 0) 'Codespace PowerShell launcher has parser errors.'
$launcher = Get-Content -LiteralPath $launcherPath -Raw
Assert-Result ($launcher.Contains('ExitOnForwardFailure=yes')) 'SSH does not fail atomically when either forward cannot bind.'
Assert-Result ($launcher.Contains('ConnectTimeout=30')) 'SSH connection setup has no explicit timeout.'
Assert-Result ($launcher.Contains('Test-CodespaceLoopbackForwardListeners')) 'Launcher does not verify both loopback listeners.'
Assert-Result ($launcher.Contains('Stop-OwnedTunnel')) 'Launcher does not scope stale tunnel cleanup to its matching process.'
Assert-Result ($launcher.Contains('codespace-tunnel-owner.json')) 'Launcher does not persist non-secret process ownership for future stale-tunnel detection.'
Assert-Result ($launcher.Contains('Write-TunnelMarker')) 'Launcher does not atomically persist the validated tunnel identity.'
Assert-Result ($launcher.Contains('Write-CodespaceTunnelMarkerAtomic')) 'Launcher does not use the tested Windows PowerShell-compatible atomic marker writer.'
Assert-Result ($launcher.Contains('Merge-CodespaceForwardListeners')) 'Launcher does not reconcile netstat and TCP-table listener evidence.'
Assert-Result ($launcher.Contains('$rootOk -and $authOk -and $apiOk')) 'Listener ownership is not followed by all three HTTP health checks.'

$remote = Get-Content -LiteralPath $remotePath -Raw
Assert-Result ($remote.Contains('docker info --format')) 'Remote helper lacks a Docker daemon readiness probe.'
Assert-Result ($remote.Contains('seq 1 12')) 'Docker daemon readiness retry is not bounded as expected.'
Assert-Result ($remote.Contains('is_transient_docker_error')) 'Remote helper does not classify retries as transient-only.'
Assert-Result ($remote.Contains('inspect_existing_container')) 'Remote helper does not bound container inspection retries.'
Assert-Result ($remote.Contains('start_existing_container')) 'Remote helper lacks bounded transient container-start retries.'

Write-Output 'Codespace preview checks passed: listener ownership/bindings, stale API-tunnel detection, PowerShell syntax, atomic SSH forwarding option, and bounded Docker retries.'
