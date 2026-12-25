[CmdletBinding()]
param(
    [ValidateRange(1, 65535)]
    [int]$Port = 8080,
    [ValidateNotNullOrEmpty()]
    [string]$BindAddress = '127.0.0.1',
    [ValidateRange(5, 300)]
    [int]$StartupTimeoutSeconds = 180,
    [switch]$Install,
    [switch]$EnvironmentOnly
)

$ErrorActionPreference = 'Stop'
$serverProcess = $null
$exitCode = 0

function Resolve-LoopbackAddress {
    param([string]$Address)

    if ($Address -ieq 'localhost') {
        return '127.0.0.1'
    }

    $ipAddress = $null
    if (![System.Net.IPAddress]::TryParse($Address, [ref]$ipAddress) -or
        ![System.Net.IPAddress]::IsLoopback($ipAddress)) {
        throw 'BindAddress must be localhost, 127.0.0.1, or ::1. The development server stays on loopback.'
    }

    return $ipAddress.ToString()
}

function Get-LocalUrl {
    param(
        [string]$Address,
        [int]$ServerPort
    )

    if ($Address.Contains(':')) {
        return ('http://[' + $Address + ']:' + $ServerPort + '/')
    }

    return ('http://' + $Address + ':' + $ServerPort + '/')
}

function Test-ExpectedApplication {
    param(
        [string]$Url,
        [switch]$HealthOnly
    )

    $origin = ([System.Uri]$Url).GetLeftPart([System.UriPartial]::Authority)
    $readinessUrl = $origin + '/__urban-staycation-dev-ready'
    try {
        $response = Invoke-WebRequest -Uri $readinessUrl -UseBasicParsing -TimeoutSec 3
        if ([int]$response.StatusCode -eq 200 -and
            [string]$response.Content -eq 'my-urban-staycation-ready') {
            return $true
        }
    } catch {
        # Older Vite sessions do not have the development-only readiness middleware.
    }

    if ($HealthOnly) {
        return $false
    }

    try {
        $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 5
        if ([int]$response.StatusCode -ne 200) {
            return $false
        }

        $html = [string]$response.Content
        return $html.Contains('My Urban Staycation') -and $html.Contains('Discover Your Perfect Urban Escape')
    } catch {
        return $false
    }
}

function Test-PortAvailable {
    param(
        [System.Net.IPAddress]$Address,
        [int]$ServerPort
    )

    $listener = New-Object System.Net.Sockets.TcpListener($Address, $ServerPort)
    try {
        $listener.Start()
        return $true
    } catch {
        return $false
    } finally {
        $listener.Stop()
    }
}

function Get-BunExecutable {
    param([string]$DriveRoot)

    $bunRoot = Join-Path $DriveRoot 'DevelopmentTools\bun'
    $candidates = @(
        (Join-Path $bunRoot 'node_modules\bun\bin\bun.exe'),
        (Join-Path $bunRoot 'bin\bun.exe'),
        (Join-Path $bunRoot 'bun.exe')
    )

    foreach ($candidate in $candidates) {
        if (Test-Path -LiteralPath $candidate -PathType Leaf) {
            return $candidate
        }
    }

    $command = Get-Command bun.exe -CommandType Application -ErrorAction SilentlyContinue
    if ($command) {
        return $command.Source
    }

    throw "Portable Bun was not found under $bunRoot, and bun.exe is not on PATH."
}

$resolvedBindAddress = $null
$url = $null

