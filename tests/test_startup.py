"""Start a clean, keyless copy and check the HTTP entry points."""
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from urllib import error, request

ROOT = Path(__file__).resolve().parents[1]

class CleanStartupTests(unittest.TestCase):
    def test_keyless_boot_serves_app_but_not_source_or_secrets(self):
        with tempfile.TemporaryDirectory() as tmp:
            project = Path(tmp) / 'app'
            shutil.copytree(ROOT, project, ignore=shutil.ignore_patterns('.env', 'data', '__pycache__', '.git', '*.pyc'))
            (project / '.env').write_text('EXAMPLE_SECRET=not-a-real-secret\n')
            env = os.environ.copy()
            env.update({'INCEPTION_API_KEY': '', 'OLLAMA_URL': '', 'OLLAMA_MODEL': '', 'DATA_DIR': str(Path(tmp) / 'data'), 'DEMO_DATA': '0'})
            with socket.socket() as sock:
                sock.bind(('127.0.0.1', 0))
                env['PORT'] = str(sock.getsockname()[1])
            base = 'http://127.0.0.1:' + env['PORT']
            proc = subprocess.Popen([sys.executable, 'server.py'], cwd=project, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            try:
                for _ in range(100):
                    if proc.poll() is not None:
                        self.fail('The clean app exited during startup')
                    try:
                        with request.urlopen(base + '/api/capabilities', timeout=1) as resp:
                            self.assertFalse(json.load(resp)['mercury'])
                        break
                    except OSError:
                        time.sleep(.05)
                else:
                    self.fail('The clean app did not start')
                for path, fragment in [('/', b'KhataFlow'), ('/styles.css', b'{'), ('/app.js', b'processCommand'), ('/parser.js', b'KhataParser')]:
                    with request.urlopen(base + path, timeout=2) as resp:
                        self.assertEqual(resp.status, 200)
                        self.assertIn(fragment, resp.read())
                with request.urlopen(base + '/api/state', timeout=2) as resp:
                    self.assertEqual(json.load(resp)['customers'], [])
                for path in ['/.env', '/server.py', '/data/ledger.sqlite3']:
                    with self.subTest(path=path), self.assertRaises(error.HTTPError) as caught:
                        request.urlopen(base + path, timeout=2)
                    self.assertEqual(caught.exception.code, 404)
            finally:
                proc.terminate()
                try: proc.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()

if __name__ == '__main__': unittest.main()
