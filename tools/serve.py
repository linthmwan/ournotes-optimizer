#!/usr/bin/env python3
"""本機伺服器：提供專案的靜態檔（不快取），以及一個只收圖片／影片的上傳 API（目前沒有頁面使用）。

用法：python tools/serve.py [--port 8000]（start.bat 會幫你執行；Mac／Linux 用 python3）
安全設計（tests/serve.test.mjs 逐項測試）：
  1. 只聽 127.0.0.1：同一個網路的其他裝置連不到。
  2. 只接受 Host 為 127.0.0.1:<port> 或 localhost:<port> 的請求（防 DNS rebinding）。
  3. 上傳需要 Origin＝本站，以及伺服器啟動時產生的隨機 token（頁面從同源的 /api/token 取得；別的網站讀不到）。
  4. 只收 png／jpg／webp／mp4／mov／webm：副檔名、Content-Type、檔頭 magic bytes 三者都要對。
  5. 單檔大小上限、import/ 總量上限。
  6. 檔名消毒：只留檔名本身、去掉路徑與控制字元、限制長度、不覆蓋；最後確認寫入位置在 import/ 裡。
  7. 只寫不讀：不提供列出或下載 import/ 的方法；伺服器不執行任何上傳的內容。
     靜態檔採白名單：只有 /、/index.html、web/、src/ 讀得到，其餘（import/、.git/、tools/、validation/…）一律 404，也不列目錄。
     判斷的對象是解開 %xx 與 ../ 之後真正要開的檔案，不是網址字串，所以 /./import/、/web/..%2fimport/ 這類繞道寫法無效。
     唯一例外是 PRESETS 的三個固定網址：import/local-presets/ 有同名檔時改讀那一份（本機卡庫優先）。
只用 Python 標準函式庫。
"""
import argparse
import http.server
import json
import os
import re
import secrets
import socketserver
import subprocess
import threading
import sys
import time
import unicodedata
import urllib.parse
from http.client import HTTPConnection, HTTPException
from pathlib import Path
from otonote_sync import ACTIVE, AccountSync

ROOT = Path(__file__).resolve().parent.parent
PRESETS = {f'/web/presets/{name}.json' for name in ('my-account', 'song-table', 'event-table')}


def preset_path(url):
    # 僅映射這三份工作台資料，其他 import/ 內容仍不可直接讀取。
    base = ROOT / 'import/local-presets'
    local = base / Path(url).name
    try:
        # 比對解析後的上層資料夾，不比對整條路徑：import/ 是連到別顆磁碟的連結、或路徑中途有連結（macOS 的 /var）時仍讀得到本機卡庫；
        # 卡庫檔本身是連到別處的連結則不採用，退回範例。
        if local.is_file() and local.resolve().parent == base.resolve():
            return local
    except OSError:
        pass
    return ROOT / url.lstrip('/')

# 副檔名 → (允許的 Content-Type, 檔頭檢查)
def _png(b): return b.startswith(b'\x89PNG\r\n\x1a\n')
def _jpg(b): return b.startswith(b'\xff\xd8\xff')
def _webp(b): return len(b) >= 12 and b[:4] == b'RIFF' and b[8:12] == b'WEBP'
def _mp4(b): return len(b) >= 12 and b[4:8] == b'ftyp'
def _mov(b): return len(b) >= 12 and b[4:8] in (b'ftyp', b'moov', b'mdat', b'wide', b'free', b'skip', b'pnot')
def _webm(b): return b.startswith(b'\x1a\x45\xdf\xa3')

ALLOWED = {
    '.png': ({'image/png'}, _png),
    '.jpg': ({'image/jpeg'}, _jpg),
    '.jpeg': ({'image/jpeg'}, _jpg),
    '.webp': ({'image/webp'}, _webp),
    '.mp4': ({'video/mp4'}, _mp4),
    '.mov': ({'video/quicktime'}, _mov),
    '.webm': ({'video/webm'}, _webm),
}
WINDOWS_RESERVED = {'CON', 'PRN', 'AUX', 'NUL', *(f'COM{i}' for i in range(1, 10)), *(f'LPT{i}' for i in range(1, 10))}


