@echo off
cd /d "%~dp0"
echo Connecting to the Our Notes online team builder.
echo Leave this window open while syncing. Close it to stop the helper.
where python >nul 2>nul
if %errorlevel%==0 (
  python -B tools\serve.py --open-online --quiet
) else (
  py -3 -B tools\serve.py --open-online --quiet
)
if errorlevel 1 pause
