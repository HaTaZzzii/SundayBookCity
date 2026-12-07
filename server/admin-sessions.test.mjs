import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { request } from 'node:http';
import { createService } from './server.mjs';

async function fixture(t) {
  const password = randomBytes(24).toString('hex');
  const server = createService({file:':memory:', adminPassword:password});
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const get = (path, headers={}) => fetch(base + path, {headers,redirect:'manual'});
  const post = (path, body, headers={}) => fetch(base + path, {
    method:'POST', redirect:'manual',
    headers:{'Content-Type':'application/json',...headers}, body:JSON.stringify(body),
  });
  const login = (headers) => post('/admin/login',{username:'admin',password},headers);
  return {base, get, post, login, password};
}

test('管理员页面跳转、受保护数据、独立设备会话及退出后的重放',async t => {
  const {base, get, post, login, password} = await fixture(t);
  for (const path of ['/admin','/admin/']) {
    const res = await get(path);
    assert.equal(res.status,303);
    assert.equal(res.headers.get('Location'),'/admin/login');
    assert.equal(res.headers.get('Cache-Control'),'no-store');
  }
  const page = await get('/admin/login');
  assert.equal(page.status,200);
  assert.match(await page.text(),/<form\b/i);
  assert.equal((await get('/admin/logo.png')).headers.get('Content-Type'),'image/png');

  const oldBasic = {authorization:'Basic '+Buffer.from('admin:'+password).toString('base64')};
  for (const path of ['/admin/data','/admin/operations','/admin/session']) {
    const denied = await get(path,oldBasic);
    assert.equal(denied.status,401);
    assert.equal(denied.headers.get('www-authenticate'),null);
    assert.equal(denied.headers.get('Cache-Control'),'no-store');
  }
  const wrong = await post('/admin/login',{username:'admin',password:'wrong'});
  assert.equal(wrong.status,401);
  assert.equal(wrong.headers.get('Set-Cookie'),null);
  const res = await login({origin:base});
  assert.equal(res.status,200);
  const value = res.headers.get('Set-Cookie');
  for (const attr of ['Path=/admin','HttpOnly','SameSite=Strict','Max-Age=28800']) assert.ok(value.includes(attr));
  assert.ok(!value.includes('Secure'));
  assert.deepEqual(await res.json(),{ok:true});
  const first = {cookie:value.split(';')[0]};
  const second = {cookie:(await login()).headers.get('Set-Cookie').split(';')[0]};
  assert.notEqual(first.cookie,second.cookie);
  assert.equal((await get('/admin/login',first)).headers.get('Location'),'/admin');
  assert.equal((await get('/admin/data',first)).status,200);
  assert.equal((await get('/api/session',first)).status,401);
  assert.equal((await post('/admin/logout',{}, {...first,origin:'https://elsewhere.example'})).status,403);
  assert.equal((await get('/admin/session',first)).status,200);
  const logout = await post('/admin/logout',{},first);
  assert.equal(logout.status,200);
  assert.match(logout.headers.get('Set-Cookie'),/Max-Age=0/);
  assert.equal((await get('/admin/data',first)).status,401);
  assert.equal((await get('/admin',first)).headers.get('Location'),'/admin/login');
  assert.equal((await get('/admin/data',second)).status,200);
});

test('管理员会话固定有效期、重复登录换发令牌、失败登录冷却',async t => {
  const now = Date.now();
  t.mock.timers.enable({apis:['Date'],now});
  const {get, post, login} = await fixture(t);
  for (let i=0;i<10;i++) assert.equal((await post('/admin/login',{username:'unknown',password:'wrong'})).status,401);
  const locked = await login();
  assert.equal(locked.status,429);
  assert.equal(locked.headers.get('Retry-After'),'60');
  t.mock.timers.tick(60001);
  const first = {cookie:(await login()).headers.get('Set-Cookie').split(';')[0]};
  const second = {cookie:(await login(first)).headers.get('Set-Cookie').split(';')[0]};
  assert.equal((await get('/admin/data',first)).status,401);
  const start = await (await get('/admin/session',second)).json();
  assert.equal(start.expiresAt,Date.now()+8*3600_000);
  assert.equal(start.expiresInMs,8*3600_000);
  t.mock.timers.tick(8*3600_000-1);
  assert.deepEqual(await (await get('/admin/session',second)).json(), {...start,expiresInMs:1});
  t.mock.timers.tick(1);
  assert.equal((await get('/admin/session',second)).status,401);
});

test('公网代理下签发 Secure Cookie，校验来源的域名和协议',async t => {
  const {base, password} = await fixture(t);
  const body = JSON.stringify({username:'admin',password});
  function proxy(origin, extra={}) {
    return new Promise((resolve,reject) => {
      const req = request(base+'/admin/login', {
        method:'POST',
        headers:{host:'ops.example.test','content-type':'application/json',origin,...extra},
      },res => {res.resume(); res.on('end',() => resolve(res));});
      req.on('error',reject);
      req.end(body);
    });
  }
  const res = await proxy('https://ops.example.test');
  assert.equal(res.statusCode,200);
  assert.match(res.headers['set-cookie'][0],/; Secure/);
  assert.equal((await proxy('http://ops.example.test')).statusCode,403);
  assert.equal((await proxy('https://operator.example.test')).statusCode,403);
  assert.equal((await proxy('https://ops.example.test',{'sec-fetch-site':'cross-site'})).statusCode,403);
});
