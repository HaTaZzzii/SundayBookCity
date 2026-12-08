import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createService } from './server.mjs';
import { adminCookie } from './test-support/admin.mjs';

const event = () => randomBytes(16).toString('hex');
const feature = (data, action) => data.features.find(f => f.action === action);
const password = 'reader-testing-123';
async function fixture(t, options={}) {
  const dir = mkdtempSync(join(tmpdir(),'reader-operations-'));
  const config = {file:join(dir,'temporary.sqlite'),adminPassword:event(),allowLocalAndroid:options.local};
  options.seed?.(config.file);
  let server, base;
  const admin = {};
  async function stop() { if (server?.listening) await new Promise(r => server.close(r)); }
  async function start() {
    server = createService(config);
    await new Promise(r => server.listen(0,'127.0.0.1',r));
    base = 'http://127.0.0.1:'+server.address().port;
    admin.cookie = await adminCookie(base,config.adminPassword);
  }
  t.after(async () => { await stop(); rmSync(dir,{recursive:true,force:true}); });
  await start();
  async function api(path, auth, body, status=200) {
    const response = await fetch(base+path, {
      method:body === undefined ? 'GET':'POST',
      headers:{'content-type':'application/json',...(typeof auth === 'string' ? {authorization:auth} : auth)},
      body:JSON.stringify(body)
    });
    const result = await response.json();
    assert.equal(response.status,status,JSON.stringify(result));
    return result;
  }
  function cors(origin, host) {
    return new Promise((resolve,reject) => {
      const req = request(base+'/api/usage',{method:'OPTIONS',headers:{origin,host}},res => {
        res.resume();
        res.on('end',() => resolve([res.statusCode,res.headers['access-control-allow-origin']]));
      });
      req.on('error',reject); req.end();
    });
  }
  return {api,admin,cors,restart:async () => { await stop(); await start(); }};
}

