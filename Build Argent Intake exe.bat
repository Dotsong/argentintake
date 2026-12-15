@echo off
setlocal
title Build ArgentIntake.exe
cd /d "%~dp0"
echo ============================================================
echo  Building ArgentIntake.exe
echo  This takes 1-3 minutes and needs an internet connection the
echo  first time (to download the free PyInstaller packaging tool).
echo ============================================================
echo.

tasklist /FI "IMAGENAME eq ArgentIntake.exe" 2>nul | find /I "ArgentIntake.exe" >nul
if not errorlevel 1 (
  echo ArgentIntake.exe is running. Close its window first, then run this again.
  goto end
)

set "PY="
where py >nul 2>nul && set "PY=py -3"
if not defined PY where python >nul 2>nul && set "PY=python"
if not defined PY (
  echo Python was not found. Install it from https://www.python.org/downloads/windows/
  echo and tick "Add python.exe to PATH", then run this again.
  goto end
)

echo [1/3] Installing PyInstaller...
%PY% -m pip install --user --upgrade --disable-pip-version-check pyinstaller
if errorlevel 1 goto fail

set "WORK=%TEMP%\argentintake-build"
echo.
echo [2/3] Packaging the app...
%PY% -m PyInstaller --noconfirm --clean --onefile --console ^
  --name ArgentIntake ^
  --add-data "%~dp0static;static" ^
  --paths "%~dp0." ^
  --distpath "%WORK%\dist" --workpath "%WORK%\build" --specpath "%WORK%" ^
  "%~dp0server.py"
if errorlevel 1 goto fail

echo.
echo [3/3] Copying ArgentIntake.exe into this folder...
copy /Y "%WORK%\dist\ArgentIntake.exe" "%~dp0ArgentIntake.exe" >nul
if errorlevel 1 goto fail
(
  echo @echo off
  echo cd /d "%%~dp0"
  echo "%%~dp0ArgentIntake.exe" --lan
) > "%~dp0Argent Intake (network intake).bat"
rmdir /S /Q "%WORK%" 2>nul

echo.
echo ============================================================
echo  Done!  ArgentIntake.exe is in this folder.
echo  Double-click it to start. It uses the same "data" folder,
echo  so all your clients, cases and notes are still there.
echo  For tablet intake forms, use "Argent Intake (network intake).bat".
echo ============================================================
goto end

:fail
echo.
echo Something went wrong - see the messages above.
echo Common fixes: check your internet connection, or close any
echo running copy of Argent Intake and try again.

:end
echo.
pause
