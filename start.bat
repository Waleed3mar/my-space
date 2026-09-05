@echo off
title My Space - Launcher
cd /d "%~dp0"

echo ====================================
echo       My Space - Starting...
echo ====================================
echo.

:: Kill any old processes on ports 8000 / 5173
echo [1/3] Cleaning up old processes...
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":8000 :5173" 2^>nul') do (
    taskkill /PID %%a /F >nul 2>&1
)
timeout /t 1 /nobreak >nul

:: Show local IP for mobile access
echo [2/3] Your local IP address:
for /f "tokens=4 delims= " %%i in ('route print ^| findstr /C:"0.0.0.0" ^| findstr /V "127.0.0.1" ^| findstr /V "::"') do (
    echo   =^> http://%%i:5173
    goto :found_ip
)
:found_ip

echo.
echo [3/3] Launching application...
echo.
echo ====================================
echo  Access from this PC:  http://localhost:5173
echo  Access from mobile:   http://[YOUR-IP]:5173
echo ====================================
echo.

:: Start the app
npm start
