import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createService } from './server.mjs';
import { adminCookie } from './test-support/admin.mjs';

test('账号、故障统计与运营管理的 HTTP 全流程', async t => {
  const dir = mkdtempSync(join(tmpdir(),'weekend-api-'));
  const config = {file:join(dir,'test.sqlite'),adminPassword:randomBytes(24).toString('hex')};
  const origin = 'https://appassets.androidplatform.net';
  const admin = {};
  let service, root;
  async function start() {
    service = createService(config);
    await new Promise(r => service.listen(0,'127.0.0.1',r));
    root = 'http://127.0.0.1:'+service.address().port;
    admin.cookie = await adminCookie(root,config.adminPassword);
  }
  async function stop() { if (service?.listening) await new Promise(resolve => service.close(resolve)); }
  await start();
  t.after(async () => { await stop(); rmSync(dir,{recursive:true,force:true}); });
  async function api(path,{body,headers={}}={},status=200) {
    const response = await fetch(root+path,{method:body===undefined?'GET':'POST',
      headers:{...(body===undefined?{}:{'content-type':'application/json'}),...headers},body:JSON.stringify(body)});
    const result = await response.json();
    assert.equal(response.status,status,JSON.stringify(result));
    if (status>=400) assert.equal(typeof result.error,'string');
    return result;
  }
  await api('/admin/data',{},401);
  const dashboard = () => api('/admin/data',{headers:admin});
  assert.equal((await dashboard()).users.length,0);
  const adminPage = await fetch(root+'/admin',{headers:admin});
  assert.match(await adminPage.text(),/运营概览/);
  const preflight = await fetch(root+'/api/register',{method:'OPTIONS',headers:{origin}});
  assert.equal(preflight.status,204); assert.equal(preflight.headers.get('access-control-allow-origin'),origin);
  const denied = await fetch(root+'/api/register',{method:'OPTIONS',headers:{origin:'https://example.org'}});
  assert.equal(denied.status,403); assert.equal(denied.headers.get('access-control-allow-origin'),null);
  const name = 'reader_1', password = randomBytes(20).toString('hex');
  const user = await api('/api/register',{body:{name,password},headers:{origin}},201);
  assert.match(user.recovery,/^([A-F0-9]{4}-){3}[A-F0-9]{4}$/);
  await api('/api/register',{body:{name,password}},409);
  await api('/api/login',{body:{name,password:'incorrect-password'}},401);
  async function login(pw=password,status=200) { return api('/api/login',{body:{name,password:pw}},status); }
  const session = await login();
  const headers = {authorization:'Bearer '+session.token,origin};
  assert.equal((await api('/api/session',{headers})).id,user.id);
  const content = '希望增加字体选项。', event = () => randomBytes(16).toString('hex');
  const feedback = {category:'功能建议',content,event:event()};
  for (let i=0;i<2;i++) await api('/api/feedback',{headers,body:feedback});
  const metric = {kind:'import',code:'invalid_epub',event:event()};
  await api('/api/metrics',{headers,body:{...metric,book:'unexpected'}},400);
  await api('/api/metrics',{headers,body:{...metric,code:'unknown'}},400);
  for (let i=0;i<2;i++) await api('/api/metrics',{headers,body:metric});
  await api('/api/metrics',{headers,body:{kind:'import',code:'ok',event:event()}});
  let data = await dashboard();
  assert.deepEqual(data.stats['7'],{imports:2,exports:0,rows:[['导入','EPUB 文件损坏',1]]});
  assert.equal(data.reports.length,1);
  assert.equal(data.reports[0].content,content);
  await api('/admin/feedback/'+data.reports[0].id,{headers:admin,body:{state:'已处理',note:'已核实'}});
  const state = value => api('/admin/users/'+user.id,{headers:admin,body:{state:value}});
  await state('停用');
  await login(password,403);
  await api('/api/session',{headers},401);
  await state('正常');
  await api('/api/session',{headers},401);
  const beforeReset = await login();
  const newPassword = randomBytes(20).toString('hex');
  await api('/api/recover',{body:{name,password:newPassword,recovery:'wrong'}},401);
  await api('/api/recover',{body:{name,password:newPassword,recovery:user.recovery}});
  await api('/api/session',{headers:{authorization:'Bearer '+beforeReset.token}},401);
  await login(password,401);
  const restored = await login(newPassword);
  await stop(); await start();
  const h = {authorization:'Bearer '+restored.token};
  assert.equal((await api('/api/session',{headers:h})).name,name);
  data = await dashboard();
  assert.equal(data.reports[0].note,'已核实');
  assert.equal(data.stats['30'].imports,2);
  await api('/api/logout',{headers:h,body:{}});
  await api('/api/session',{headers:h},401);
});
