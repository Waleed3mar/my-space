@echo off
title My Space - Launcher
cd /d "%~dp0"

echo ====================================
echo       My Space - Starting...
echo ====================================
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start_my_space.ps1" -Mode Desktop
