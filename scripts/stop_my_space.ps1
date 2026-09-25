$ErrorActionPreference = 'Stop'

$frontendPort = 18473
$backendPort = 18472

function Test-MySpaceListener {
    param([int]$Port)

    try {
        if ($Port -eq $backendPort) {
            $response = Invoke-RestMethod -Uri "http://127.0.0.1:${Port}/api/status" -TimeoutSec 2
            return $response.status -eq 'alive' -and $response.message -eq 'Python Engine is Ready'
        }

        $response = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:${Port}/" -TimeoutSec 2
        return $response.StatusCode -eq 200 -and $response.Content -match '<title>My Space</title>'
    }
    catch {
        return $false
    }
}

function Stop-MySpacePort {
    param(
        [int]$Port,
        [string]$Label
    )

    $listeners = @(
        Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue |
            Select-Object -ExpandProperty OwningProcess -Unique
    )

    if ($listeners.Count -eq 0) {
        Write-Host "[$Label] Already stopped (port $Port is free)."
        return
    }

    if (-not (Test-MySpaceListener $Port)) {
        Write-Warning "[$Label] Port $Port is in use, but it does not look like My Space. It was left untouched."
        return
    }

    foreach ($processId in $listeners) {
        Write-Host "[$Label] Stopping My Space process tree (PID $processId)..."
        & "$env:SystemRoot\System32\taskkill.exe" /PID $processId /T /F | Out-Host
    }
}

Write-Host '===================================='
Write-Host '   My Space - Stop Browser Servers'
Write-Host '===================================='
Write-Host ''

Stop-MySpacePort -Port $backendPort -Label 'backend'
Stop-MySpacePort -Port $frontendPort -Label 'frontend'

Start-Sleep -Milliseconds 700

$remaining = @(
    Get-NetTCPConnection -State Listen -LocalPort $backendPort, $frontendPort -ErrorAction SilentlyContinue
)

if ($remaining.Count -eq 0) {
    Write-Host ''
    Write-Host '[done] My Space browser servers are stopped.'
    exit 0
}

Write-Host ''
Write-Warning 'One or more My Space ports are still listening. Review the messages above.'
exit 1
