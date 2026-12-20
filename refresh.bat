@echo off
setlocal DisableDelayedExpansion
cd /d "%~dp0"
rem Public snapshot ships prebuilt game data and charts, not the full master archive.
node tools\refresh.mjs --skip-data %*
set "result=%errorlevel%"
pause
exit /b %result%
