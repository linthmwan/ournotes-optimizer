"""啟動時的連接埠檢查與檔案類型。只開暫時的連接埠，不碰專案資料。"""
import mimetypes
from pathlib import Path
import socket
import sys
import threading
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
import serve


class PortTests(unittest.TestCase):
    def assert_busy(self, *args):
        with patch('webbrowser.open') as opened, self.assertRaises(SystemExit) as caught:
            serve.main(list(args))
        opened.assert_not_called()
        self.assertIn('連接埠 ' + args[-1], str(caught.exception))
        self.assertIn('--port 8010', str(caught.exception))

    def test_other_program_on_port(self):
        # 非 HTTP、直接斷線、別的網頁服務
        for reply in (b'SSH-2.0-test\r\n', b'', b'HTTP/1.0 200 OK\r\n\r\nhello'):
            with self.subTest(reply=reply), socket.create_server(('127.0.0.1', 0)) as other:
                def answer():
                    conn, _ = other.accept()
                    with conn:
                        conn.recv(1024)
                        conn.sendall(reply)
                thread = threading.Thread(target=answer, daemon=True)
                thread.start()
                self.assert_busy('--open-local', '--port', str(other.getsockname()[1]))
                thread.join(timeout=3)

    def test_silent_or_reserved_port(self):
        with patch('http.client.HTTPConnection.connect', side_effect=TimeoutError):
            self.assert_busy('--open-local', '--port', '8000')
        with patch.object(serve, 'Server', side_effect=PermissionError):
            self.assert_busy('--port', '8000')


class MimeTests(unittest.TestCase):
    def test_registry_cannot_break_modules(self):
        # Windows 登錄檔的 .js 被改成 text/plain 時，mimetypes 會照單全收
        handler = object.__new__(serve.Handler)
        wrong = {'return_value': ('text/plain', None), 'create': True}
        with patch.object(mimetypes, 'guess_type', **wrong), patch.object(mimetypes, 'guess_file_type', **wrong):
            for name, kind in (('app.js', 'text/javascript'), ('style.css', 'text/css'), ('game.json', 'application/json')):
                self.assertEqual(handler.guess_type(name), kind)


if __name__ == '__main__':
    unittest.main()
