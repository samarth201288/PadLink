@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title PadLink

rem ---------------------------------------------------------------------------
rem  PadLink launcher - starts the receiver on this PC.
rem  First run creates the Python environment and installs the packages.
rem ---------------------------------------------------------------------------

if not exist ".venv\Scripts\python.exe" (
  echo Creating the Python environment ^(first run only^)...
  where py >nul 2>&1
  if not errorlevel 1 (
    py -3 -m venv .venv
  ) else (
    python -m venv .venv
  )
)
if not exist ".venv\Scripts\python.exe" (
  echo.
  echo   Python 3 was not found.
  echo   Install Python 3.12 from https://www.python.org/downloads/ ^(tick "Add python.exe to PATH"^)
  echo   and run start.bat again.
  echo.
  pause
  exit /b 1
)

if not exist ".venv\.padlink-deps" (
  echo Installing Python packages ^(first run only^)...
  ".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -q -r requirements.txt
  if errorlevel 1 (
    echo.
    echo   Could not install the Python packages. Check your internet connection and try again.
    echo.
    pause
    exit /b 1
  )
  echo ok> ".venv\.padlink-deps"
)

rem  Any extra arguments are passed to the server, e.g.  start.bat --no-qr --port 9000
".venv\Scripts\python.exe" server\server.py %*
set "EXITCODE=%ERRORLEVEL%"

if not "%EXITCODE%"=="0" (
  echo.
  echo   PadLink stopped with an error ^(code %EXITCODE%^). Read the message above.
  echo.
  pause
)
exit /b %EXITCODE%
