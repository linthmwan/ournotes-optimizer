@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0"
rem 要實際執行才算數：沒裝 Python 的 Windows 也有一個只會開啟商店的 python.exe。
set "PY="
py -3 -c "import sys; sys.exit(sys.version_info < (3, 8))" >nul 2>nul && set "PY=py -3"
if not defined PY call python -c "import sys; sys.exit(sys.version_info < (3, 8))" >nul 2>nul && set "PY=python"
if not defined PY (
  echo 需要 Python 3.8 以上。請到 https://www.python.org/downloads/ 安裝，再重新開啟 start.bat。
  pause
  exit /b 1
)
echo 正在開啟工作台，使用期間請保留這個視窗。
call %PY% -B tools\serve.py --open-local --quiet %*
if errorlevel 1 pause