def sanitize_filename(raw: str):
    """回傳 (安全的檔名主體, 小寫副檔名)。不合法時丟 ValueError。"""
    name = urllib.parse.unquote(raw or '')
    name = re.split(r'[\\/]', name)[-1]  # 只留檔名本身
    name = unicodedata.normalize('NFKC', name)
    name = ''.join(ch for ch in name if unicodedata.category(ch)[0] != 'C')  # 去掉控制字元
    stem, dot, ext = name.rpartition('.')
    if not dot:
        raise ValueError('沒有副檔名')
    ext = '.' + ext.lower()
    stem = re.sub(r'[^\w\-. ()（）]', '_', stem).strip(' .')
    stem = re.sub(r'\.{2,}', '.', stem)[:80] or 'upload'
    if stem.upper() in WINDOWS_RESERVED:
        stem = '_' + stem
    return stem, ext


def dir_size(p: Path) -> int:
    total = 0
    for root, _dirs, files in os.walk(p):
        for f in files:
            try:
                total += (Path(root) / f).stat().st_size
            except OSError:
                pass
    return total


class Handler(http.server.SimpleHTTPRequestHandler):
    server_version = 'OurNotesLocal/1.0'
    # 標準函式庫會先看這張表，沒有才查 Windows 登錄檔。有些程式把登錄檔的 .js 改成 text/plain，
    # 加上 nosniff 後瀏覽器會拒絕載入模組，整頁空白，所以工作台用到的類型都寫死。
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
        '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
    }

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(ROOT), **kw)

    # ---- 靜態檔白名單 ----
    def _served_path(self):
        """回傳這個請求要開的檔案路徑；不在白名單內回傳 None。"""
        url = self.path.split('?', 1)[0].split('#', 1)[0]
        if url in PRESETS:  # 唯一能讀到 import/ 的入口，網址必須一字不差
            return str(preset_path(url))
        # 用標準函式庫解開 %xx、./、../ 之後的結果來判斷：守門與開檔看的是同一條路徑，繞道寫法才不會兩邊解讀不同。
        target = super().translate_path(self.path)
        try:
            if b'\0' in os.fsencode(target):  # 空字元或無法編碼的字元會讓 open() 丟出沒人接的例外，連線直接中斷
                return None
            parts = Path(target).relative_to(ROOT).parts
        except ValueError:
            return None
        # 與線上版發布的內容相同：根目錄的轉址頁、web/、src/。大小寫必須相符。
        if parts in ((), ('index.html',)) or parts[:1] in (('web',), ('src',)):
            return target  # 保留原字串：結尾的 / 要留給標準函式庫判斷（/web/app.js/ 應為 404）
        return None

    def translate_path(self, path):
        # send_head 已經決定好要開哪個檔；標準函式庫後續的轉址、找 index.html、開檔都用這個結果，不再各自解讀網址。
        return self._allowed

    def send_head(self):
        # GET 與 HEAD 都從這裡取檔，只在這裡判斷一次，兩者不會不一致。
        self._allowed = self._served_path()
        if self._allowed is None:
            self._json(404, {'error': '找不到'})
            return None
        return super().send_head()

    def list_directory(self, path):
        # 不列目錄：資料夾裡沒有 index.html 就當作不存在。
        self._json(404, {'error': '找不到'})
        return None

    # ---- 共用 ----
    def log_message(self, fmt, *args):
        if not self.server.quiet:
            super().log_message(fmt, *args)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')
        self.send_header('X-Frame-Options', 'DENY')
        self.send_header('X-Content-Type-Options', 'nosniff')
        super().end_headers()

    def _json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        if self.command != 'HEAD':  # HEAD 的回應不能帶內容，否則用戶端（例如 Node）會報錯斷線
            self.wfile.write(body)

    def _host_ok(self):
        port = self.server.server_address[1]
        return self.headers.get('Host', '') in (f'127.0.0.1:{port}', f'localhost:{port}')

    def _origin_ok(self, required):
        port = self.server.server_address[1]
        origin = self.headers.get('Origin')
        if origin is None:
            return not required
        return origin in (f'http://127.0.0.1:{port}', f'http://localhost:{port}')

    # ---- GET：靜態檔與 token ----
    def do_GET(self):
        if not self._host_ok():
            return self._json(403, {'error': 'Host 不允許'})
        path = urllib.parse.urlparse(self.path).path
        if path == '/api/otonote':
            if not self._origin_ok(required=False):
                return self._json(403, {'error': 'Origin 不允許'})
            return self._json(200, self.server.sync.snapshot())
        if path == '/api/token':
            if not self._origin_ok(required=False):
                return self._json(403, {'error': 'Origin 不允許'})
            return self._json(200, {'token': self.server.token, 'maxFileBytes': self.server.max_file, 'maxTotalBytes': self.server.max_total})
        return super().do_GET()  # 只寫不讀由 send_head 的白名單負責

    def do_HEAD(self):
        if not self._host_ok():
            return self._json(403, {'error': 'Host 不允許'})
        return super().do_HEAD()

    def do_OPTIONS(self):
        # 不回應任何 CORS 預檢 → 別的網站帶自訂標頭的跨站請求會被瀏覽器擋下
        self._json(405, {'error': '不支援'})

    def do_PUT(self):
        self._json(405, {'error': '不支援'})

    do_DELETE = do_PUT
    do_PATCH = do_PUT

    def _update_catalog(self):
        try:
            result = subprocess.run(['node', str(ROOT / 'tools/update-catalog.mjs')], cwd=ROOT,
                                    capture_output=True, encoding='utf-8', timeout=300,
                                    creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
            data = json.loads(result.stdout)
        except (OSError, ValueError, subprocess.TimeoutExpired):
            return self._json(503, {'error': '更新工具無法執行或逾時，請確認已安裝 Node.js 22 以上並檢查網路。'})
        return self._json(200 if result.returncode == 0 else 502, data)

    # ---- POST /api/upload ----
    def do_POST(self):
        if not self._host_ok():
            return self._json(403, {'error': 'Host 不允許'})
        url = urllib.parse.urlparse(self.path)
        path = url.path
        if path not in ('/api/upload', '/api/otonote/start', '/api/otonote/cancel', '/api/catalog/update'):
            return self._json(404, {'error': '找不到'})
        if not self._origin_ok(required=True):
            return self._json(403, {'error': 'Origin 不允許'})
        if not secrets.compare_digest(self.headers.get('X-Upload-Token', ''), self.server.token):
            return self._json(403, {'error': 'token 不對'})
        if path != '/api/upload':
            if self.headers.get('Content-Length', '0') != '0' or self.headers.get('Transfer-Encoding'):
                return self._json(400, {'error': '同步操作不接受檔案或帳密'})
            sync = self.server.sync
            if path == '/api/otonote/cancel':
                ok = sync.cancel()
            else:
                if not self.server.catalog_lock.acquire(blocking=False):
                    return self._json(409, {'error': '活動資料正在更新，請稍後再試。', **sync.snapshot()})
                try:
                    if path == '/api/catalog/update':
                        if sync.snapshot()['stage'] in ACTIVE:
                            return self._json(409, {'error': '請等 OtoNote 同步結束再更新活動。'})
                        return self._update_catalog()
                    ok = sync.start(account_only=url.query == 'mode=account')
                finally:
                    self.server.catalog_lock.release()
            return self._json(202 if ok else 409, sync.snapshot())
        try:
            length = int(self.headers.get('Content-Length', ''))
        except ValueError:
            return self._json(411, {'error': '需要 Content-Length'})
        if length <= 0:
            return self._json(400, {'error': '檔案是空的'})
        if length > self.server.max_file:
            return self._json(413, {'error': f'檔案太大（上限 {self.server.max_file} bytes）'})
        try:
            stem, ext = sanitize_filename(self.headers.get('X-Filename', ''))
        except ValueError as e:
            return self._json(400, {'error': str(e)})
        if ext not in ALLOWED:
            return self._json(415, {'error': f'不接受 {ext}（只收 png、jpg、webp、mp4、mov、webm）'})
        mimes, magic = ALLOWED[ext]
        ctype = (self.headers.get('Content-Type') or '').split(';')[0].strip().lower()
        if ctype not in mimes:
            return self._json(415, {'error': f'Content-Type {ctype or "（無）"} 與副檔名 {ext} 不符'})
        imp = self.server.import_dir
        imp.mkdir(parents=True, exist_ok=True)
        if dir_size(imp) + length > self.server.max_total:
            return self._json(507, {'error': f'import/ 資料夾已達總量上限（{self.server.max_total} bytes）'})
        day = imp / time.strftime('%Y-%m-%d')
        day.mkdir(exist_ok=True)
        tmp = day / f'.part-{secrets.token_hex(8)}'
        ok = False
        try:
            remaining = length
            head = b''
            with open(tmp, 'wb') as f:
                while remaining > 0:
                    chunk = self.rfile.read(min(1 << 20, remaining))
                    if not chunk:
                        break
                    if len(head) < 16:
                        head += chunk[:16 - len(head)]
                    f.write(chunk)
                    remaining -= len(chunk)
            if remaining:
                return self._json(400, {'error': '上傳不完整'})
            if not magic(head):
                return self._json(415, {'error': f'檔案內容不是 {ext}（檔頭不符）'})
            base = f"{time.strftime('%H%M%S')}_{stem}"
            dest = day / f'{base}{ext}'
            n = 1
            while dest.exists():
                dest = day / f'{base}-{n}{ext}'
                n += 1
            if imp.resolve() not in dest.resolve().parents:
                return self._json(400, {'error': '檔名不合法'})
            os.replace(tmp, dest)
            ok = True
            return self._json(200, {'ok': True, 'saved': str(dest.relative_to(ROOT if self.server.import_dir_is_default else imp)).replace('\\', '/'), 'bytes': length})
        finally:
            if not ok and tmp.exists():
                tmp.unlink()


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    # 預留瀏覽器同時載入多個 ES 模組所需的連線佇列。
    request_queue_size = 64
    allow_reuse_address = False


def port_in_use(port):
    other = 8010 if port != 8010 else 8020
    command = f'.\\start.bat --port {other}' if sys.platform == 'win32' else f'python3 -B tools/serve.py --open-local --port {other}'
    return SystemExit(f'連接埠 {port} 已被占用（可能是其他程式或另一份工作台），工作台沒有啟動。\n'
                      f'請關閉占用的程式再試一次，或在專案資料夾開啟終端機執行 {command}')


def main(argv=None):
    ap = argparse.ArgumentParser(description='Our Notes 組隊工具的本機伺服器')
    ap.add_argument('--open-local', action='store_true', help='在瀏覽器開啟本機工作台')
    ap.add_argument('--open-account', action='store_true', help='在瀏覽器套用剛更新的帳號')
    ap.add_argument('--port', type=int, default=8000)
    ap.add_argument('--import-dir', default=None, help='上傳寫入的資料夾（預設：專案的 import/）')
    ap.add_argument('--max-file-mb', type=float, default=500)
    ap.add_argument('--max-total-mb', type=float, default=5000)
    ap.add_argument('--quiet', action='store_true')
    a = ap.parse_args(argv)
    if a.open_account or a.open_local:
        import webbrowser
        url = f'http://127.0.0.1:{a.port}/web/'
        if a.open_account:
            url += '?load=my-account'
        # 已開啟的工作台可以沿用。避免連到其他專案或其他服務。
        conn = HTTPConnection('127.0.0.1', a.port, timeout=3)
        try:
            conn.request('GET', '/web/presets/my-account.json')
            response = conn.getresponse()
            local = preset_path('/web/presets/my-account.json')
            preset = local.read_bytes() if local.is_file() else None
            if preset is not None and response.status == 200 and response.read(len(preset) + 1) == preset:
                if a.open_local:
                    conn.request('GET', '/api/otonote')
                    if conn.getresponse().status != 200:
                        raise SystemExit('請先關閉舊版工作台服務，再重新啟動。')
                webbrowser.open(url)
                return
            raise port_in_use(a.port)
        except ConnectionRefusedError:
            pass  # 沒有人在用
        except (OSError, HTTPException):  # 有回應但不是網頁服務、太慢或直接斷線
            raise port_in_use(a.port) from None
        finally:
            conn.close()
    try:
        srv = Server(('127.0.0.1', a.port), Handler)
    except OSError:  # 已被占用，或屬於 Windows 保留的連接埠（PermissionError）
        raise port_in_use(a.port) from None
    srv.sync = AccountSync()
    srv.catalog_lock = threading.Lock()
    srv.token = secrets.token_urlsafe(32)
    srv.import_dir = Path(a.import_dir).resolve() if a.import_dir else ROOT / 'import'
    srv.import_dir_is_default = a.import_dir is None
    srv.max_file = int(a.max_file_mb * 1024 * 1024)
    srv.max_total = int(a.max_total_mb * 1024 * 1024)
    srv.quiet = a.quiet
    host, port = srv.server_address[:2]
    print(f'SERVING http://{host}:{port}/web/', flush=True)
    if a.open_account or a.open_local:
        webbrowser.open(url)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        if srv.sync.cancel():
            srv.sync.worker.join(timeout=7)
        srv.server_close()


if __name__ == '__main__':
    sys.exit(main())
