@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title PadLink Setup

rem ---------------------------------------------------------------------------
rem  PadLink one-time setup.
rem  Needs administrator rights (virtual controller driver + firewall rule),
rem  so it re-launches itself elevated when started normally.
rem ---------------------------------------------------------------------------

net session >nul 2>&1
if errorlevel 1 (
  echo Requesting administrator rights...
  powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

echo ==================================================================
echo   PadLink setup
echo ==================================================================
echo.

rem ---- 1. Python environment ------------------------------------------------
if not exist ".venv\Scripts\python.exe" (
  echo [1/4] Creating the Python environment...
  where py >nul 2>&1
  if not errorlevel 1 (
    py -3 -m venv .venv
  ) else (
    python -m venv .venv
  )
  if not exist ".venv\Scripts\python.exe" (
    echo   ERROR: Python 3 was not found. Install Python 3.12 from https://www.python.org/downloads/
    echo          and run setup.bat again.
    goto :fail
  )
) else (
  echo [1/4] Python environment already exists.
)

rem ---- 2. Python packages ---------------------------------------------------
echo [2/4] Installing Python packages...
".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -q -r requirements.txt
if errorlevel 1 (
  echo   ERROR: Could not install the Python packages. Check your internet connection.
  goto :fail
)
echo ok> ".venv\.padlink-deps"

rem ---- 3. ViGEmBus virtual gamepad driver -----------------------------------
echo [3/4] Virtual Xbox 360 controller driver ^(ViGEmBus^)...
sc.exe query ViGEmBus >nul 2>&1
if not errorlevel 1 (
  echo   Already installed.
) else (
  where winget >nul 2>&1
  if errorlevel 1 (
    echo   winget is not available on this PC. Install ViGEmBus manually from:
    echo     https://github.com/nefarius/ViGEmBus/releases
  ) else (
    winget install --id ViGEm.ViGEmBus --exact --silent --accept-package-agreements --accept-source-agreements
    if errorlevel 1 (
      echo   Automatic install failed. Install ViGEmBus manually from:
      echo     https://github.com/nefarius/ViGEmBus/releases
    ) else (
      echo   Installed.
    )
  )
)

rem ---- 4. Windows Firewall rule ---------------------------------------------
echo [4/4] Allowing PadLink through Windows Firewall ^(TCP 8765^)...
netsh advfirewall firewall delete rule name="PadLink Controller" >nul 2>&1
netsh advfirewall firewall add rule name="PadLink Controller" dir=in action=allow protocol=TCP localport=8765 profile=private,public >nul
if errorlevel 1 (
  echo   WARNING: could not add the firewall rule. Allow Python on networks when Windows asks.
) else (
  echo   Firewall rule added.
)

echo.
echo ==================================================================
echo   Setup complete.
echo   Now start the receiver by double-clicking  start.bat
echo ==================================================================
echo.
pause
exit /b 0

:fail
echo.
echo   Setup did not finish. Fix the problem above and run setup.bat again.
echo.
pause
exit /b 1