test('迁移老指标、按账号去重并正确汇总特性使用人数、次数、故障与反馈',async t => {
  const now = Date.parse('2026-12-07T01:00:00Z');
  t.mock.timers.enable({apis:['Date'],now});
  const oldEvent = event();
  const {api,admin,restart} = await fixture(t,{seed(file) {
    const db = new DatabaseSync(file);
    db.exec('CREATE TABLE metrics(event TEXT PRIMARY KEY, kind TEXT NOT NULL, code TEXT NOT NULL, created TEXT NOT NULL)');
    db.prepare('INSERT INTO metrics VALUES(?,?,?,?)').run(oldEvent,'import','invalid_epub',new Date(now).toISOString());
    db.close();
  }});
  const overview = () => api('/admin/operations?days=7',admin);
  const before = await overview();
  assert.equal(before.kpis.actions,1);
  assert.equal(before.kpis.unattributedResults,1);
  assert.equal(before.kpis.activeUsers,0);
  assert.equal(feature(before,'import_result').rate,0);
  assert.equal(before.users.length,0);

  const a = await api('/api/register',null,{name:'reader_a',password},201);
  const b = await api('/api/register',null,{name:'reader_b',password},201);
  const A = 'Bearer '+a.token, B = 'Bearer '+b.token;
  const sample = {event:event(),action:'read_open',at:new Date(now).toISOString()};
  await Promise.all([api('/api/usage',A,sample), api('/api/usage',A,sample)]);
  await api('/api/usage',B,sample);
  await api('/api/usage',A,{...sample,event:event()});
  await api('/api/usage',B,{...sample,action:'page_turn',event:event()});
  const metric = {event:event(),kind:'export',code:'io'};
  await api('/api/metrics',A,{event:oldEvent,kind:'import',code:'invalid_epub'});
  await api('/api/metrics',A,metric);
  await api('/api/metrics',A,metric);
  await api('/api/metrics',B,{...metric,code:'ok'});
  const feedback = {event:event(),category:'其他',content:'用户主动提交的反馈'};
  await api('/api/feedback',A,feedback);
  await api('/api/feedback',A,feedback);

  const login = await api('/api/login',null,{name:'reader_b',password});
  await api('/api/logout','Bearer '+login.token,{});
  await api('/api/recover',null,{name:'reader_a',recovery:a.recovery,password});
  await api('/api/login',null,{name:'reader_b',password:'incorrect-test'},401);
  await restart();
  const data = await overview();
  assert.deepEqual(data.kpis,{actions:13,activeUsers:2,failedResults:2,unattributedResults:1,totalUsers:2,enabledUsers:2,newUsers:2,pendingFeedback:1});
  assert.deepEqual(data.transfer,{imports:1,exports:2});
  assert.equal(data.reports.length,1);
  assert.equal(data.reports[0].userId,a.id);
  assert.equal(feature(data,'page_turn').rate,50);
  assert.equal(feature(data,'read_open').actions,3);
  assert.equal(feature(data,'read_open').users,2);
  assert.equal(feature(data,'read_open').rate,100);
  assert.equal(feature(data,'import_result').unattributedResults,1);
  assert.equal(feature(data,'export_result').unattributedResults,0);
  assert.equal(data.trend.at(-1).actions,13);
  assert.equal(data.trend.at(-1).activeUsers,2);
  assert.equal(data.trend.at(-1).newUsers,2);
  assert.equal(data.errors.find(r => r.code==='invalid_epub').users,0);
  assert.equal(data.errors.find(r => r.code==='io').users,1);
  assert.deepEqual(data.errorsRecent.find(r=>r.kind==='import'),{
    kind:'import',code:'invalid_epub',label:'EPUB 文件损坏',at:new Date(now).toISOString(),userId:null,account:null
  });
  assert.deepEqual(data.errorsRecent.find(r=>r.kind==='export'),{
    kind:'export',code:'io',label:'读写中断',at:new Date(now).toISOString(),userId:a.id,account:'reader_a'
  });
  assert.equal(data.errorsRecent.length,2);
  const detail = await api('/admin/operations/users/'+a.id+'?days=7',admin);
  const other = await api('/admin/operations/users/'+b.id+'?days=7',admin);
  assert.equal(detail.user.actions,6);
  assert.equal(detail.user.actions + other.user.actions + 1, data.kpis.actions);
  assert.equal(detail.recent.find(r=>r.code==='io').result,'读写中断');
  assert.deepEqual(detail.recent.map(r=>r.action).sort(),['auth_register','auth_recover','read_open','read_open','feedback_submit','export_result'].sort());
  assert.equal(feature(detail,'read_open').trend.at(-1),2);
  assert.equal(feature(detail,'import_result').actions,0);
  assert.equal(feature(other,'auth_login').actions,1);
  for (const key of ['salt','password','recovery','token']) assert.equal(Object.hasOwn(detail.user,key),false);
  assert.ok(!JSON.stringify(detail).includes(feedback.content));

  await api('/admin/feedback/'+data.reports[0].id,admin,{state:'已处理',note:'完成'});
  await api('/admin/users/'+b.id,admin,{state:'停用'});
  await api('/api/usage',B,sample,401);
  const after = await overview();
  assert.equal(after.kpis.enabledUsers,1);
  assert.equal(after.kpis.pendingFeedback,0);
  assert.equal(after.kpis.actions,data.kpis.actions);
});

test('异常明细按任务类型各保留最近 100 条，汇总仍计算全部失败',async t => {
  const now = Date.parse('2026-12-07T01:00:00Z');
  t.mock.timers.enable({apis:['Date'],now});
  const at = offset => new Date(now+offset).toISOString();
  const {api,admin} = await fixture(t,{seed(file) {
    const db = new DatabaseSync(file);
    db.exec('CREATE TABLE metrics(event TEXT PRIMARY KEY, kind TEXT NOT NULL, code TEXT NOT NULL, created TEXT NOT NULL)');
    const insert = db.prepare('INSERT INTO metrics VALUES(?,?,?,?)');
    for (let i=0; i<102; i++) insert.run(event(),'import','io',at(-i));
    insert.run(event(),'export','storage',at(-1000));
    insert.run(event(),'export','ok',at(0));
    insert.run(event(),'export','io',at(-10*86400000));
    db.close();
  }});
  const data = await api('/admin/operations?days=7',admin);
  assert.equal(data.kpis.failedResults,103);
  assert.equal(data.errorsRecent.length,101);
  assert.equal(data.errorsRecent[0].at,at(0));
  assert.equal(data.errorsRecent[99].at,at(-99));
  assert.equal(data.errorsRecent[100].kind,'export');
  assert.equal(data.errorsRecent[100].at,at(-1000));
});

