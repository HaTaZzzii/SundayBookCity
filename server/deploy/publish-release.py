#!/usr/bin/python3 -I
"""Install one Weekend Reader server release from a bounded, checksummed stdin frame."""
import base64
import fcntl
import hashlib
import http.client
import json
import os
from pathlib import Path
import pwd
import re
import signal
import subprocess
import sys
import tempfile
import time

ROOT = Path('/opt/weekend-reader')
DATABASE = Path('/var/lib/weekend-reader/weekend.sqlite')
BACKUPS = Path('/var/backups/weekend-reader')
FILES = ('server.mjs', 'operations.mjs', 'admin-sessions.mjs', 'database-path.mjs',
         'migrate-database.mjs', 'admin.html', 'admin-login.html', 'brand-logo.png', 'package.json')
MAX_BODY = 16 * 1024 * 1024
UNIT = 'weekend-reader.service'
RECEIVE_TIMEOUT = 300


def receive_timeout(signum, frame):
    raise TimeoutError(f'接收发布包超过 {RECEIVE_TIMEOUT} 秒，请检查上传带宽后重试；尚未切换版本。')


def unique_keys(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError('发布包包含重复文件名。')
    return result


def receive(stream):
    header = re.fullmatch(rb'publish ([0-9a-f]{40}) ([0-9a-f]{64})\n', stream.readline(128))
    if not header:
        raise ValueError('发布请求头无效。')
    body = stream.read(MAX_BODY + 1)
    if len(body) > MAX_BODY or hashlib.sha256(body).hexdigest() != header[2].decode('ascii'):
        raise ValueError('发布包过大或 SHA-256 校验失败。')
    data = json.loads(body.decode('utf-8'), object_pairs_hook=unique_keys)
    if not isinstance(data, dict) or set(data) != set(FILES):
        raise ValueError('发布文件清单不匹配。')
    if not all(isinstance(value, str) and value for value in data.values()):
        raise ValueError('发布文件为空或编码无效。')
    return header[1].decode('ascii'), {name: base64.b64decode(data[name], validate=True) for name in FILES}


def trusted_directory(path):
    meta = path.lstat()
    if path.is_symlink() or not path.is_dir() or meta.st_uid != 0 or meta.st_mode & 0o022:
        raise RuntimeError('请核对发布目录的归属和权限：' + str(path))


def stage_release(commit, files):
    releases = ROOT / 'releases'
    target = releases / commit
    if os.path.lexists(target):
        trusted_directory(target)
        server = target / 'server'
        trusted_directory(server)
        if {p.name for p in target.iterdir()} != {'server'} or {p.name for p in server.iterdir()} != set(FILES):
            raise ValueError('提交编号对应的已有版本内容不同。')
        for name, content in files.items():
            path = server / name
            if (path.is_symlink() or not path.is_file() or path.stat().st_size != len(content)
                    or path.read_bytes() != content):
                raise ValueError('提交编号对应的已有版本内容不同。')
        return target
    with tempfile.TemporaryDirectory(dir=releases, prefix='.stage-') as path:
        candidate = Path(path) / 'version'
        server = candidate / 'server'
        server.mkdir(parents=True)
        for name, content in files.items():
            (server / name).write_bytes(content)
        candidate.rename(target)
    return target


# The running service owns the source SQLite directory. Read and validate it with
# that identity. Only a snapshot byte stream crosses into the root-owned backup file.
SNAPSHOT = """
from pathlib import Path
import shutil, sqlite3, sys
source, target = map(Path, sys.argv[1:])
with sqlite3.connect(source.as_uri() + '?mode=ro', uri=True) as src, sqlite3.connect(target) as dst:
    src.backup(dst)
    if dst.execute('PRAGMA integrity_check').fetchone() != ('ok',):
        raise RuntimeError('SQLite 快照校验失败。')
src.close()
dst.close()
with target.open('rb') as f:
    shutil.copyfileobj(f, sys.stdout.buffer)
"""


def backup_database(commit):
    account = pwd.getpwnam('weekend-reader')
    BACKUPS.mkdir(mode=0o700, parents=True, exist_ok=True)
    trusted_directory(BACKUPS)
    with tempfile.TemporaryDirectory(dir='/var/tmp', prefix='weekend-snapshot-') as work:
        os.chown(work, account.pw_uid, account.pw_gid)
        with tempfile.NamedTemporaryFile(dir=BACKUPS, prefix='.writing-') as dest:
            subprocess.run(['/usr/bin/python3', '-I', '-c', SNAPSHOT, str(DATABASE), work + '/copy.sqlite'],
                           stdout=dest, check=True, timeout=300, cwd='/', user=account.pw_uid,
                           group=account.pw_gid, extra_groups=[], umask=0o077)
            os.fsync(dest.fileno())
            name = time.strftime('%Y%m%dT%H%M%SZ', time.gmtime()) + '-' + commit[:12] + '-' + Path(dest.name).name[9:]
            os.link(dest.name, BACKUPS / (name + '.sqlite'))


def check_health():
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        try:
            for path, expected in [('/admin/login', 200), ('/api/session', 401)]:
                conn = http.client.HTTPConnection('127.0.0.1', 8787, timeout=2)
                try:
                    conn.request('GET', path)
                    if conn.getresponse().status != expected:
                        break
                finally:
                    conn.close()
            else:
                return
        except (OSError, http.client.HTTPException):
            pass
        time.sleep(0.5)
    raise RuntimeError('后台或 API 启动检查失败。')


def restart_and_check():
    subprocess.run(['/usr/bin/systemctl', 'restart', UNIT], check=True, timeout=65)
    check_health()


def switch(link, target):
    with tempfile.TemporaryDirectory(dir=ROOT, prefix='.switch-') as path:
        temp_link = Path(path) / 'link'
        temp_link.symlink_to(target)
        os.replace(temp_link, link)


def linked_version(link):
    if not link.is_symlink():
        raise RuntimeError('未找到可用于回退的版本链接：' + str(link))
    version = link.resolve(strict=True)
    if version.parent != ROOT / 'releases' or not (version / 'server/server.mjs').is_file():
        raise RuntimeError('发布链接未指向已有的后台版本。')
    return version


def activate(commit, files):
    current = ROOT / 'current'
    pending = ROOT / '.publish-previous'

    def restore():
        previous = linked_version(pending)
        switch(current, previous)
        # Restart=on-failure can exhaust systemd's start-rate limit for a bad release.
        subprocess.run(['/usr/bin/systemctl', 'reset-failed', UNIT], check=True, timeout=15)
        restart_and_check()
        pending.unlink()
        print('已恢复后台版本 ' + previous.name, flush=True)

    # Complete an interrupted switch before accepting another release.
    if os.path.lexists(pending):
        restore()
    old = linked_version(current)
    new = stage_release(commit, files)
    if new == old:
        check_health()
        print('该提交已上线，健康检查通过。')
        return
    backup_database(commit)
    switch(pending, old)
    try:
        switch(current, new)
        restart_and_check()
    except Exception:
        restore()
        raise
    pending.unlink()
    print('发布成功 ' + commit, flush=True)


def main():
    if len(sys.argv) != 1 or os.geteuid() != 0:
        raise ValueError('发布服务需要通过指定的系统入口调用。')
    os.umask(0o022)
    signal.signal(signal.SIGALRM, receive_timeout)
    signal.alarm(RECEIVE_TIMEOUT)
    print(f'正在接收发布包（最长 {RECEIVE_TIMEOUT} 秒）…', flush=True)
    try:
        commit, files = receive(sys.stdin.buffer)
    finally:
        signal.alarm(0)
    print('发布包接收及摘要校验通过：' + commit, flush=True)
    signal.signal(signal.SIGHUP, signal.SIG_IGN)
    trusted_directory(ROOT)
    trusted_directory(ROOT / 'releases')
    with (ROOT / '.publish-lock').open('a') as lock:
        fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        activate(commit, files)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as exc:
        sys.exit('发布未完成：' + str(exc))
