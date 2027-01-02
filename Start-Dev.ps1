[CmdletBinding()]
param(
    [ValidateRange(1, 65535)]
    [int]$Port = 8080,
    [ValidateNotNullOrEmpty()]
    [string]$BindAddress = '127.0.0.1',
    [ValidateRange(5, 300)]
    [int]$StartupTimeoutSeconds = 180,
    [switch]$Install,
    [switch]$EnvironmentOnly,
    [switch]$CheckConfiguration,
    [switch]$ConfigureCmsCredential,
    [switch]$UseCmsCredentialForStaging,
    [switch]$RemoveCmsCredential
)

$ErrorActionPreference = 'Stop'
$serverProcess = $null
$exitCode = 0
$credentialModule = Join-Path $PSScriptRoot 'scripts\CmsCredential.psm1'
Import-Module -Name $credentialModule -Force -ErrorAction Stop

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

function Get-SupabaseCredentialRole {
    param([string]$Credential)
    return (Get-CmsCredentialClassification -Credential $Credential).Role
}

function Import-LocalEnvironment {
    $environmentFile = Join-Path $PSScriptRoot '.env.local'
    if (!(Test-Path -LiteralPath $environmentFile -PathType Leaf)) {
        Write-Host 'No .env.local file found. Existing process environment can still be used; copy .env.local.example once to persist local settings.'
        return
    }

    $loaded = 0
    foreach ($line in [System.IO.File]::ReadAllLines($environmentFile)) {
        $entry = $line.Trim()
        if (!$entry -or $entry.StartsWith('#')) { continue }
        if ($entry.StartsWith('export ')) { $entry = $entry.Substring(7).TrimStart() }
        if ($entry -notmatch '^(?<name>[A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?<value>.*)$') {
            throw '.env.local contains an invalid environment assignment. Correct the file; values are not printed.'
        }

        $name = $Matches.name
        $value = $Matches.value.Trim()
        if ($name -match '^(SUPABASE_SERVICE_ROLE_KEY|SUPABASE_SECRET_KEY|SUPABASE_SECRET_KEYS|VITE_.*(SERVICE_ROLE|SECRET))$') {
            throw ("Do not store privileged Supabase credentials in .env.local (variable name: $name). Use -ConfigureCmsCredential; values are not printed.")
        }
        if ($value.Length -ge 2 -and
            (($value.StartsWith('"') -and $value.EndsWith('"')) -or
                ($value.StartsWith("'") -and $value.EndsWith("'")))) {
            $value = $value.Substring(1, $value.Length - 2)
        }

        [Environment]::SetEnvironmentVariable($name, $value, [EnvironmentVariableTarget]::Process)
        $loaded++
    }

    Write-Host "Loaded $loaded local environment entries from .env.local (values hidden)."
}

function Set-EncryptedCmsCredential {
    if ($env:OS -ne 'Windows_NT') {
        throw 'Encrypted CMS credential setup requires Windows user-scoped DPAPI.'
    }

    $secureCredential = Read-Host -Prompt 'Paste the server-only Supabase secret/service-role key (input is hidden)' -AsSecureString
    if (!$secureCredential -or $secureCredential.Length -eq 0) { throw 'empty-credential: no credential file was written.' }
    try {
        $paths = Get-CmsCredentialStorePaths -ProjectRoot $PSScriptRoot
        try {
            Protect-CmsCredentialFile `
                -SecureCredential $secureCredential `
                -CredentialFile $paths.Primary `
                -ExpectedProjectId $env:URBAN_EXPECTED_DATABASE_PROJECT_ID `
                -ExpectedHost $env:URBAN_EXPECTED_DATABASE_HOST
        } catch {
            $category = $_.Exception.Message
            if ($category -notmatch '^(empty-credential|credential-whitespace|invalid-credential-type|incorrect-credential-role|malformed-secret-key-format|malformed-credential-format|malformed-legacy-jwt|publishable-key-not-allowed|personal-access-token-not-allowed|anonymous-jwt-not-allowed|expired-legacy-jwt|credential-project-binding-unavailable|credential-storage-acl-unavailable|credential-storage-acl-inherited|credential-storage-acl-not-restricted|credential-storage-acl-failed|dpapi-unavailable|dpapi-protection-failed|dpapi-roundtrip-mismatch|dpapi-roundtrip-invalid-role)$') {
                $category = 'credential-setup-failed'
            }
            throw "CMS credential setup failed ($category). No secret value was printed."
        }
        Write-Host 'Stored a valid-format CMS credential under LOCALAPPDATA with a current-user/SYSTEM-only ACL and DPAPI protection.' -ForegroundColor Green
        Write-Host 'Format and DPAPI round-trip checks passed. Remote Supabase authentication was not tested; startup will not load this key unless -UseCmsCredentialForStaging is supplied with URBAN_ENV=staging.'
    } finally {
        $secureCredential.Dispose()
    }
}

