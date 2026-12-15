@echo off
title Argent Intake - example cases
cd /d "%~dp0"
where py >nul 2>nul && (py -3 tools\example_cases.py --remove & goto end)
where python >nul 2>nul && (python tools\example_cases.py --remove & goto end)
echo Python was not found. Install it from https://www.python.org/downloads/windows/
:end
pause
