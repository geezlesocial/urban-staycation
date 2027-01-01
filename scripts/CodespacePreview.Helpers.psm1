function Test-CodespaceLoopbackForwardListeners {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][AllowNull()][AllowEmptyCollection()][object[]]$Listeners,
        [Parameter(Mandatory = $true)][int]$ProcessId,
        [Parameter(Mandatory = $true)][int[]]$Ports
    )

    if ($Ports.Count -eq 0) { return $false }
    foreach ($port in $Ports) {
        $onPort = @($Listeners | Where-Object { [int]$_.LocalPort -eq $port })
        $ownedLoopback = @($onPort | Where-Object {
            [string]$_.LocalAddress -eq '127.0.0.1' -and [int]$_.OwningProcess -eq $ProcessId
        })
        if ($onPort.Count -ne 1 -or $ownedLoopback.Count -ne 1) { return $false }
    }
    return $true
}

function Test-CodespaceHelperTunnelCommandLine {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][string]$CommandLine,
        [Parameter(Mandatory = $true)][string]$HostAlias,
        [Parameter(Mandatory = $true)][string]$SshConfigPath,
        [Parameter(Mandatory = $true)][string[]]$ForwardMarkers
    )

    if ($CommandLine.IndexOf($HostAlias, [StringComparison]::OrdinalIgnoreCase) -lt 0) { return $false }
    if ($CommandLine.IndexOf($SshConfigPath, [StringComparison]::OrdinalIgnoreCase) -lt 0) { return $false }
    foreach ($marker in $ForwardMarkers) {
        if ($CommandLine.IndexOf($marker, [StringComparison]::OrdinalIgnoreCase) -lt 0) { return $false }
    }
    return ($ForwardMarkers.Count -gt 0)
}

function Test-CodespaceTunnelMarker {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][AllowNull()][object]$Marker,
        [Parameter(Mandatory = $true)][string]$Codespace,
        [Parameter(Mandatory = $true)][string]$HostAlias,
        [Parameter(Mandatory = $true)][string]$SshConfigPath,
        [Parameter(Mandatory = $true)][int]$ProcessId,
        [Parameter(Mandatory = $true)][long]$ProcessStartTimeUtcTicks,
        [Parameter(Mandatory = $true)][string[]]$ForwardMarkers
    )

    if ($null -eq $Marker -or [int]$Marker.schemaVersion -ne 1) { return $false }
    if ([string]$Marker.codespace -cne $Codespace -or [string]$Marker.hostAlias -cne $HostAlias) { return $false }
    if ([int]$Marker.processId -ne $ProcessId -or [long]$Marker.processStartTimeUtcTicks -ne $ProcessStartTimeUtcTicks) { return $false }

    try {
        $markerConfig = [IO.Path]::GetFullPath([string]$Marker.sshConfigPath)
        $expectedConfig = [IO.Path]::GetFullPath($SshConfigPath)
    }
    catch { return $false }
    if (-not [string]::Equals($markerConfig, $expectedConfig, [StringComparison]::OrdinalIgnoreCase)) { return $false }

    $recordedForwards = @($Marker.forwardMarkers | ForEach-Object { [string]$_ })
    if ($recordedForwards.Count -ne $ForwardMarkers.Count) { return $false }
    foreach ($forward in $ForwardMarkers) {
        if ($recordedForwards -cnotcontains $forward) { return $false }
    }
    return $true
}

