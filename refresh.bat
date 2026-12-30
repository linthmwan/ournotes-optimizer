@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0"
node -e "process.exit(parseInt(process.versions.node) < 20 ? 1 : 0)" >nul 2>nul
if errorlevel 1 (
  echo 需要 Node.js 20 以上。請到 https://nodejs.org/ 安裝 LTS 版，再重新執行一次。
  goto failed
)
rem Public snapshot ships prebuilt game data and charts, not the full master archive.
node tools\refresh.mjs --skip-data %*
set "result=%errorlevel%"
pause
exit /b %result%
:failed
pause
exit /b 1
