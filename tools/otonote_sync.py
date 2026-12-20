"""本機 OtoNote 同步。帳號驗證只在發行版的獨立登入頁進行。"""
import hashlib
import json
import secrets
from pathlib import Path
import shutil
import subprocess
import tempfile
import threading
import time

ROOT = Path(__file__).resolve().parent.parent
INSTALL = ROOT / 'import/OtoNote-v0.2.0-alpha.2/ournotes-growth-windows-x64'
# 由核對 GitHub 發行檔 SHA-256 後的 Windows x64 ZIP 取得。
MANIFEST_SHA = '549d25a6d1fb8dcd31b06383b2d6cdb3d5a22a76da04fe06929dc7cce4274068'
HIDDEN = getattr(subprocess, 'CREATE_NO_WINDOW', 0)
LOGIN = {'starting', 'waiting', 'reading', 'retry'}
ACTIVE = LOGIN | {'checking', 'challenge', 'songs', 'event', 'publishing'}


class SyncError(Exception):
    """只提供可向使用者顯示的訊息，子程序輸出不傳回介面。"""


def check_exporter():
    manifest = INSTALL / 'FILES.sha256.json'
    if not manifest.is_file():
        raise SyncError('找不到 OtoNote Windows 版，請依更新說明安裝 v0.2.0-alpha.2。')
    raw = manifest.read_bytes()
    if hashlib.sha256(raw).hexdigest() != MANIFEST_SHA:
        raise SyncError('OtoNote 發行清單版本不符，請核對安裝檔。')
    files = json.loads(raw)
    for name, digest in files.items():
        path = INSTALL / name
        if (not path.is_file() or path.resolve() != path or
                hashlib.sha256(path.read_bytes()).hexdigest() != digest):
            raise SyncError('OtoNote 元件不完整或已變更，請重新解壓原版。')
    # 啟動目錄亦在內嵌 Python 的模組搜尋路徑。
    for path in INSTALL.rglob('*'):
        if path.is_file() and path != manifest and path.relative_to(INSTALL).as_posix() not in files:
            raise SyncError('OtoNote 目錄含額外檔案，請使用乾淨的發行版目錄。')


def launch_exporter(output, status):
    return subprocess.Popen(
        [str(INSTALL / 'runtime/python.exe'), '-I', '-B', str(INSTALL / 'launcher.py'),
         '--output', str(output), '--status-file', str(status)],
        cwd=INSTALL, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL, creationflags=HIDDEN)


def refresh(output, progress):
    # 只解析本專案輸出的進度代碼，不回傳卡庫或外部程式的日誌。
    with subprocess.Popen(
        ['node', str(ROOT / 'tools/refresh.mjs'), '--skip-data', '--account', str(output), '--sync-status'],
        cwd=ROOT, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        text=True, encoding='utf-8', errors='replace', creationflags=HIDDEN,
    ) as child:
        for line in child.stdout:
            if line.startswith('@sync '):
                stage = line[6:].strip()
                if stage in ACTIVE - LOGIN:
                    progress(stage)
        if child.wait() != 0:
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

    def start(self):
        with self.lock:
            if self.status['stage'] in ACTIVE:
                return False
            self.cancelled.clear()
            self.status = {'stage': 'starting', 'job': secrets.token_hex(16)}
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
            self.status = {'stage': stage, 'job': self.status['job'], **details}

    def _login(self, output, status):
        child = launch_exporter(output, status)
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
            check_exporter()
            if not shutil.which('node'):
                raise SyncError('找不到 Node.js，請先安裝 Node.js 20 以上版本。')
            with tempfile.TemporaryDirectory(prefix='ournotes-sync-') as tmp:
                output = Path(tmp) / 'growth.json'
                if not self.cancelled.is_set():
                    self._login(output, Path(tmp) / 'status.json')
                with self.lock:
                    if self.cancelled.is_set():
                        self.status['stage'] = 'cancelled'
                        return
                    self.status['stage'] = 'checking'
                refresh(output, self._set)
            self._set('done')
        except SyncError as e:
            self._set('error', message=str(e))
        except Exception:
            self._set('error', message='同步程序發生錯誤，請檢查本機 OtoNote、Node.js 及檔案權限。')
