@echo off
rem Double-click to start the local server (tools/serve.py) and open the team builder in your browser.
rem The server only listens on 127.0.0.1 (this PC). Close this window to stop it.
cd /d "%~dp0"
set PORT=8000
echo Starting local server: http://127.0.0.1:%PORT%/web/
echo Close this window to stop it.
start "" /b cmd /c "timeout /t 2 >nul & start "" http://127.0.0.1:%PORT%/web/"
where python >nul 2>nul
if %errorlevel%==0 (
  python tools\serve.py --port %PORT%
) else (
  py tools\serve.py --port %PORT%
)
pause
