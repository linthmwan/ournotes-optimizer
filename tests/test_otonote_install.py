import hashlib
import io
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
import otonote_sync as sync


class InstallTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.target = self.root / sync.WINDOWS
        self.stages = []
        self.cancel = threading.Event()
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, 'w') as package:
            package.writestr(sync.WINDOWS + '/launcher.py', b'test')
        self.data = buf.getvalue()
        for mock in (patch.object(sync, 'INSTALL', self.root),
                     patch.object(sys, 'platform', 'win32'),
                     patch.object(sync.platform, 'machine', return_value='AMD64'),
                     patch.object(sync, 'WINDOWS_SHA256', hashlib.sha256(self.data).hexdigest())):
            mock.start()
            self.addCleanup(mock.stop)
        download = patch.object(sync.urllib.request, 'urlopen', return_value=io.BytesIO(self.data))
        self.fetch = download.start()
        self.addCleanup(download.stop)

    def install(self):
        sync.ensure_windows_exporter(self.stages.append, self.cancel)

    def test_download_once(self):
        self.install()
        self.install()
        self.fetch.assert_called_once_with(sync.WINDOWS_URL, timeout=30)
        self.assertEqual(self.stages, ['installing'])
        self.assertEqual((self.target / 'launcher.py').read_bytes(), b'test')
        self.assertEqual(list(self.root.iterdir()), [self.target])

    def test_local_zip(self):
        (self.root / (sync.WINDOWS + '.zip')).write_bytes(self.data)
        self.install()
        self.fetch.assert_not_called()
        self.assertTrue(self.target.is_dir())

    def test_failure_leaves_no_partial_install(self):
        self.fetch.return_value = io.BytesIO(b'wrong release')
        with self.assertRaisesRegex(sync.SyncError, '驗證失敗'):
            self.install()
        self.fetch.side_effect = TimeoutError()
        with self.assertRaisesRegex(sync.SyncError, '自動安裝失敗'):
            self.install()
        self.assertEqual(list(self.root.iterdir()), [])

    def test_cancel_during_download(self):
        def cancel(*args, **kwargs):
            self.cancel.set()
            return io.BytesIO(self.data)
        self.fetch.side_effect = cancel
        self.install()
        self.assertEqual(list(self.root.iterdir()), [])

    def test_skip_mac_and_manual_source(self):
        with patch.object(sys, 'platform', 'darwin'):
            self.install()
        (self.root / 'ournotes-growth-source').mkdir()
        self.install()
        self.fetch.assert_not_called()


if __name__ == '__main__':
    unittest.main()
