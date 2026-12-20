@echo off
cd /d "%~dp0"
echo Opening the local Our Notes team builder...
echo Keep this window open while using OtoNote.
where python >nul 2>nul
if %errorlevel%==0 (
  python -B tools\serve.py --open-local --quiet
) else (
  py -3 -B tools\serve.py --open-local --quiet
)
if errorlevel 1 pause
