"""本機 OtoNote 同步。帳號驗證只在發行版的獨立登入頁進行。"""
import hashlib
import http.client
import json
import secrets
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parent.parent
VERSION = 'v0.2.0-alpha.2'
INSTALL = ROOT / 'import' / f'OtoNote-{VERSION}'
WINDOWS = 'ournotes-growth-windows-x64'
WINDOWS_URL = f'https://github.com/stonesver/ournotes-growth-exporter/releases/download/{VERSION}/{WINDOWS}.zip'
WINDOWS_SHA256 = '75fbb5eec1ac9adc752c7738acb01e97e6d654e109903b82f05025c05e2c70a0'
HIDDEN = getattr(subprocess, 'CREATE_NO_WINDOW', 0)
LOGIN = {'starting', 'installing', 'waiting', 'reading', 'retry'}
ACTIVE = LOGIN | {'checking', 'challenge', 'songs', 'event', 'publishing'}


class SyncError(Exception):
    """只提供可向使用者顯示的訊息。外部程式的輸出不傳回介面，refresh.mjs 只取 @error 那一行。"""


def ensure_windows_exporter(progress, cancelled):
    # 保留手動安裝與繁中登入頁。既有目錄一律交由 check_exporter 核對。
    target = INSTALL / WINDOWS
    if (sys.platform != 'win32' or cancelled.is_set() or target.exists()
            or (INSTALL / 'ournotes-growth-source').is_dir()):
        return
    if platform.machine().lower() not in ('amd64', 'x86_64'):
        raise SyncError('OtoNote 自動安裝僅支援 Windows x64，請改用網頁匯入養成 JSON。')
    progress('installing')
    try:
        INSTALL.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=INSTALL) as tmp:
            archive = Path(tmp) / 'download.zip'
            local = INSTALL / f'{WINDOWS}.zip'
            digest = hashlib.sha256()
            with (local.open('rb') if local.is_file() else urllib.request.urlopen(WINDOWS_URL, timeout=30)) as src:
                with archive.open('wb') as dst:
                    while chunk := src.read(256 * 1024):
                        if cancelled.is_set():
                            return
                        if dst.tell() + len(chunk) > 24 * 1024 * 1024:
                            raise SyncError('OtoNote 安裝檔大小異常，請核對官方 ZIP。')
                        digest.update(chunk)
                        dst.write(chunk)
            if digest.hexdigest() != WINDOWS_SHA256:
                raise SyncError(f'OtoNote 安裝檔驗證失敗，請確認 {VERSION} 的官方 ZIP 後再試。')
            # 僅解壓已固定摘要的官方檔案，完整解壓後才移入正式位置。
            with zipfile.ZipFile(archive) as package:
                package.extractall(tmp)
            if not cancelled.is_set() and not target.exists():
                (Path(tmp) / WINDOWS).rename(target)
    except (OSError, http.client.HTTPException, zipfile.BadZipFile) as exc:
        if cancelled.is_set():
            return
        raise SyncError(f'OtoNote 自動安裝失敗，請檢查網路和寫入權限，或依更新說明手動安裝 {VERSION}。') from exc


def check_exporter():
    # 清單摘要取自已核對 GitHub 發行檔 SHA-256 的 ZIP。
    source = INSTALL / 'ournotes-growth-source'
    if source.is_dir():
        label = '原始碼'
        install = source
        manifest_sha = 'f9454d64104b88a62f09ae26913baef4708606557b15e1fdadfb76405749c4d8'
        runtime = INSTALL / 'theme-env' / ('Scripts/python.exe' if sys.platform == 'win32' else 'bin/python')
        if not runtime.is_file():
            raise SyncError('找不到 OtoNote 繁中登入頁的 Python 環境，請依更新說明安裝。')
        command = [str(runtime), '-I', '-B', str(ROOT / 'tools/otonote_theme.py'), str(source), '--open-browser']
    elif sys.platform == 'win32':
        label = 'Windows x64'
        install = INSTALL / WINDOWS
        manifest_sha = '549d25a6d1fb8dcd31b06383b2d6cdb3d5a22a76da04fe06929dc7cce4274068'
        command = [str(install / 'runtime/python.exe'), '-I', '-B', str(install / 'launcher.py')]
    elif sys.platform == 'darwin' and platform.machine() == 'arm64':
        label = 'macOS Apple Silicon'
        install = INSTALL / 'ournotes-growth-macos-arm64'
        manifest_sha = 'ca0bed5066a4cdf2898728ca9e6fb3bcf7bd2db84185b660a140e2a3055273dc'
        command = [str(install / 'OurNotesGrowth'), '--open-browser']
    else:
        raise SyncError('這台電腦無法使用 OtoNote 本機登入。請從 OtoNote 網頁匯出養成備份，並在「帳號資料」匯入 JSON。')

    manifest = install / 'FILES.sha256.json'
    if not manifest.is_file():
        raise SyncError(f'找不到 OtoNote {label} 版，請依更新說明安裝 {VERSION}。')
    raw = manifest.read_bytes()
    if hashlib.sha256(raw).hexdigest() != manifest_sha:
        raise SyncError('OtoNote 發行清單版本不符，請核對安裝檔。')
    files = json.loads(raw)
    for name, digest in files.items():
        path = install / name
        if (not path.is_file() or path.resolve() != path or
                hashlib.sha256(path.read_bytes()).hexdigest() != digest):
            raise SyncError('OtoNote 元件不完整或已變更，請重新解壓原版。')
    # 啟動目錄亦在內嵌 Python 的模組搜尋路徑。
    for path in install.rglob('*'):
        if path.is_file() and path != manifest and path.relative_to(install).as_posix() not in files:
            raise SyncError('OtoNote 目錄含額外檔案，請使用乾淨的發行版目錄。')
    return install, command


