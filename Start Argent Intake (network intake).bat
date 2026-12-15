@echo off
title Argent Intake (network intake on)
cd /d "%~dp0"
where py >nul 2>nul && (py -3 server.py --lan & goto end)
where python >nul 2>nul && (python server.py --lan & goto end)
echo.
echo  Python was not found.
echo  Install it from https://www.python.org/downloads/windows/
echo  and tick "Add python.exe to PATH" during setup, then run this again.
echo.
:end
pause
