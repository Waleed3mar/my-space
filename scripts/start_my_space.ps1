param(
    [ValidateSet('Desktop', 'Browser')]
    [string]$Mode = 'Desktop'
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $projectRoot
$frontendPort = 18473
$backendPort = 18472
$env:MY_SPACE_FRONTEND_PORT = [string]$frontendPort
$env:MY_SPACE_API_PORT = [string]$backendPort

function Resolve-NpmCommand {
    $npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
    if (-not $npm) {
        $npm = Get-Command npm -ErrorAction SilentlyContinue
    }

    if (-not $npm) {
        $candidates = @(
            @(
                (Join-Path $env:ProgramFiles 'nodejs\npm.cmd'),
                (Join-Path ${env:ProgramFiles(x86)} 'nodejs\npm.cmd'),
                (Join-Path $env:LOCALAPPDATA 'Programs\nodejs\npm.cmd'),
                (Join-Path $env:APPDATA 'npm\npm.cmd')
            ) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }
        )

        if ($candidates.Count -gt 0) {
            $npmPath = $candidates[0]
            $nodeDir = Split-Path -Parent $npmPath
            if (($env:Path -split ';') -notcontains $nodeDir) {
                $env:Path = "$nodeDir;$env:Path"
            }
            return $npmPath
        }

        throw 'Node.js/npm is installed or configured incorrectly. npm.cmd could not be found in PATH or the standard Node.js install locations.'
    }

    $npmPath = $npm.Source
    $nodeDir = Split-Path -Parent $npmPath
    if ($nodeDir -and (($env:Path -split ';') -notcontains $nodeDir)) {
        $env:Path = "$nodeDir;$env:Path"
    }
    return $npmPath
}

$npmCommand = Resolve-NpmCommand

function Test-TcpPort {
    param([int]$Port)

    $client = [System.Net.Sockets.TcpClient]::new()
    try {
        $task = $client.ConnectAsync('127.0.0.1', $Port)
        if (-not $task.Wait(500)) {
            return $false
        }
        return $client.Connected
    }
    catch {
        return $false
    }
    finally {
        $client.Dispose()
    }
}

function Get-FrontendState {
    if (-not (Test-TcpPort $frontendPort)) {
        return 'free'
    }

    try {
        $response = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:${frontendPort}/" -TimeoutSec 2
        if ($response.StatusCode -eq 200 -and $response.Content -match '<title>My Space</title>') {
            return 'my-space'
        }
    }
    catch {
        # The port is known to be listening, so a failed probe is a conflict.
    }
    return 'conflict'
}

function Get-BackendState {
    if (-not (Test-TcpPort $backendPort)) {
        return 'free'
    }

    try {
        $response = Invoke-RestMethod -Uri "http://127.0.0.1:${backendPort}/api/status" -TimeoutSec 2
        if ($response.status -eq 'alive' -and $response.message -eq 'Python Engine is Ready') {
            return 'my-space'
        }
    }
    catch {
        # The port is known to be listening, so a failed probe is a conflict.
    }
    return 'conflict'
}

function Show-Addresses {
    Write-Host "  This PC: http://localhost:${frontendPort}"
    try {
        $route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' |
            Sort-Object RouteMetric, InterfaceMetric |
            Select-Object -First 1
        if ($route) {
            $address = Get-NetIPAddress -AddressFamily IPv4 -InterfaceIndex $route.InterfaceIndex |
                Where-Object { $_.IPAddress -notlike '169.254.*' } |
                Select-Object -First 1 -ExpandProperty IPAddress
            if ($address) {
                Write-Host "  LAN app: http://${address}:${frontendPort}"
                Write-Host "  Sync API: http://${address}:${backendPort}"
            }
        }
    }
    catch {
        Write-Host "  LAN:     use this PC IPv4 address on ports ${frontendPort} (app) and ${backendPort} (sync)"
    }
}

$frontendState = Get-FrontendState
if ($frontendState -eq 'conflict') {
    Write-Error "Port ${frontendPort} is already used by another application. My Space will not stop that process."
    exit 1
}

if ($Mode -eq 'Desktop') {
    if ($frontendState -eq 'my-space') {
        Write-Host "[desktop] Reusing the existing My Space frontend on port ${frontendPort}."
        & $npmCommand run start:electron
        exit $LASTEXITCODE
    }

    Write-Host '[desktop] Starting My Space frontend and Electron shell.'
    & $npmCommand start
    exit $LASTEXITCODE
}

$backendState = Get-BackendState
if ($backendState -eq 'conflict') {
    Write-Error "Port ${backendPort} is already used by another application. My Space will not stop that process."
    exit 1
}

Write-Host '[browser] My Space browser/server mode'
Show-Addresses

if ($frontendState -eq 'my-space' -and $backendState -eq 'my-space') {
    Write-Host '[browser] Frontend and backend are already running. Nothing else to start.'
    exit 0
}

if ($frontendState -eq 'my-space') {
    Write-Host '[browser] Reusing frontend; starting backend only.'
    & $npmCommand run start:backend
    exit $LASTEXITCODE
}

if ($backendState -eq 'my-space') {
    Write-Host '[browser] Reusing backend; starting frontend only.'
    & $npmCommand run start:frontend
    exit $LASTEXITCODE
}

Write-Host '[browser] Starting backend and frontend.'
& $npmCommand run start:servers
exit $LASTEXITCODE