try {
    if (!(Test-Path -LiteralPath $PSScriptRoot -PathType Container)) {
        throw "Project directory is unavailable: $PSScriptRoot"
    }

    $driveRoot = [System.IO.Path]::GetPathRoot($PSScriptRoot)
    if (!(Test-Path -LiteralPath $driveRoot -PathType Container)) {
        throw "Development drive is not available: $driveRoot"
    }

    $resolvedBindAddress = Resolve-LoopbackAddress -Address $BindAddress
    $url = Get-LocalUrl -Address $resolvedBindAddress -ServerPort $Port
    $cacheRoot = Join-Path $driveRoot 'DevelopmentCache'
    $env:BUN_INSTALL = Join-Path $driveRoot 'DevelopmentTools\bun'
    $env:BUN_INSTALL_CACHE_DIR = Join-Path $cacheRoot 'bun'
    $env:npm_config_cache = Join-Path $cacheRoot 'npm'
    $env:TEMP = $env:TMP = $env:TMPDIR = Join-Path $cacheRoot 'temp'
    if ([string]::IsNullOrWhiteSpace($env:CURRENCY_CONVERSION_ENABLED)) {
        $env:CURRENCY_CONVERSION_ENABLED = 'true'
    }

    foreach ($directory in @($env:BUN_INSTALL_CACHE_DIR, $env:npm_config_cache, $env:TEMP)) {
        [void][System.IO.Directory]::CreateDirectory($directory)
    }

    $drive = New-Object System.IO.DriveInfo($driveRoot)
    $minimumFreeBytes = if ($Install) { 3GB } else { 512MB }
    if ($drive.AvailableFreeSpace -lt $minimumFreeBytes) {
        $availableGb = [math]::Round($drive.AvailableFreeSpace / 1GB, 2)
        $requiredGb = [math]::Round($minimumFreeBytes / 1GB, 2)
        throw "Only $availableGb GB is free on $driveRoot. At least $requiredGb GB is required for this operation."
    }

    $bun = Get-BunExecutable -DriveRoot $driveRoot
    $node = (Get-Command node.exe -CommandType Application -ErrorAction Stop).Source
    $env:Path = "$(Split-Path -Parent $bun);$env:BUN_INSTALL;$env:Path"
    Write-Host "Bun $(& $bun --version) at $bun; Node $(& $node --version) at $node"
    Write-Host "Project: $PSScriptRoot"
    Write-Host "External drive free: $([math]::Round($drive.AvailableFreeSpace / 1GB, 2)) GB"

    if ($EnvironmentOnly) {
        Write-Host 'Development environment configured. The existing server was not started or stopped.'
        return
    }

    Push-Location -LiteralPath $PSScriptRoot
    try {
        $requiredDependencyManifests = @(
            'node_modules\vite\bin\vite.js',
            'node_modules\@tanstack\react-start\package.json',
            'node_modules\@tanstack\start-client-core\package.json',
            'node_modules\@tanstack\start-server-core\package.json',
            'node_modules\tailwindcss\package.json',
            'node_modules\@tailwindcss\vite\package.json'
        )
        $missingDependencies = @($requiredDependencyManifests | Where-Object {
            !(Test-Path -LiteralPath $_ -PathType Leaf)
        })
        if ($missingDependencies.Count -gt 0 -and !$Install) {
            $missingList = $missingDependencies -join ', '
            throw "Project dependencies are incomplete ($missingList). Run .\Start-Dev.ps1 -Install to restore from bun.lock."
        }

        if ($Install) {
            if (!(Test-PortAvailable -Address ([System.Net.IPAddress]::Parse($resolvedBindAddress)) -ServerPort $Port)) {
                if (Test-ExpectedApplication -Url $url) {
                    throw "The application is already running at $url. Stop that session before installing dependencies."
                }
                throw "Port $Port is already in use. The existing process was left untouched; choose another -Port."
            }

            if ($drive.DriveFormat -eq 'FAT32') {
                Write-Host 'FAT32 detected: installing the web root with Bun hoisted linking and copyfile. The Expo workspace stays for CI/NTFS installs because FAT32 cannot represent its workspace link.'
                $installArguments = @(
                    'install',
                    '--frozen-lockfile',
                    '--backend=copyfile',
                    '--linker=hoisted',
                    '--filter',
                    './',
                    '--cache-dir',
                    $env:BUN_INSTALL_CACHE_DIR
                )
            } else {
                Write-Host 'Installing the complete frozen Bun workspace...'
                $installArguments = @('install', '--frozen-lockfile')
            }

            & $bun @installArguments
            if ($LASTEXITCODE -ne 0) {
                throw "Dependency installation failed with exit code $LASTEXITCODE."
            }

            $missingDependencies = @($requiredDependencyManifests | Where-Object {
                !(Test-Path -LiteralPath $_ -PathType Leaf)
            })
            if ($missingDependencies.Count -gt 0) {
                throw ('The frozen install completed but required web dependencies are still missing: ' +
                    ($missingDependencies -join ', '))
            }
        }

        $bindIp = [System.Net.IPAddress]::Parse($resolvedBindAddress)
        if (!(Test-PortAvailable -Address $bindIp -ServerPort $Port)) {
            if (Test-ExpectedApplication -Url $url -HealthOnly) {
                Write-Host "My Urban Staycation is already running at $url. Leaving the existing server untouched."
                return
            }
            throw "Port $Port is already in use at $resolvedBindAddress. The existing process was left untouched. Retry with -Port 8081."
        }

        Write-Host ("Starting Vite on " + $url + " (loopback only; timeout " + $StartupTimeoutSeconds + "s)...")
        $arguments = "run dev --host $resolvedBindAddress --port $Port --strictPort"
        $serverProcess = Start-Process -FilePath $bun -ArgumentList $arguments -WorkingDirectory $PSScriptRoot -NoNewWindow -PassThru

        $deadline = [DateTime]::UtcNow.AddSeconds($StartupTimeoutSeconds)
        $ready = $false
        while ([DateTime]::UtcNow -lt $deadline) {
            $serverProcess.Refresh()
            if ($serverProcess.HasExited) {
                throw "Vite exited during startup with code $($serverProcess.ExitCode). Check the Vite output above."
            }

            if (Test-ExpectedApplication -Url $url) {
                $ready = $true
                break
            }

            Start-Sleep -Seconds 1
        }

        if (!$ready) {
            throw "Vite did not return the expected My Urban Staycation homepage at $url within $StartupTimeoutSeconds seconds."
        }

        Write-Host "Application ready: $url" -ForegroundColor Green
        $serverProcess.WaitForExit()
        $serverProcess.Refresh()
        $exitCode = $serverProcess.ExitCode
    } finally {
        Pop-Location
    }
} catch {
    Write-Host "Development launcher failed: $($_.Exception.Message)" -ForegroundColor Red
    $exitCode = 1
} finally {
    if ($serverProcess) {
        try {
            $serverProcess.Refresh()
            if (!$serverProcess.HasExited) {
                [void]$serverProcess.WaitForExit(3000)
                $serverProcess.Refresh()
            }
            if (!$serverProcess.HasExited) {
                Write-Host 'Stopping the Vite process tree started by this launcher...'
                $taskkill = Join-Path $env:SystemRoot 'System32\taskkill.exe'
                & $taskkill /PID $serverProcess.Id /T /F | Out-Null
                [void]$serverProcess.WaitForExit(5000)
            }
        } catch {
            Write-Host 'The launcher could not confirm the owned Vite process exit.'
            if ($exitCode -eq 0) {
                $exitCode = 1
            }
        } finally {
            $serverProcess.Dispose()
        }
    }
}

exit $exitCode
