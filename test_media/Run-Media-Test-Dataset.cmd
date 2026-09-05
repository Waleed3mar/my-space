@echo off
setlocal
cd /d "%~dp0"
echo.
echo Starting Media Test Dataset Downloader...
echo.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Download-Media-Test-Dataset.ps1" -OpenFolder
echo.
if errorlevel 1 (
  echo The script ended with an error.
  pause
)
endlocal
