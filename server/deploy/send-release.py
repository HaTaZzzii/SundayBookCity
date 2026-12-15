"""Send the selected GitHub Actions commit to the production release receiver."""
import argparse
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
import time


DEPLOY = Path(__file__).resolve().parent
REPO = DEPLOY.parent.parent
APK_FILENAME = 'weekend-reader-1.2.0.apk'


def admin_assets(source):
    names = json.loads(source('admin-ui/manifest.json'))
    if not isinstance(names, list) or not names:
        raise ValueError('缺少后台资源清单。')
    assets = {}
    for name in names:
        if (not isinstance(name, str) or name in assets or not re.fullmatch(
                r'(?:[a-zA-Z0-9_-]+/)*[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*\.(?:css|js|webp|woff2)', name)):
            raise ValueError('后台资源清单无效。')
        assets[name] = source('admin-ui/' + name)
        if not assets[name]:
            raise ValueError('后台资源为空：' + name)
    return assets


def bundle_server(sources, assets):
    """Build the server entry for the existing receiver using only the chosen commit's sources."""
    with tempfile.TemporaryDirectory(prefix='weekend-bundle-') as work:
        package = sources.pop(APK_FILENAME)
        if not package.startswith(b'PK'):
            raise ValueError('Android 安装包无效。')
        if sources['app-release.mjs'].count(b'existsSync(asset)?readFileSync(asset):null') != 1:
            raise ValueError('安装包入口与生产打包器不匹配。')
        sources['app-release.mjs'] = sources['app-release.mjs'].replace(
            b'existsSync(asset)?readFileSync(asset):null',
            b"Buffer.from('" + base64.b64encode(package) + b"','base64')", 1)
        # esbuild imports this temporary JSON into server.mjs. The receiver still gets its original files.
        ui = Path(work) / 'admin-ui'
        ui.mkdir()
        manifest = {k: base64.b64encode(v).decode('ascii') for k, v in assets.items()}
        (ui / 'manifest.json').write_text(json.dumps(manifest), encoding='utf-8')
        for name, content in sources.items():
            (Path(work) / name).write_bytes(content)
        return subprocess.check_output([
            str(REPO / 'server/node_modules/.bin/esbuild'), 'server.mjs', '--bundle',
            '--platform=node', '--target=node22', '--format=esm', '--charset=utf8',
            '--external:./operations.mjs', '--external:./admin-sessions.mjs',
            '--external:./database-path.mjs'
        ], cwd=work)


def check_packaged_service(files, apk_digest, assets):
    ui_hashes = {k: hashlib.sha256(v).hexdigest() for k, v in assets.items()}
    with tempfile.TemporaryDirectory(prefix='weekend-release-check-') as work:
        for name, contents in files.items():
            (Path(work) / name).write_bytes(base64.b64decode(contents, validate=True))
        subprocess.run(['node', '--input-type=module', '-e',
                        "import {createService} from './server.mjs';"
                        "import {randomUUID} from 'node:crypto';"
                        "const s=createService({file:':memory:',adminPassword:randomUUID()});"
                        "await new Promise(r=>s.listen(0,'127.0.0.1',r));"
                        "try {const url='http://127.0.0.1:'+s.address().port;"
                        "const meta=await(await fetch(url+'/api/app/version')).json();"
                        "const download=await fetch(url+'/api/app/download');"
                        "const bytes=await download.arrayBuffer();"
                        "const digest=Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).toString('hex');"
                        "if(!download.ok||meta.code!==19||meta.filename!==process.argv[2]"
                        "||meta.size!==bytes.byteLength||meta.sha256!==digest"
                        "||digest!==process.argv[1])throw Error('APK 摘要校验失败');"
                        "for(const [name,hash] of Object.entries(JSON.parse(process.argv[3]))){"
                        "const asset=await fetch(url+'/admin/ui/'+name);"
                        "const data=await asset.arrayBuffer();"
                        "if(!asset.ok||Buffer.from(await crypto.subtle.digest('SHA-256',data)).toString('hex')!==hash)"
                        "throw Error('打包后后台资源校验失败：'+name);}"
                        "} finally {await new Promise(r=>s.close(r));}", apk_digest, APK_FILENAME, json.dumps(ui_hashes)],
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

    assets = admin_assets(source)
    files = {}
    for name in receiver['FILES']:
        data = (bundle_server({mod:source(mod) for mod in ('server.mjs','admin-assets.mjs','admin-mfa.mjs','private-access.mjs','oversight.mjs','console.mjs','ops-desk.mjs','ops-delivery.mjs','ops-backups.mjs','engagement.mjs','app-release.mjs',APK_FILENAME,'social.mjs','profiles.mjs','resources.mjs','catalog.mjs','ai.mjs','voice.mjs','billing.mjs',
                                                            'drafts.mjs','legacy-manuscript.mjs','reading-state.mjs')}, assets)
                if name == 'server.mjs' else source(name))
        if not data:
            raise ValueError('发布文件为空：' + name)
        files[name] = base64.b64encode(data).decode('ascii')
    body = json.dumps(files, separators=(',', ':')).encode('ascii')
    if len(body) > receiver['MAX_BODY']:
        raise ValueError('发布包超过服务器大小限制。')
    check_packaged_service(files, hashlib.sha256(source(APK_FILENAME)).hexdigest(), assets)
    return body


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='只打包和校验，不连接生产服务器')
    args = parser.parse_args()
    # Remove the secret from the environment inherited by git and ssh.
    key = os.environ.pop('WEEKEND_DEPLOY_KEY', '').strip()
    if not key and not args.check:
        raise ValueError('缺少 WEEKEND_DEPLOY_KEY。')
    commit = os.environ.get('GITHUB_SHA') or subprocess.check_output(
        ['git', 'rev-parse', 'HEAD'], cwd=REPO, text=True).strip()
    print('正在打包并校验提交 ' + commit, flush=True)
    body = release_body(commit)
    print(f'发布包校验通过：{len(body):,} 字节。', flush=True)
    if args.check:
        return
    digest = hashlib.sha256(body).hexdigest()

    # NamedTemporaryFile creates a private (0600) identity and unlinks it on exit.
    with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', prefix='weekend-deploy-') as identity:
        identity.write(key.replace('\r\n', '\n') + '\n')
        identity.flush()
        print('开始压缩传输；等待服务器校验、备份及健康检查。', flush=True)
        started = time.monotonic()
        subprocess.run([
            'ssh', '-C', '-F', '/dev/null', '-T', '-i', identity.name,
            '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'IdentityAgent=none',
            '-o', 'PreferredAuthentications=publickey', '-o', 'StrictHostKeyChecking=yes',
            '-o', 'HostKeyAlgorithms=ssh-ed25519', '-o', f'UserKnownHostsFile="{DEPLOY / "known_hosts"}"',
            '-o', 'GlobalKnownHostsFile=/dev/null', '-o', 'UpdateHostKeys=no',
            '-o', 'ConnectTimeout=15', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=4',
            'weekend-deploy@82.156.227.10', f'publish {commit} {digest}',
        ], input=body, check=True, timeout=900)
        print(f'发布完成，传输及服务器处理共耗时 {time.monotonic() - started:.1f} 秒。', flush=True)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        sys.exit('发送发布包失败：' + str(exc))
