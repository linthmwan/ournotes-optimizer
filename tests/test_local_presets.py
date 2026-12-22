"""用暫存專案驗證本機優先讀取、範例回退及 import/ 隔離。"""
import http.client
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
import serve


class LocalPresets(unittest.TestCase):
    def test_local_overrides(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(serve, 'ROOT', Path(tmp)):
            public = serve.ROOT / 'web/presets'
            local = serve.ROOT / 'import/local-presets'
            public.mkdir(parents=True)
            local.mkdir(parents=True)
            with serve.Server(('127.0.0.1', 0), serve.Handler) as server:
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
                    for name in ('my-account.json', 'event-table.json', 'song-table.json'):
                        url = '/web/presets/' + name
                        (public / name).write_bytes(b'example')
                        self.assertEqual(get(url), (200, b'example'))
                        (local / name).write_bytes(b'personal')
                        self.assertEqual(get(url + '?v=1'), (200, b'personal'))
                        self.assertEqual(get('/import/local-presets/' + name)[0], 404)
                        self.assertEqual((public / name).read_bytes(), b'example')
                    (local / 'other.json').write_bytes(b'private')
                    self.assertEqual(get('/web/presets/other.json')[0], 404)
                finally:
                    server.shutdown()
                    thread.join()


if __name__ == '__main__':
    unittest.main()