def refresh(output, progress, account_only):
    command = ['node', str(ROOT / 'tools/refresh.mjs'), '--skip-data', '--account', str(output), '--sync-status']
    if account_only:
        command.append('--account-only')
    # 只解析本專案輸出的進度代碼與中止原因，不回傳卡庫或外部程式的日誌。
    reason = None
    with subprocess.Popen(
        command,
        cwd=ROOT, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        text=True, encoding='utf-8', errors='replace', creationflags=HIDDEN,
    ) as child:
        for line in child.stdout:
            if line.startswith('@sync '):
                stage = line[6:].strip()
                if stage in ACTIVE - LOGIN:
                    progress(stage)
            elif line.startswith('@error '):
                try:
                    reason = json.loads(line[7:])
                except ValueError:
                    pass
        if child.wait() != 0:
            if isinstance(reason, str) and reason.strip():
                raise SyncError('更新中止：' + reason.strip()[:300])
            raise SyncError('更新中止。請確認台港澳服、匯出資料完整且沒有倒退，並確認卡表支援最新卡片。')


class AccountSync:
    def __init__(self):
        self.lock = threading.Lock()
        self.cancelled = threading.Event()
        self.status = {'stage': 'idle', 'job': 0}
        self.worker = None

    def snapshot(self):
        with self.lock:
            return dict(self.status)

    def start(self, account_only=False):
        with self.lock:
            if self.status['stage'] in ACTIVE:
                return False
            self.cancelled.clear()
            self.status = {'stage': 'starting', 'job': secrets.token_hex(16), 'accountOnly': account_only}
            self.worker = threading.Thread(target=self._run, name='OtoNote', daemon=True)
            self.worker.start()
            return True

    def cancel(self):
        with self.lock:
            if self.status['stage'] not in LOGIN:
                return False
            self.cancelled.set()
            return True

    def _set(self, stage, **details):
        with self.lock:
            self.status = {'stage': stage, 'job': self.status['job'], 'accountOnly': self.status['accountOnly'], **details}

    def _login(self, install, command, output, status):
        child = subprocess.Popen(
            [*command, '--output', str(output), '--status-file', str(status)],
            cwd=install, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL, creationflags=HIDDEN)
        deadline = time.monotonic() + 900
        try:
            while not self.cancelled.wait(0.4):
                if child.poll() is not None:
                    raise SyncError('OtoNote 未能啟動或已關閉，請重新同步。')
                if time.monotonic() >= deadline:
                    raise SyncError('等待登入已超過 15 分鐘，請重新同步。')
                try:
                    stage = json.loads(status.read_text(encoding='utf-8'))['stage']
                except (OSError, ValueError, KeyError):
                    continue  # 工具正在寫入狀態
                if stage == 'complete' and output.is_file():
                    # 讓 OtoNote 先完成對登入分頁的回應。
                    self.cancelled.wait(1)
                    return
                self._set({'waiting': 'waiting', 'failed': 'retry'}.get(stage, 'reading'))
        finally:
            if child.poll() is None:
                child.terminate()
                try:
                    child.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait()

    def _run(self):
        try:
            if not shutil.which('node'):
                raise SyncError('找不到 Node.js，請先安裝 Node.js 20 以上版本。')
            ensure_windows_exporter(self._set, self.cancelled)
            if self.cancelled.is_set():
                self._set('cancelled')
                return
            install, command = check_exporter()
            with tempfile.TemporaryDirectory(prefix='ournotes-sync-') as tmp:
                output = Path(tmp) / 'growth.json'
                if not self.cancelled.is_set():
                    self._login(install, command, output, Path(tmp) / 'status.json')
                with self.lock:
                    if self.cancelled.is_set():
                        self.status['stage'] = 'cancelled'
                        return
                    self.status['stage'] = 'checking'
                    account_only = self.status['accountOnly']
                refresh(output, self._set, account_only)
            self._set('done')
        except SyncError as e:
            self._set('error', message=str(e))
        except Exception:
            self._set('error', message='同步程序發生錯誤，請檢查本機 OtoNote、Node.js 及檔案權限。')