function Write-CodespaceTunnelMarkerAtomic {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][object]$Marker
    )

    $fullPath = [IO.Path]::GetFullPath($Path)
    $directory = [IO.Path]::GetDirectoryName($fullPath)
    if (-not [IO.Directory]::Exists($directory)) {
        throw 'The tunnel-marker directory does not exist.'
    }

    $token = [guid]::NewGuid().ToString('N')
    $temporaryPath = Join-Path $directory ('.tunnel-owner.' + $token + '.tmp')
    $backupPath = Join-Path $directory ('.tunnel-owner.' + $token + '.bak')
    $stream = $null
    try {
        $json = ConvertTo-Json -InputObject $Marker -Depth 4
        $bytes = (New-Object System.Text.UTF8Encoding($false)).GetBytes($json)
        $stream = New-Object System.IO.FileStream(
            $temporaryPath,
            [System.IO.FileMode]::CreateNew,
            [System.IO.FileAccess]::Write,
            [System.IO.FileShare]::None
        )
        $stream.Write($bytes, 0, $bytes.Length)
        $stream.Flush($true)
        $stream.Dispose()
        $stream = $null

        if ([IO.File]::Exists($fullPath)) {
            # .NET Framework used by Windows PowerShell 5.1 rejects a null
            # backup path here. Use a unique same-directory backup so replace
            # stays atomic, then remove the obsolete non-secret marker copy.
            [IO.File]::Replace($temporaryPath, $fullPath, $backupPath)
            if ([IO.File]::Exists($backupPath)) {
                try { [IO.File]::Delete($backupPath) } catch { }
            }
        }
        else {
            # Same-directory Move is atomic and does not overwrite a file that
            # raced into place after the existence check.
            [IO.File]::Move($temporaryPath, $fullPath)
        }
    }
    finally {
        if ($stream) { $stream.Dispose() }
        if ([IO.File]::Exists($temporaryPath)) { [IO.File]::Delete($temporaryPath) }
        if ([IO.File]::Exists($backupPath)) {
            try { [IO.File]::Delete($backupPath) } catch { }
        }
    }
}

function ConvertFrom-CodespaceNetstatListeners {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][AllowEmptyCollection()][AllowEmptyString()][string[]]$Lines,
        [Parameter(Mandatory = $true)][int[]]$Ports
    )

    $listeners = @()
    foreach ($line in $Lines) {
        $fields = ($line.Trim() -split '\s+')
        if ($fields.Count -lt 5 -or $fields[0] -ne 'TCP' -or $fields[3] -ne 'LISTENING') { continue }
        $localEndpoint = [string]$fields[1]
        $separator = $localEndpoint.LastIndexOf(':')
        if ($separator -lt 1) { continue }
        $port = 0
        if (-not [int]::TryParse($localEndpoint.Substring($separator + 1), [ref]$port) -or $Ports -notcontains $port) { continue }
        $address = $localEndpoint.Substring(0, $separator).Trim('[', ']')
        $owner = 0
        if (-not [int]::TryParse($fields[4], [ref]$owner)) { continue }
        $listeners += [pscustomobject]@{ LocalAddress = $address; LocalPort = $port; OwningProcess = $owner }
    }
    return $listeners
}

function Merge-CodespaceForwardListeners {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][AllowEmptyCollection()][object[]]$NetstatListeners,
        [Parameter(Mandatory = $true)][AllowEmptyCollection()][object[]]$TcpRows,
        [Parameter(Mandatory = $true)][int[]]$Ports
    )

    $listeners = @($NetstatListeners)
    foreach ($row in $TcpRows) {
        $state = [string]$row.State
        # On the operator's Windows host, the accepted OpenSSH app forward is
        # reported as State=Closed even while a fresh HTTP request succeeds.
        # Treat this only as ownership evidence; callers must still require
        # successful HTTP checks before accepting the tunnel.
        if ($state -and $state -notin @('Listen', 'Closed')) { continue }
        if ([string]$row.RemoteAddress -ne '0.0.0.0' -or [int]$row.RemotePort -ne 0) { continue }
        if ($Ports -notcontains [int]$row.LocalPort) { continue }
        if ([string]$row.LocalAddress -notin @('127.0.0.1', '::1', '0.0.0.0', '::')) { continue }
        $duplicate = @($listeners | Where-Object {
            [int]$_.LocalPort -eq [int]$row.LocalPort -and
            [string]$_.LocalAddress -eq [string]$row.LocalAddress -and
            [int]$_.OwningProcess -eq [int]$row.OwningProcess
        })
        if (-not $duplicate.Count) {
            $listeners += [pscustomobject]@{
                LocalAddress = [string]$row.LocalAddress
                LocalPort = [int]$row.LocalPort
                OwningProcess = [int]$row.OwningProcess
            }
        }
    }
    return $listeners
}

Export-ModuleMember -Function Test-CodespaceLoopbackForwardListeners, Test-CodespaceHelperTunnelCommandLine, Test-CodespaceTunnelMarker, Write-CodespaceTunnelMarkerAtomic, ConvertFrom-CodespaceNetstatListeners, Merge-CodespaceForwardListeners
