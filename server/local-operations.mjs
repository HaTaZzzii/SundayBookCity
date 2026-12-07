// Local operator console paired with the Android USB build (adb reverse tcp:8787).
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createService } from './server.mjs';

const dir = fileURLToPath(new URL('./data/', import.meta.url));
const credentials = join(dir, '本地后台密码.txt');
mkdirSync(dir, { recursive: true, mode: 0o700 });
try {
  writeFileSync(credentials, randomBytes(24).toString('base64url') + '\n', { flag: 'wx', mode: 0o600 });
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
}
chmodSync(credentials, 0o600);
const password = readFileSync(credentials, 'utf8').trim();
const service = createService({
  file: join(dir, 'local-operations.sqlite'),
  adminPassword: password,
  allowLocalAndroid: true,
});
const url = 'http://127.0.0.1:8787/admin';
service.on('error', async error => {
  if (error.code !== 'EADDRINUSE') throw error;
  const existing = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(2000) }).catch(() => null);
  if (existing?.status === 303 && existing.headers.get('location') === '/admin/login') {
    console.log('本地后台已在运行，可打开 ' + url + '。');
    return;
  }
  console.error('8787 端口正被其他服务占用，请释放端口后再启动本地后台。');
  process.exitCode = 1;
});
service.listen(8787, '127.0.0.1', () => {
  console.log('周末读书运营后台 ' + url);
  console.log('账号 admin，密码保存在 ' + credentials);
});
process.on('SIGINT', () => service.close());
process.on('SIGTERM', () => service.close());