test('以北京时间自然日筛选、延迟补报、拒绝多余字段和伪造的服务端动作',async t => {
  // Just after local midnight. The first included instant is 2026-11-30T16:00Z.
  const now = Date.parse('2026-12-06T16:01:00Z');
  t.mock.timers.enable({apis:['Date'],now});
  const {api,admin} = await fixture(t);
  const account = await api('/api/register',null,{name:'reader_time',password},201);
  const token = 'Bearer '+account.token;
  const send = (at,extra={},status=200) => api('/api/usage',token,{event:event(),action:'page_turn',at,...extra},status);
  await send('2026-11-30T15:59:59.999Z');
  await send('2026-11-30T16:00:00Z');
  await send('2026-12-06T15:59:59.999Z');
  await send('2026-12-06T16:00:00.01Z');
  await send('2026-12-06T16:05:00Z');
  await send('2026-11-01T16:01:00Z',{},400);
  await send('2026-12-06T16:06:01Z',{},400);
  await send('2026-11-31T16:01:00Z',{},400);
  await send('2026-12-07T00:01:00+08:00',{},400);
  for (const extra of [{action:'auth_register'},{action:'import_result'},{action:'feedback_submit'},{action:'novel'},
      {action:'__proto__'},{event:'invalid'},{userId:account.id},{title:'私人书名'},{at:now}]) {
    await send('2026-12-06T16:01:00Z',extra,400);
  }
  const data = await api('/admin/operations?days=7',admin);
  assert.deepEqual(data.period,{days:7,start:'2026-12-01',end:'2026-12-07',timezone:'Asia/Shanghai'});
  assert.deepEqual(feature(data,'page_turn').trend,[1,0,0,0,0,1,2]);
  assert.equal(data.trend[0].activeUsers,1);
  assert.equal(data.trend[0].newUsers,0);
  assert.equal(data.kpis.activeUsers,1);
  const month = await api('/admin/operations?days=30',admin);
  assert.equal(month.trend.length,30);
  assert.equal(feature(month,'page_turn').actions,5);
  await api('/admin/operations?days=31',admin,undefined,400);
  await api('/admin/operations',token,undefined,401);
  await api('/admin/operations/users/'+account.id,token,undefined,401);
  await api('/admin/operations/users/00000000-0000-0000-0000-000000000000',admin,undefined,404);
  await api('/api/usage',admin,{event:event(),action:'app_open',at:new Date(now).toISOString()},401);
});

test('Android 调试来源只在显式开启并匹配回环 Host 时可用',async t => {
  const local = 'http://127.0.0.1:8787', host = '127.0.0.1:8787';
  const off = await fixture(t), on = await fixture(t,{local:true});
  assert.deepEqual(await off.cors(local,host),[403,undefined]);
  assert.deepEqual(await on.cors(local,host),[204,local]);
  assert.deepEqual(await on.cors(local,'reader.example.com'),[403,undefined]);
  assert.deepEqual(await on.cors('http://localhost:8787',host),[403,undefined]);
  assert.deepEqual(await on.cors('http://example.org',host),[403,undefined]);
  const app = 'https://appassets.androidplatform.net';
  assert.deepEqual(await off.cors(app,host),[204,app]);
});

test('书稿保存按实际尝试去重，统计受影响作品并按时间和账号隔离',async t=>{
  const {api,admin,restart}=await fixture(t);
  const addUser=async name=> 'Bearer '+(await api('/api/register',null,{name,password},201)).token;
  const a=await addUser('flow_one'),b=await addUser('flow_two');
  const latest={kind:'draft',work:'wr-private-key',event:event(),at:new Date().toISOString(),code:'network'};
  const record=(token,body,status=200)=>api('/api/flows',token,body,status);
  await record(a,latest);await record(a,latest);
  await record(a,{...latest,event:event(),code:'ok'});await record(b,latest);
  const past=new Date(Date.now()-10*86400000).toISOString();
  await record(a,{...latest,event:event(),at:past,work:'wr-old',code:'conflict'});
  await record(a,{...latest,code:'私密报错文本'},400);
  await record(a,{...latest,body:'章节正文'},400);
  await record(a,{...latest,at:'2020-01-01T00:00:00Z'},400);
  await record(null,latest,401);await restart();
  const flow=async days=>(await api('/admin/operations?days='+days,admin)).flows;
  const week=await flow(7);
  assert.deepEqual(week.draft,{attempts:3,failures:2,affectedWorks:2,reasons:[{code:'network',count:2,label:'连接或应答异常'}]});
  assert.equal((await flow(30)).draft.affectedWorks,3);
  assert.ok(!JSON.stringify(week).includes('private-key'));
  await api('/api/account/delete',a,{name:'flow_one',password});
  assert.deepEqual((await flow(7)).draft,{attempts:1,failures:1,affectedWorks:1,reasons:[{code:'network',count:1,label:'连接或应答异常'}]});
});
