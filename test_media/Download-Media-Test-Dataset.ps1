param(
    [string]$OutputDir = (Join-Path $PSScriptRoot "Media-Test-Dataset"),
    [switch]$OpenFolder
)

$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

if (-not (Test-Path -LiteralPath $OutputDir)) {
    New-Item -ItemType Directory -Path $OutputDir | Out-Null
}

$items = @(
    # Real photos - Lorem Picsum
    @{ Name="a.jpg"; Url="https://picsum.photos/1920/1080.jpg?random=101"; Group="Real Photo"; Expected="1920x1080"; Format="JPG" },
    @{ Name="7.jpg"; Url="https://picsum.photos/1080/1920.jpg?random=102"; Group="Real Photo"; Expected="1080x1920"; Format="JPG" },
    @{ Name="square photo 1200x1200.jpg"; Url="https://picsum.photos/1200/1200.jpg?random=103"; Group="Real Photo"; Expected="1200x1200"; Format="JPG" },
    @{ Name="ULTRAWIDE_2560X720.JPG"; Url="https://picsum.photos/2560/720.jpg?random=104"; Group="Real Photo"; Expected="2560x720"; Format="JPG" },
    @{ Name="portrait.tall.image.with.many.dots.jpg"; Url="https://picsum.photos/720/2560.jpg?random=105"; Group="Real Photo"; Expected="720x2560"; Format="JPG" },
    @{ Name="this is a deliberately very long filename to test truncation wrapping sorting tooltips and file operations on a 4k landscape image 3840x2160.jpg"; Url="https://picsum.photos/3840/2160.jpg?random=106"; Group="Real Photo"; Expected="3840x2160"; Format="JPG" },
    @{ Name="007-small.jpg"; Url="https://picsum.photos/320/240.jpg?random=107"; Group="Real Photo"; Expected="320x240"; Format="JPG" },
    @{ Name="odd size [1333x777] (sample).jpg"; Url="https://picsum.photos/1333/777.jpg?random=108"; Group="Real Photo"; Expected="1333x777"; Format="JPG" },

    @{ Name="صورة افقية تجريبية 1600x900.webp"; Url="https://picsum.photos/1600/900.webp?random=109"; Group="Real Photo"; Expected="1600x900"; Format="WebP" },
    @{ Name="mix عربي English portrait 900x1600.webp"; Url="https://picsum.photos/900/1600.webp?random=110"; Group="Real Photo"; Expected="900x1600"; Format="WebP" },
    @{ Name="MiXeD-CaSe_square.WEBP"; Url="https://picsum.photos/1024/1024.webp?random=111"; Group="Real Photo"; Expected="1024x1024"; Format="WebP" },
    @{ Name="panorama__double__underscore__2400x600.webp"; Url="https://picsum.photos/2400/600.webp?random=112"; Group="Real Photo"; Expected="2400x600"; Format="WebP" },

    # Layout / renderer stress cases - Placehold
    @{ Name="wide + plus + signs 4000x400.png"; Url="https://placehold.co/4000x400.png?text=4000x400+Wide"; Group="Layout Stress"; Expected="4000x400"; Format="PNG" },
    @{ Name="tall_400x4000_FINAL_final_v2.png"; Url="https://placehold.co/400x4000.png?text=400x4000+Tall"; Group="Layout Stress"; Expected="400x4000"; Format="PNG" },
    @{ Name="transparent alpha (RGBA) 1200x800.png"; Url="https://placehold.co/1200x800/transparent/000000.png?text=Transparent+PNG"; Group="Transparency"; Expected="1200x800"; Format="PNG" },
    @{ Name="x.gif"; Url="https://placehold.co/32x32.gif?text=32"; Group="Tiny Image"; Expected="32x32"; Format="GIF" },
    @{ Name="AVIF modern format 3000x1000.avif"; Url="https://placehold.co/3000x1000.avif?text=AVIF+3000x1000"; Group="Modern Format"; Expected="3000x1000"; Format="AVIF" },
    @{ Name="vector portrait - spaces - 900x1600.svg"; Url="https://placehold.co/900x1600.svg?text=SVG+900x1600"; Group="Vector"; Expected="900x1600"; Format="SVG" },
    @{ Name="64.png"; Url="https://placehold.co/64x64.png?text=64"; Group="Tiny Image"; Expected="64x64"; Format="PNG" },
    @{ Name="retina@3x density sample.webp"; Url="https://placehold.co/600x400@3x.webp?text=Retina+3x"; Group="Density Stress"; Expected="1800x1200 actual pixels"; Format="WebP" },

    # Codec / edge-format samples - imgproxy/test-images
    @{ Name="animated sample — unicode dash.gif"; Url="https://raw.githubusercontent.com/imgproxy/test-images/main/gif/gif.gif"; Group="Codec Edge"; Expected="492x229"; Format="GIF" },
    @{ Name="codec-edge.avif"; Url="https://raw.githubusercontent.com/imgproxy/test-images/main/avif/avif.avif"; Group="Codec Edge"; Expected="400x300"; Format="AVIF" },
    @{ Name="SVG_sample_with_CAPS.svg"; Url="https://raw.githubusercontent.com/imgproxy/test-images/main/svg/svg.svg"; Group="Codec Edge"; Expected="406x206"; Format="SVG" },
    @{ Name="16-bit.depth.sample.png"; Url="https://raw.githubusercontent.com/imgproxy/test-images/main/png/16-bpp.png"; Group="High Bit Depth"; Expected="600x600"; Format="PNG" },
    @{ Name="alpha & transparency test.bmp"; Url="https://raw.githubusercontent.com/imgproxy/test-images/main/bmp/32-bpp-with-alpha.bmp"; Group="Codec Edge"; Expected="1080x902"; Format="BMP" },
    @{ Name="TIFF 16bpp archival sample.tiff"; Url="https://raw.githubusercontent.com/imgproxy/test-images/main/tiff/16-bpp.tiff"; Group="High Bit Depth"; Expected="73x43"; Format="TIFF" },
    @{ Name="multi image container (ICO).ico"; Url="https://raw.githubusercontent.com/imgproxy/test-images/main/ico/multi-png.ico"; Group="Multi-image Container"; Expected="256x256"; Format="ICO" },
    @{ Name="jpeg-xl.experimental.jxl"; Url="https://raw.githubusercontent.com/imgproxy/test-images/main/jxl/jxl.jxl"; Group="Modern Format"; Expected="924x1386"; Format="JXL" },
    @{ Name="HEIF sample 01.heif"; Url="https://raw.githubusercontent.com/imgproxy/test-images/main/heif/heif.heif"; Group="Modern Format"; Expected="640x426"; Format="HEIF" },
    @{ Name="iOS 26 HEIC — كاميرا.heic"; Url="https://raw.githubusercontent.com/imgproxy/test-images/main/heif/ios26.heic"; Group="Modern Format"; Expected="3024x4032"; Format="HEIC" }
)

