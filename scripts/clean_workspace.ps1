param(
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$artifactDir = Join-Path $projectRoot 'artifacts'
$latestApk = Join-Path $artifactDir 'MySpace-latest.apk'

function Get-TreeBytes {
    param([string]$Path)

    if (-not (Test-Path -LiteralPath $Path)) {
        return [int64]0
    }

    $item = Get-Item -LiteralPath $Path -Force
    if (-not $item.PSIsContainer) {
        return [int64]$item.Length
    }

    $sum = (Get-ChildItem -LiteralPath $Path -Force -Recurse -File -ErrorAction SilentlyContinue |
        Measure-Object -Property Length -Sum).Sum
    if ($null -eq $sum) { return [int64]0 }
    return [int64]$sum
}

function Format-Size {
    param([int64]$Bytes)

    if ($Bytes -ge 1GB) { return ('{0:N2} GB' -f ($Bytes / 1GB)) }
    return ('{0:N1} MB' -f ($Bytes / 1MB))
}

function Remove-CleanupTarget {
    param([string]$Pattern)

    $matches = @(Get-Item -Path $Pattern -Force -ErrorAction SilentlyContinue)
    foreach ($match in $matches) {
        $bytes = Get-TreeBytes -Path $match.FullName
        $script:reclaimedBytes += $bytes
        $relative = $match.FullName.Substring($projectRoot.Length).TrimStart('\', '/')
        if ($DryRun) {
            Write-Host ('[dry-run] remove {0} ({1})' -f $relative, (Format-Size $bytes))
        } else {
            Remove-Item -LiteralPath $match.FullName -Recurse -Force -ErrorAction Stop
            Write-Host ('removed {0} ({1})' -f $relative, (Format-Size $bytes))
        }
    }
}

function Preserve-LatestReleaseApk {
    $candidatePaths = @(
        (Join-Path $projectRoot 'app-release.apk'),
        (Join-Path $projectRoot 'mobile\android\app\build\outputs\apk\release\app-release.apk')
    )

    $candidates = @($candidatePaths |
        Where-Object { Test-Path -LiteralPath $_ } |
        ForEach-Object { Get-Item -LiteralPath $_ -Force } |
        Sort-Object LastWriteTimeUtc -Descending)

    if (-not $candidates.Count) { return }

    $source = $candidates[0]
    if ($DryRun) {
        Write-Host ('[dry-run] preserve release APK: {0} -> artifacts\MySpace-latest.apk' -f $source.FullName.Substring($projectRoot.Length).TrimStart('\', '/'))
        return
    }

    New-Item -ItemType Directory -Path $artifactDir -Force | Out-Null
    Copy-Item -LiteralPath $source.FullName -Destination $latestApk -Force
    Write-Host ('preserved release APK -> artifacts\MySpace-latest.apk ({0})' -f (Format-Size $source.Length))
}

$beforeBytes = Get-TreeBytes -Path $projectRoot
$script:reclaimedBytes = [int64]0

Preserve-LatestReleaseApk

$cleanupTargets = @(
    (Join-Path $projectRoot '.tmp-*'),
    (Join-Path $projectRoot '.pytest_cache'),
    (Join-Path $projectRoot 'mobile\.tmp*'),
    (Join-Path $projectRoot 'mobile\dist'),
    (Join-Path $projectRoot 'mobile\dist-test'),
    (Join-Path $projectRoot 'mobile\*.png'),
    (Join-Path $projectRoot 'mobile\*.xml'),
    (Join-Path $projectRoot 'mobile\android\app\build'),
    (Join-Path $projectRoot 'mobile\android\build'),
    (Join-Path $projectRoot 'mobile\android\.gradle'),
    (Join-Path $projectRoot 'mobile\android\.kotlin'),
    (Join-Path $projectRoot 'mobile\android\.tmp-apk-preserve-*'),
    (Join-Path $projectRoot 'frontend\dist'),
    (Join-Path $projectRoot 'backend\test_result.txt'),
    (Join-Path $projectRoot 'frontend\src\*.bak'),
    (Join-Path $projectRoot 'frontend\src\components\*.bak'),
    (Join-Path $projectRoot 'frontend\src\components\icons\*.bak'),
    (Join-Path $projectRoot 'frontend\src\context\*.bak'),
    (Join-Path $projectRoot 'myspace_screen.png'),
    (Join-Path $projectRoot 'app-release.apk')
)

foreach ($target in $cleanupTargets) {
    Remove-CleanupTarget -Pattern $target
}

if ($DryRun) {
    Write-Host ('Dry run complete. Would reclaim approximately {0}.' -f (Format-Size $script:reclaimedBytes))
    exit 0
}

$afterBytes = Get-TreeBytes -Path $projectRoot
$actualReclaimed = [math]::Max(0, $beforeBytes - $afterBytes)
Write-Host ('Workspace cleanup complete. Reclaimed {0}.' -f (Format-Size $actualReclaimed))
Write-Host ('Current workspace size: {0}.' -f (Format-Size $afterBytes))
