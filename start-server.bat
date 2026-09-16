@echo off
title My Space - Browser Servers
cd /d "%~dp0"

echo ====================================
echo    My Space - Browser Mode
echo ====================================
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start_my_space.ps1" -Mode Browser
