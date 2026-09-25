@echo off
title My Space - Stop Browser Servers
cd /d "%~dp0"

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\stop_my_space.ps1"
set "EXIT_CODE=%ERRORLEVEL%"

echo.
if "%EXIT_CODE%"=="0" (
    echo My Space servers are stopped.
) else (
    echo My Space stop command finished with warnings or errors.
)
echo.
pause
exit /b %EXIT_CODE%
