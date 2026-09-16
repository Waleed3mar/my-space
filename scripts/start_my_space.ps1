param(
    [ValidateSet('Desktop', 'Browser')]
    [string]$Mode = 'Desktop'
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $projectRoot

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
    if (-not (Test-TcpPort 5173)) {
        return 'free'
    }

    try {
        $response = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:5173/' -TimeoutSec 2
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
    if (-not (Test-TcpPort 8000)) {
        return 'free'
    }

    try {
        $response = Invoke-RestMethod -Uri 'http://127.0.0.1:8000/api/status' -TimeoutSec 2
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
    Write-Host '  This PC: http://localhost:5173'
    try {
        $route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' |
            Sort-Object RouteMetric, InterfaceMetric |
            Select-Object -First 1
        if ($route) {
            $address = Get-NetIPAddress -AddressFamily IPv4 -InterfaceIndex $route.InterfaceIndex |
                Where-Object { $_.IPAddress -notlike '169.254.*' } |
                Select-Object -First 1 -ExpandProperty IPAddress
            if ($address) {
                Write-Host "  LAN:     http://${address}:5173"
            }
        }
    }
    catch {
        Write-Host '  LAN:     use this PC IPv4 address on port 5173'
    }
}

$frontendState = Get-FrontendState
if ($frontendState -eq 'conflict') {
    Write-Error 'Port 5173 is already used by another application. My Space will not stop that process.'
    exit 1
}

if ($Mode -eq 'Desktop') {
    if ($frontendState -eq 'my-space') {
        Write-Host '[desktop] Reusing the existing My Space frontend on port 5173.'
        & npm run start:electron
        exit $LASTEXITCODE
    }

    Write-Host '[desktop] Starting My Space frontend and Electron shell.'
    & npm start
    exit $LASTEXITCODE
}

$backendState = Get-BackendState
if ($backendState -eq 'conflict') {
    Write-Error 'Port 8000 is already used by another application. My Space will not stop that process.'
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
    & npm run start:backend
    exit $LASTEXITCODE
}

if ($backendState -eq 'my-space') {
    Write-Host '[browser] Reusing backend; starting frontend only.'
    & npm run start:frontend
    exit $LASTEXITCODE
}

Write-Host '[browser] Starting backend and frontend.'
& npm run start:servers
exit $LASTEXITCODE
