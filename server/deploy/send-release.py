"""Send the selected GitHub Actions commit to the production release receiver."""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import subprocess
import sys
import tempfile


DEPLOY = Path(__file__).resolve().parent
REPO = DEPLOY.parent.parent


def bundle_server(sources):
    """Build the server entry for the existing receiver using only the chosen commit's sources."""
    with tempfile.TemporaryDirectory(prefix='weekend-bundle-') as work:
        for name, content in sources.items():
            (Path(work) / name).write_bytes(content)
        return subprocess.check_output([
            str(REPO / 'server/node_modules/.bin/esbuild'), 'server.mjs', '--bundle',
            '--platform=node', '--target=node22', '--format=esm', '--charset=utf8',
            '--external:./operations.mjs', '--external:./admin-sessions.mjs',
            '--external:./database-path.mjs'
        ], cwd=work)


def check_packaged_service(files):
    with tempfile.TemporaryDirectory(prefix='weekend-release-check-') as work:
        for name, contents in files.items():
            (Path(work) / name).write_bytes(base64.b64decode(contents, validate=True))
        subprocess.run(['node', '--input-type=module', '-e',
                        "import {createService} from './server.mjs';"
                        "import {randomUUID} from 'node:crypto';"
                        "createService({file:':memory:',adminPassword:randomUUID()}).close();"],
                       cwd=work, check=True, timeout=15)


def release_body(commit):
    if not re.fullmatch(r'[0-9a-f]{40}', commit):
        raise ValueError('缺少有效的 GITHUB_SHA。')
    head = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=REPO, text=True).strip()
    if head != commit:
        raise ValueError('当前检出提交与待发布的提交不一致。')

    # Use the same allowlist and size limit as the installed receiver.
    receiver = runpy.run_path(str(DEPLOY / 'publish-release.py'))
    def source(name):
        return subprocess.check_output(['git', 'cat-file', 'blob', f'{commit}:server/{name}'], cwd=REPO)

    files = {}
    for name in receiver['FILES']:
        data = (bundle_server({mod:source(mod) for mod in ('server.mjs','social.mjs','profiles.mjs','resources.mjs','catalog.mjs','ai.mjs','voice.mjs',
                                                            'drafts.mjs','legacy-manuscript.mjs','reading-state.mjs')})
                if name == 'server.mjs' else source(name))
        if not data:
            raise ValueError('发布文件为空：' + name)
        files[name] = base64.b64encode(data).decode('ascii')
    body = json.dumps(files, separators=(',', ':')).encode('ascii')
    if len(body) > receiver['MAX_BODY']:
        raise ValueError('发布包超过服务器大小限制。')
    check_packaged_service(files)
    return body


def main():
    # Remove the secret from the environment inherited by git and ssh.
    key = os.environ.pop('WEEKEND_DEPLOY_KEY', '').strip()
    if not key:
        raise ValueError('缺少 WEEKEND_DEPLOY_KEY。')
    commit = os.environ.get('GITHUB_SHA', '')
    body = release_body(commit)
    digest = hashlib.sha256(body).hexdigest()

    # NamedTemporaryFile creates a private (0600) identity and unlinks it on exit.
    with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', prefix='weekend-deploy-') as identity:
        identity.write(key.replace('\r\n', '\n') + '\n')
        identity.flush()
        subprocess.run([
            'ssh', '-F', '/dev/null', '-T', '-i', identity.name,
            '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'IdentityAgent=none',
            '-o', 'PreferredAuthentications=publickey', '-o', 'StrictHostKeyChecking=yes',
            '-o', 'HostKeyAlgorithms=ssh-ed25519', '-o', f'UserKnownHostsFile="{DEPLOY / "known_hosts"}"',
            '-o', 'GlobalKnownHostsFile=/dev/null', '-o', 'UpdateHostKeys=no',
            '-o', 'ConnectTimeout=15', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=4',
            'weekend-deploy@82.156.227.10', f'publish {commit} {digest}',
        ], input=body, check=True, timeout=660)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        sys.exit('发送发布包失败：' + str(exc))