function Download-File {
    param(
        [string]$Url,
        [string]$Destination
    )

    $headers = @{
        "User-Agent" = "Mozilla/5.0 Media-Test-Dataset-Downloader/1.0"
        "Accept" = "*/*"
    }

    $lastError = $null

    for ($attempt = 1; $attempt -le 3; $attempt++) {
        try {
            Invoke-WebRequest -Uri $Url -OutFile $Destination -Headers $headers -UseBasicParsing -MaximumRedirection 10 -TimeoutSec 90
            if ((Test-Path -LiteralPath $Destination) -and ((Get-Item -LiteralPath $Destination).Length -gt 0)) {
                return $true
            }
            throw "Downloaded file is empty."
        }
        catch {
            $lastError = $_
            if (Test-Path -LiteralPath $Destination) {
                Remove-Item -LiteralPath $Destination -Force -ErrorAction SilentlyContinue
            }
            Start-Sleep -Seconds (2 * $attempt)
        }
    }

    Write-Warning ("Failed: {0}`n  {1}" -f $Url, $lastError.Exception.Message)
    return $false
}

Write-Host ""
Write-Host "Media Test Dataset Downloader" -ForegroundColor Cyan
Write-Host "Output: $OutputDir"
Write-Host "Files:  $($items.Count)"
Write-Host ""

