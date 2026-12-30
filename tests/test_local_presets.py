"""用暫存專案驗證本機優先讀取、範例回退及 import/ 隔離。"""
import contextlib
import http.client
import os
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
import serve

needs_symlink = unittest.skipIf(sys.platform == 'win32', 'Windows 建立符號連結需要額外權限')


@contextlib.contextmanager
def project(root):
    """把 root 當成專案根目錄啟動伺服器，交出 get(url) → (狀態碼, 內容)。"""
    with patch.object(serve, 'ROOT', root), serve.Server(('127.0.0.1', 0), serve.Handler) as server:
        server.quiet = True
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()

        def get(url):
            conn = http.client.HTTPConnection(*server.server_address[:2], timeout=3)
            try:
                conn.request('GET', url)
                response = conn.getresponse()
                return response.status, response.read()
            finally:
                conn.close()

        try:
            yield get
        finally:
            server.shutdown()
            thread.join()


class LocalPresets(unittest.TestCase):
    def test_local_overrides(self):
        # 故意不 resolve：macOS 的暫存目錄在 /var（連到 /private/var），路徑中途有連結時也要讀得到本機卡庫。
        with tempfile.TemporaryDirectory() as tmp, project(Path(tmp)) as get:
            public = serve.ROOT / 'web/presets'
            local = serve.ROOT / 'import/local-presets'
            public.mkdir(parents=True)
            local.mkdir(parents=True)
            for name in ('my-account.json', 'event-table.json', 'song-table.json'):
                url = '/web/presets/' + name
                (public / name).write_bytes(b'example')
                self.assertEqual(get(url), (200, b'example'))
                (local / name).write_bytes(b'personal')
                self.assertEqual(get(url + '?v=1'), (200, b'personal'))
                # 直寫與繞道寫法都讀不到 import/：只有上面那個固定網址可以。
                for prefix in ('/', '/./', '/web/../', '/web/..%2f', '/%2e/'):
                    self.assertEqual(get(prefix + 'import/local-presets/' + name)[0], 404, prefix)
                self.assertEqual((public / name).read_bytes(), b'example')
            (local / 'other.json').write_bytes(b'private')
            self.assertEqual(get('/web/presets/other.json')[0], 404)
            self.assertEqual(get('/web/presets/')[0], 404)  # 不列目錄

    @needs_symlink
    def test_import_symlink(self):
        # import/ 整個連到別處（例如放到另一顆磁碟）：本機卡庫仍要讀得到，不能安靜退回範例。
        with tempfile.TemporaryDirectory() as tmp:
            root, elsewhere = Path(tmp).resolve() / 'root', Path(tmp).resolve() / 'elsewhere'
            (root / 'web/presets').mkdir(parents=True)
            (elsewhere / 'local-presets').mkdir(parents=True)
            os.symlink(elsewhere, root / 'import', target_is_directory=True)
            (root / 'web/presets/my-account.json').write_bytes(b'example')
            (elsewhere / 'local-presets/my-account.json').write_bytes(b'personal')
            with project(root) as get:
                self.assertEqual(get('/web/presets/my-account.json'), (200, b'personal'))
                self.assertEqual(get('/import/local-presets/my-account.json')[0], 404)
                self.assertEqual(get('/./import/local-presets/my-account.json')[0], 404)

    @needs_symlink
    def test_preset_symlink_outside(self):
        # 卡庫檔本身是連到 local-presets 以外的連結：不跟過去，退回範例。
        with tempfile.TemporaryDirectory() as tmp:
            root, outside = Path(tmp).resolve() / 'root', Path(tmp).resolve() / 'outside.json'
            (root / 'web/presets').mkdir(parents=True)
            (root / 'import/local-presets').mkdir(parents=True)
            outside.write_bytes(b'outside')
            os.symlink(outside, root / 'import/local-presets/my-account.json')
            (root / 'web/presets/my-account.json').write_bytes(b'example')
            with project(root) as get:
                self.assertEqual(get('/web/presets/my-account.json'), (200, b'example'))


if __name__ == '__main__':
    unittest.main()
