@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0"
if not "%~2"=="" goto usage
if not "%~1"=="" if /i not "%~x1"==".json" goto usage
node -e "process.exit(parseInt(process.versions.node) < 20 ? 1 : 0)" >nul 2>nul
if errorlevel 1 (
  echo 需要 Node.js 20 以上。請到 https://nodejs.org/ 安裝 LTS 版，再重新執行一次。
  goto failed
)
if "%~1"=="" goto latest
node tools\refresh.mjs --skip-data --account "%~f1"
goto done
:latest
node tools\refresh.mjs --skip-data
:done
if errorlevel 1 goto failed
rem 要實際執行才算數：沒裝 Python 的 Windows 也有一個只會開啟商店的 python.exe。
set "PY="
py -3 -c "import sys; sys.exit(sys.version_info < (3, 8))" >nul 2>nul && set "PY=py -3"
if not defined PY call python -c "import sys; sys.exit(sys.version_info < (3, 8))" >nul 2>nul && set "PY=python"
if not defined PY (
  echo 帳號與推薦隊已更新，但工作台需要 Python 3.8 以上才能開啟。
  echo 請到 https://www.python.org/downloads/ 安裝，再開啟 start.bat，按「帳號資料」的「載入我的帳號」。
  goto failed
)
echo 已更新帳號與推薦隊，正在開啟工作台，請保留伺服器視窗。
call %PY% tools\serve.py --open-account
if errorlevel 1 goto failed
exit /b 0
:usage
echo 請雙擊更新，或拖入一份 OtoNote 養成 JSON。
:failed
pause
exit /b 1