function Import-EncryptedCmsCredential {
    $paths = Get-CmsCredentialStorePaths -ProjectRoot $PSScriptRoot
    if (Test-Path -LiteralPath $paths.Primary -PathType Leaf) {
        $credentialFile = $paths.Primary
        try {
            Test-CmsCredentialDirectoryAcl -Path $paths.Directory | Out-Null
        } catch {
            throw "CMS credential load failed ($($_.Exception.Message)). Secret values are not printed."
        }
    } elseif (Test-Path -LiteralPath $paths.Legacy -PathType Leaf) {
        $credentialFile = $paths.Legacy
    } else {
        throw 'missing-credential-file'
    }
    try {
        $loaded = Read-CmsCredentialFile `
            -CredentialFile $credentialFile `
            -ExpectedProjectId $env:URBAN_EXPECTED_DATABASE_PROJECT_ID `
            -ExpectedHost $env:URBAN_EXPECTED_DATABASE_HOST
    } catch {
        $category = $_.Exception.Message
        if ($category -notmatch '^(missing-credential-file|unreadable-credential-file|invalid-credential-envelope|unsupported-credential-envelope-version|credential-project-mismatch|credential-host-mismatch|dpapi-decryption-failed|invalid-credential-type|incorrect-credential-role|malformed-secret-key-format|malformed-credential-format|malformed-legacy-jwt|publishable-key-not-allowed|personal-access-token-not-allowed|anonymous-jwt-not-allowed|credential-whitespace|expired-legacy-jwt|credential-storage-acl-unavailable|credential-storage-acl-missing|credential-storage-acl-inherited|credential-storage-acl-not-restricted|credential-storage-acl-failed|dpapi-unavailable)$') {
            $category = 'credential-load-failed'
        }
        throw "CMS credential load failed ($category). Secret values are not printed."
    }
    $env:SUPABASE_SERVICE_ROLE_KEY = $loaded.Credential
    Write-Host "Loaded encrypted CMS server credential into this server process (format: $($loaded.Category); value hidden)."
}

function Remove-EncryptedCmsCredential {
    $paths = Get-CmsCredentialStorePaths -ProjectRoot $PSScriptRoot
    $env:SUPABASE_SERVICE_ROLE_KEY = ''
    $env:SUPABASE_SECRET_KEY = ''
    $removed = Remove-CmsCredentialFiles -CredentialFiles @($paths.Primary, $paths.Legacy)
    Write-Host "Removed $removed stored encrypted CMS credential file(s) and cleared this process's privileged key variables."
}

function Assert-StagingEnvironmentConfirmed {
    if ($env:URBAN_ENV -cne 'staging') {
        throw 'staging-environment-not-confirmed: set URBAN_ENV=staging in the private local environment only after verifying this project is not used for production.'
    }
}

function Set-SafePaymentDefaults {
    if ([string]::IsNullOrWhiteSpace($env:STRIPE_SANDBOX_ENABLED)) {
        $env:STRIPE_SANDBOX_ENABLED = 'false'
    }
    if ($env:STRIPE_SANDBOX_ENABLED -ine 'true') {
        $env:STRIPE_SECRET_KEY = ''
        $env:STRIPE_WEBHOOK_SECRET = ''
    }
}

function Assert-SupabaseEnvironment {
    if ([string]::IsNullOrWhiteSpace($env:URBAN_EXPECTED_DATABASE_HOST) -and
        ![string]::IsNullOrWhiteSpace($env:URBAN_EXPECTED_DATABASE_PROJECT_ID) -and
        $env:URBAN_EXPECTED_DATABASE_PROJECT_ID.Trim().ToLowerInvariant() -match '^[a-z0-9]+$') {
        $env:URBAN_EXPECTED_DATABASE_HOST = $env:URBAN_EXPECTED_DATABASE_PROJECT_ID.Trim().ToLowerInvariant() + '.supabase.co'
        Write-Host 'URBAN_EXPECTED_DATABASE_HOST was empty; derived the expected hostname from the configured project ID.'
    }

    $required = @(
        'SUPABASE_URL',
        'VITE_SUPABASE_URL',
        'SUPABASE_PUBLISHABLE_KEY',
        'VITE_SUPABASE_PUBLISHABLE_KEY',
        'SUPABASE_PROJECT_ID',
        'VITE_SUPABASE_PROJECT_ID',
        'URBAN_EXPECTED_DATABASE_PROJECT_ID'
    )
    $missing = @($required | Where-Object {
        [string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($_))
    })
    if ($missing.Count -gt 0) {
        throw ('Supabase environment is incomplete. Add these variable names to .env.local: ' +
            ($missing -join ', ') + '. Values are not printed.')
    }

    $serverUrl = $env:SUPABASE_URL.Trim().TrimEnd('/')
    $browserUrl = $env:VITE_SUPABASE_URL.Trim().TrimEnd('/')
    $configuredRef = $env:SUPABASE_PROJECT_ID.Trim().ToLowerInvariant()
    $browserRef = $env:VITE_SUPABASE_PROJECT_ID.Trim().ToLowerInvariant()
    $expectedRef = $env:URBAN_EXPECTED_DATABASE_PROJECT_ID.Trim().ToLowerInvariant()
    $expectedHost = $env:URBAN_EXPECTED_DATABASE_HOST.Trim().ToLowerInvariant()
    if ($configuredRef -ne $expectedRef -or $browserRef -ne $expectedRef) {
        throw 'Server/browser Supabase project IDs do not match URBAN_EXPECTED_DATABASE_PROJECT_ID. No connection was attempted.'
    }

    $serverUri = $null
    $browserUri = $null
    if (![Uri]::TryCreate($serverUrl, [UriKind]::Absolute, [ref]$serverUri) -or
        ![Uri]::TryCreate($browserUrl, [UriKind]::Absolute, [ref]$browserUri) -or
        $serverUri.Scheme -ne 'https' -or $browserUri.Scheme -ne 'https') {
        throw 'SUPABASE_URL and VITE_SUPABASE_URL must be valid HTTPS Supabase project URLs. No connection was attempted.'
    }

    if ($serverUrl -ne $browserUrl) {
        throw 'SUPABASE_URL and VITE_SUPABASE_URL do not match. No connection was attempted.'
    }
    if ($serverUri.AbsolutePath -ne '/' -or $browserUri.AbsolutePath -ne '/' -or
        ![string]::IsNullOrEmpty($serverUri.Query) -or ![string]::IsNullOrEmpty($browserUri.Query) -or
        ![string]::IsNullOrEmpty($serverUri.UserInfo) -or ![string]::IsNullOrEmpty($browserUri.UserInfo)) {
        throw 'Supabase project URLs must not contain credentials, a path, or query values. No connection was attempted.'
    }

    $hostPattern = '^(?<project>[a-z0-9]+)\.supabase\.co$'
    if ($serverUri.Host -notmatch $hostPattern -or $browserUri.Host -notmatch $hostPattern -or
        $Matches.project -ne $expectedRef -or $serverUri.Host.ToLowerInvariant() -ne $expectedHost -or
        $browserUri.Host.ToLowerInvariant() -ne $expectedHost) {
        throw 'The Supabase URL host does not match URBAN_EXPECTED_DATABASE_PROJECT_ID. No connection was attempted.'
    }

    $serverKey = $env:SUPABASE_PUBLISHABLE_KEY
    $browserKey = $env:VITE_SUPABASE_PUBLISHABLE_KEY
    if ($serverKey -cne $browserKey) {
        throw 'SUPABASE_PUBLISHABLE_KEY and VITE_SUPABASE_PUBLISHABLE_KEY must match. Key values are not printed.'
    }

    $browserRole = Get-SupabaseCredentialRole -Credential $browserKey
    if ($browserRole -ne 'anon') {
        throw 'The browser key must be a Supabase publishable key or legacy anon key; service-role/secret keys are forbidden. Key values are not printed.'
    }

    $privilegedBrowserVariables = @(Get-ChildItem Env: | Where-Object {
        $_.Name -match '^VITE_.*(SERVICE_ROLE|SECRET_KEY)'
    } | ForEach-Object { $_.Name })
    if ($privilegedBrowserVariables.Count -gt 0) {
        throw ('Remove privileged browser environment variable(s): ' +
            ($privilegedBrowserVariables -join ', ') + '. Values are not printed.')
    }

    Write-Host "Supabase environment: verified project binding $expectedRef; browser/server publishable keys match (values hidden)."
}

function Get-AdminReadinessIssues {
    $issues = @()
    if ($env:URBAN_ENV -notin @('staging', 'production')) {
        return $issues
    }
    if ($env:STAFF_POLICY_VERIFIED -cne 'true') {
        $issues += 'STAFF_POLICY_VERIFIED: managed-authorization-verification-required'
    }
    return $issues
}

function Get-OptionalServiceCredentialStatus {
    if (![string]::IsNullOrWhiteSpace($env:SUPABASE_SERVICE_ROLE_KEY)) {
        if ((Get-SupabaseCredentialRole -Credential $env:SUPABASE_SERVICE_ROLE_KEY) -eq 'service_role') {
            return 'loaded; format accepted locally (remote service access not verified)'
        }
        return 'loaded credential type invalid; CMS/media/trusted service actions unavailable'
    }

    if ($env:URBAN_ENV -notin @('staging', 'production')) {
        return 'not loaded; privileged CMS/media operations disabled'
    }
    $paths = Get-CmsCredentialStorePaths -ProjectRoot $PSScriptRoot
    foreach ($candidate in @($paths.Primary, $paths.Legacy)) {
        if (!(Test-Path -LiteralPath $candidate -PathType Leaf)) { continue }
        try {
            $stored = Read-CmsCredentialFile `
                -CredentialFile $candidate `
                -ExpectedProjectId $env:URBAN_EXPECTED_DATABASE_PROJECT_ID `
                -ExpectedHost $env:URBAN_EXPECTED_DATABASE_HOST
            if ($stored.Role -eq 'service_role') {
                return 'encrypted credential present but not loaded; optional CMS/media operations disabled'
            }
            return 'stored credential type invalid; optional CMS/media operations disabled'
        } catch {
            $category = $_.Exception.Message
            if ($category -notmatch '^(missing-credential-file|unreadable-credential-file|invalid-credential-envelope|unsupported-credential-envelope-version|credential-project-mismatch|credential-host-mismatch|dpapi-decryption-failed|invalid-credential-type|incorrect-credential-role|malformed-secret-key-format|malformed-credential-format|malformed-legacy-jwt|publishable-key-not-allowed|personal-access-token-not-allowed|anonymous-jwt-not-allowed|credential-whitespace|expired-legacy-jwt|credential-storage-acl-unavailable|credential-storage-acl-missing|credential-storage-acl-inherited|credential-storage-acl-not-restricted|credential-storage-acl-failed|dpapi-unavailable)$') {
                $category = 'credential-load-failed'
            }
            return "stored credential unavailable ($category); optional CMS/media operations disabled"
        }
    }
    return 'not configured; optional CMS/media operations disabled'
}

