@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0"
if not "%~2"=="" goto usage
if "%~1"=="" goto latest
if /i not "%~x1"==".json" goto usage
node tools\refresh.mjs --skip-data --account "%~f1"
goto done
:latest
node tools\refresh.mjs --skip-data
:done
if errorlevel 1 goto failed
echo 已更新帳號與推薦隊，正在開啟工作台，請保留伺服器視窗。
where python >nul 2>nul
if errorlevel 1 (
  py -3 tools\serve.py --open-account
) else (
  python tools\serve.py --open-account
)
if errorlevel 1 goto failed
exit /b 0
:usage
echo 請雙擊更新，或拖入一份 OtoNote 養成 JSON。
:failed
pause
exit /b 1