$results = @()
$index = 0

foreach ($item in $items) {
    $index++
    $dest = Join-Path $OutputDir $item.Name

    Write-Progress -Activity "Downloading media test dataset" `
        -Status "$index / $($items.Count) - $($item.Name)" `
        -PercentComplete (($index / $items.Count) * 100)

    if ((Test-Path -LiteralPath $dest) -and ((Get-Item -LiteralPath $dest).Length -gt 0)) {
        Write-Host ("[{0:00}/{1}] SKIP  {2}" -f $index, $items.Count, $item.Name) -ForegroundColor DarkGray
        $ok = $true
        $status = "Existing"
    }
    else {
        Write-Host ("[{0:00}/{1}] GET   {2}" -f $index, $items.Count, $item.Name)
        $ok = Download-File -Url $item.Url -Destination $dest
        $status = if ($ok) { "Downloaded" } else { "Failed" }

        if ($ok) {
            $sizeKB = [math]::Round((Get-Item -LiteralPath $dest).Length / 1KB, 1)
            Write-Host ("           OK - {0} KB" -f $sizeKB) -ForegroundColor Green
        }
        else {
            Write-Host "           FAILED" -ForegroundColor Red
        }
    }

    $bytes = 0
    if (Test-Path -LiteralPath $dest) {
        $bytes = (Get-Item -LiteralPath $dest).Length
    }

    $results += [PSCustomObject]@{
        FileName     = $item.Name
        NameLength   = $item.Name.Length
        Format       = $item.Format
        TestGroup    = $item.Group
        Expected     = $item.Expected
        Status       = $status
        Bytes        = $bytes
        SourceURL    = $item.Url
    }
}

Write-Progress -Activity "Downloading media test dataset" -Completed

$manifestPath = Join-Path $OutputDir "_manifest.csv"
$results | Export-Csv -Path $manifestPath -NoTypeInformation -Encoding UTF8

$readmePath = Join-Path $OutputDir "_README.txt"
@"
MEDIA TEST DATASET
==================

This folder was created for testing a media/image viewer.

It intentionally mixes:
- JPG, PNG, WebP, GIF, AVIF, SVG
- BMP, TIFF, ICO, JPEG XL (JXL), HEIF and HEIC
- landscape, portrait, square, ultra-wide and ultra-tall images
- 4K and very small images
- transparency
- high bit-depth samples
- vector images
- modern / less commonly supported codecs
- very short, very long, Arabic/Unicode, spaced, dotted and symbol-heavy filenames

Important:
Some edge formats may NOT open in Windows Photos by default.
That is useful here: your media app should either render them correctly
or fail gracefully without crashing.

See _manifest.csv for every file, source, format and expected test role.

Sources:
- Lorem Picsum: https://picsum.photos/
- Placehold: https://placehold.co/
- imgproxy test-images: https://github.com/imgproxy/test-images
"@ | Set-Content -Path $readmePath -Encoding UTF8

$successCount = @($results | Where-Object { $_.Status -ne "Failed" }).Count
$failCount = @($results | Where-Object { $_.Status -eq "Failed" }).Count

Write-Host ""
Write-Host "Finished." -ForegroundColor Cyan
Write-Host "Successful / existing: $successCount"
Write-Host "Failed:                $failCount"
Write-Host "Manifest:              $manifestPath"
Write-Host ""
if ($OpenFolder) {
    Write-Host "Opening folder..." -ForegroundColor Cyan
    Start-Process explorer.exe $OutputDir
}