$resolvedBindAddress = $null
$url = $null

try {
    if (($ConfigureCmsCredential -and $RemoveCmsCredential) -or
        ($UseCmsCredentialForStaging -and ($ConfigureCmsCredential -or $RemoveCmsCredential)) -or
        ($CheckConfiguration -and ($UseCmsCredentialForStaging -or $ConfigureCmsCredential -or $RemoveCmsCredential))) {
        throw 'Choose only one CMS credential action: configure, use-for-staging, or remove.'
    }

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
    # Never inherit or read a privileged key from a plaintext dotenv file.
    $env:SUPABASE_SERVICE_ROLE_KEY = ''
    $env:SUPABASE_SECRET_KEY = ''
    Import-LocalEnvironment
    Set-SafePaymentDefaults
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

    Assert-SupabaseEnvironment

    if ($ConfigureCmsCredential) {
        Assert-StagingEnvironmentConfirmed
        Set-EncryptedCmsCredential
        return
    }

    if ($RemoveCmsCredential) {
        Remove-EncryptedCmsCredential
        return
    }

    if ($UseCmsCredentialForStaging) {
        Assert-StagingEnvironmentConfirmed
        Import-EncryptedCmsCredential
        Assert-SupabaseEnvironment
    } else {
        Write-Host 'Privileged CMS credential remains unloaded. Use -UseCmsCredentialForStaging only with URBAN_ENV=staging after confirming the target is non-production.'
    }

    $adminReadinessIssues = @(Get-AdminReadinessIssues)
    if ($adminReadinessIssues.Count -eq 0) {
        Write-Host 'Administrator environment prerequisites: passed. Authentication, MFA, role and database access still require runtime verification.' -ForegroundColor Green
    } else {
        Write-Host 'Administrator core authorization prerequisites: blocked (safe reason codes; no values shown).' -ForegroundColor Yellow
        foreach ($issue in $adminReadinessIssues) { Write-Host " - $issue" -ForegroundColor Yellow }
    }
    Write-Host "Optional server credential readiness: $(Get-OptionalServiceCredentialStatus)."

    if ($CheckConfiguration) {
        if ($adminReadinessIssues.Count -gt 0) { throw 'configuration-check-failed: administrator environment prerequisites are incomplete.' }
        Write-Host 'Read-only configuration check passed. No server was started, stopped, or changed.' -ForegroundColor Green
        return
    }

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
