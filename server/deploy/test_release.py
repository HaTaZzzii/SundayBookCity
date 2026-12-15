"""Protocol and timeout regressions; never connect to the production host."""
import base64
import hashlib
import io
import json
from pathlib import Path
import runpy
import unittest
from unittest.mock import patch

DEPLOY = Path(__file__).resolve().parent
receiver = runpy.run_path(str(DEPLOY / 'publish-release.py'))
sender = runpy.run_path(str(DEPLOY / 'send-release.py'))


class ReleaseTests(unittest.TestCase):
    def frame(self, body):
        return io.BytesIO(b'publish ' + b'a' * 40 + b' ' + hashlib.sha256(body).hexdigest().encode() + b'\n' + body)

    def test_package_round_trip(self):
        files = {name: b'content\x00\xff' for name in receiver['FILES']}
        body = json.dumps({k: base64.b64encode(v).decode() for k, v in files.items()}).encode()
        commit, result = receiver['receive'](self.frame(body))
        self.assertEqual(commit, 'a' * 40)
        self.assertEqual(result, files)

    def test_corrupt_or_unexpected_files_rejected(self):
        with self.assertRaises(ValueError):
            receiver['receive'](io.BytesIO(b'publish ' + b'a' * 40 + b' ' + b'0' * 64 + b'\n{}'))
        for body in [b'{}', b'{"server.mjs":"YQ==","server.mjs":"Yg=="}']:
            with self.subTest(body=body), self.assertRaises(ValueError):
                receiver['receive'](self.frame(body))

    def test_admin_assets_only_accept_explicit_public_files(self):
        sources = {'admin-ui/layout/grid.css': b'body{}', 'admin-ui/icon.webp': b'photo',
                   'admin-ui/local.js': b'excluded'}
        names = ['layout/grid.css', 'icon.webp']
        sources['admin-ui/manifest.json'] = json.dumps(names).encode()
        self.assertEqual(sender['admin_assets'](sources.__getitem__),
                         {'layout/grid.css': b'body{}', 'icon.webp': b'photo'})
        for invalid in [[], {}, ['../local.js'], ['other.txt'], names + names, [None], ['/image.webp']]:
            sources['admin-ui/manifest.json'] = json.dumps(invalid).encode()
            with self.subTest(names=invalid), self.assertRaises(ValueError):
                sender['admin_assets'](sources.__getitem__)

    def test_timeout_reports_transfer_stage(self):
        with self.assertRaisesRegex(TimeoutError, '300 秒.*尚未切换版本'):
            receiver['receive_timeout'](None, None)

    def test_check_requires_no_key_and_never_sends(self):
        globals_ = sender['main'].__globals__
        with patch.dict('os.environ', {'GITHUB_SHA': 'a' * 40}, clear=True), \
             patch('sys.argv', ['send-release.py', '--check']), \
             patch.dict(globals_, {'release_body': lambda commit: b'{}'}), \
             patch('subprocess.run') as run:
            sender['main']()
            run.assert_not_called()

    def test_upload_compresses_and_does_not_inherit_secret(self):
        globals_ = sender['main'].__globals__
        with patch.dict('os.environ', {'GITHUB_SHA': 'a' * 40, 'WEEKEND_DEPLOY_KEY': 'test-only'}, clear=True), \
             patch('sys.argv', ['send-release.py']), \
             patch.dict(globals_, {'release_body': lambda commit: b'{}'}), \
             patch('subprocess.run') as run:
            sender['main']()
            args, kwargs = run.call_args
            self.assertEqual(args[0][:2], ['ssh', '-C'])
            self.assertEqual(kwargs['input'], b'{}')
            self.assertEqual(kwargs['timeout'], 900)
            import os
            self.assertNotIn('WEEKEND_DEPLOY_KEY', os.environ)


if __name__ == '__main__':
    unittest.main()
