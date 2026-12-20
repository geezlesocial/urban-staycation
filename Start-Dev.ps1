[CmdletBinding()]
param(
    [ValidateRange(1, 65535)][int]$Port = 8080,
    [switch]$Install,
    [switch]$EnvironmentOnly
)

$driveRoot = [IO.Path]::GetPathRoot($PSScriptRoot)
$cacheRoot = Join-Path $driveRoot 'DevelopmentCache'
$env:BUN_INSTALL = Join-Path $driveRoot 'DevelopmentTools\bun'
$env:BUN_INSTALL_CACHE_DIR = Join-Path $cacheRoot 'bun'
$env:npm_config_cache = Join-Path $cacheRoot 'npm'
$env:TEMP = $env:TMP = $env:TMPDIR = Join-Path $cacheRoot 'temp'
foreach ($directory in @($env:BUN_INSTALL_CACHE_DIR, $env:npm_config_cache, $env:TEMP)) {
    [void][IO.Directory]::CreateDirectory($directory)
}
$bun = @('node_modules\bun\bin\bun.exe', 'bin\bun.exe', 'bun.exe') |
    ForEach-Object { Join-Path $env:BUN_INSTALL $_ } |
    Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
if (!$bun) { throw "Bun not found under $env:BUN_INSTALL" }
$env:Path = "$(Split-Path $bun);$env:BUN_INSTALL;$env:Path"
$node = (Get-Command node.exe -CommandType Application -ErrorAction Stop).Source
Write-Host "Bun $(& $bun --version) at $bun; Node $(& $node --version) at $node"
if ($EnvironmentOnly) { return }

Push-Location -LiteralPath $PSScriptRoot
try {
    if ($Install) {
        & $bun install --frozen-lockfile --backend=copyfile
        if ($LASTEXITCODE) { throw 'Dependency installation failed.' }
    }
    if (!(Test-Path -LiteralPath 'node_modules\vite\bin\vite.js')) {
        throw 'Dependencies missing. Run .\Start-Dev.ps1 -Install to install from bun.lock.'
    }
    & $bun run dev --host localhost --port $Port --strictPort
    if ($LASTEXITCODE) { throw 'Vite failed. Check for an existing server or choose another -Port.' }
} finally {
    Pop-Location
}
