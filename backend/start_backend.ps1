param(
    [switch]$ProbeOnly
)

$backendPath = Split-Path -Parent $MyInvocation.MyCommand.Path
$venvPython = Join-Path $backendPath 'venv\Scripts\python.exe'
$pythonCommand = 'python'
$pythonLabel = 'global Python'

if (Test-Path $venvPython) {
    & $venvPython -c 'import fastapi, uvicorn, yaml, lxml, requests' *> $null
    if ($LASTEXITCODE -eq 0) {
        $pythonCommand = $venvPython
        $pythonLabel = 'backend venv Python'
    } else {
        Write-Host '[backend] venv is incomplete; using global Python instead.' -ForegroundColor Yellow
    }
}

& $pythonCommand -c 'import fastapi, uvicorn, yaml, lxml, requests' *> $null
if ($LASTEXITCODE -ne 0) {
    Write-Error '[backend] Required Python packages are missing from both the backend venv and global Python.'
    exit 1
}

Write-Host "[backend] Using $pythonLabel"
if ($ProbeOnly) {
    exit 0
}

Push-Location $backendPath
try {
    & $pythonCommand 'app.py'
    exit $LASTEXITCODE
}
finally {
    Pop-Location
}
