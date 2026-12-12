import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {adminCookie} from './test-support/admin.mjs';
import {createService} from './server.mjs';

async function setup(t){
  const password=randomUUID(), service=createService({file:':memory:',adminPassword:password});
  await new Promise(resolve=>service.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>service.close(resolve)));
  const base='http://127.0.0.1:'+service.address().port;
  const owner={cookie:await adminCookie(base,password)};
  async function request(path,headers={},body,status=200){
    const response=await fetch(base+path,{method:body?'POST':'GET',headers:{...headers,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
    const data=await response.json();
    assert.equal(response.status,status,path+' '+(data.error||''));
    return {...data,cookie:response.headers.get('set-cookie')?.split(';')[0]};
  }
  async function operator(role){
    const name='editor_'+role, password=randomUUID();
    await request('/admin/operator',owner,{name,password,role});
    const {cookie}=await request('/admin/login',{}, {username:name,password});
    return {cookie};
  }
  const reader={authorization:'Bearer '+(await request('/api/register',{}, {name:'reader',password:randomUUID()},201)).token};
  return {request,operator,owner,reader};
}
const start=Date.now(), at=hours=>new Date(start+hours*3600000).toISOString();
const edition=()=>({token:randomUUID(),revision:0,id:0,kind:'book',title:'山中来信',body:'读一封信，写一个回音。',state:'published',starts:at(-1),ends:at(1)});

test('周末选读仅向已登录读者显示当期内容，支持排期、草稿、幂等创建和并发保护',async t=>{
  const {request,operator,owner,reader}=await setup(t);
  const editor=await operator('content'),analyst=await operator('analyst');
  const list=(q='')=>request('/admin/editions'+q,editor);
  const write=(data,status)=>request('/admin/editions',editor,data,status);
  const read=async()=>(await request('/api/editions',reader)).items;
  await request('/api/editions',{},null,401);
  await request('/api/editions',reader,{},405);
  await request('/admin/editions',analyst,null,403);
  await request('/admin/editions',analyst,edition(),403);
  await request('/admin/editions',reader,null,401);
  assert.deepEqual(await read(),[]);
  const initial={...edition(),state:'draft'};
  const {id}=await write(initial);
  assert.equal((await write(initial)).id,id);
  await write({...initial,title:'不同选读'},409);
  await write({...edition(),kind:'writing',title:'即将上线',starts:at(1),ends:at(2)});
  assert.deepEqual(await read(),[]);
  assert.deepEqual((await list()).summary,{draft:1,scheduled:1});
  assert.equal((await list('?state=scheduled')).items[0].title,'即将上线');
  const update={...initial,id,revision:1,state:'published',kind:'challenge'};
  await write(update);
  await write(update,409);
  const {kind,title,body,starts,ends}=update;
  assert.deepEqual(await read(),[{id,kind,bookId:'',title,body,starts,ends}]);
  const record=kind=>({event:randomUUID().replaceAll('-',''),kind,version:17,at:new Date().toISOString(),amount:1,edition:id});
  for(const kind of ['edition_open','edition_open','edition_action']){
    const metric=record(kind);
    await request('/api/engagement',reader,metric);
    await request('/api/engagement',reader,metric);
  }
  await request('/api/engagement',reader,record('reading_log'),400);
  await request('/api/engagement',reader,{...record('edition_open'),edition:9999},400);
  const rows=await list('?state=live&q='+encodeURIComponent('回音'));
  assert.equal(rows.items[0].revision,2);
  assert.deepEqual(rows.items[0].activity,{opens:2,readers:1,actions:1});
  await write({...update,state:'draft',revision:2},409);
  await write({id,revision:2,state:'offline'});
  assert.deepEqual(await read(),[]);
  const overview=await request('/admin/overview?view=audit',owner);
  assert.ok(overview.control.audit.some(a=>a.actor==='editor_content'&&a.action==='下线选读'&&a.subject==='#'+id));
  for(const patch of [{title:' '},{title:'x'.repeat(37)},{body:'x'.repeat(601)},{body:'https://example.org/'},{kind:'unsafe'},{ends:at(-2)},{ends:at(-.5)},{starts:'bad'}]){
    await write({...edition(),...patch},400);
  }
});

test('选读展示数量受限，排期支持首尾相接，后台可翻页',async t=>{
  const {request,owner}=await setup(t);
  for(let i=0;i<12;i++)await request('/admin/editions',owner,edition());
  await request('/admin/editions',owner,edition(),409);
  await request('/admin/editions',owner,{...edition(),starts:at(1),ends:at(2)});
  const result=await request('/admin/editions?page=2',owner);
  assert.equal(result.total,13);
  assert.equal(result.items.length,1);
});

test('选读、阅读与写作新增指标统计去重账号和操作，不接收私有文本',async t=>{
  const {request,owner,reader}=await setup(t);
  const post=(event,status)=>request('/api/engagement',reader,event,status);
  const kinds=['edition_open','edition_action','goal_set','goal_reached','note_create','book_search','shelf_filter','writing_goal_set','listen_timer',
    'notebook_open','replace_text','chat_search','list_save','reading_log','book_finish'];
  const event=()=>({event:randomUUID().replaceAll('-',''),amount:1,version:17,at:new Date().toISOString()});
  for(const kind of kinds){
    const e={kind,...event()};
    await post(e);await post(e);await post({kind,...event()});
  }
  await post({kind:'note_create',...event(),text:'私有文本'},400);
  const {engagement}=await request('/admin/overview?view=features',owner);
  assert.equal(engagement.actions.length,kinds.length);
  for(const {events,users,kind} of engagement.actions){
    assert.equal(users,1);
    assert.equal(events,2);
    assert.equal(engagement.totals[kind],2);
  }
});

test('排期在起点生效，终点自动切换，定时内容不提前泄露',async t=>{
  t.mock.timers.enable({apis:['Date'],now:start});
  const {request,owner,reader}=await setup(t);
  const publish=async data=>(await request('/admin/editions',owner,data)).id;
  const current=async()=>(await request('/api/editions',reader)).items.map(item=>item.id);
  const first=await publish(edition());
  const second=await publish({...edition(),title:'下一期',starts:at(1),ends:at(2)});
  const calendar=async()=>(await request('/admin/editions',owner)).schedule;
  assert.equal((await calendar()).ending.id,first);
  assert.equal((await calendar()).next.id,second);
  assert.deepEqual(await current(),[first]);
  t.mock.timers.tick(3600000);
  assert.equal((await calendar()).ending.id,second);
  assert.equal((await calendar()).next,null);
  assert.deepEqual(await current(),[second]);
  t.mock.timers.tick(3600000);
  assert.deepEqual(await current(),[]);
  const archived=await request('/admin/editions?state=expired',owner);
  assert.equal(archived.total,2);
});

test('荐读只允许关联内置短篇，复制后草稿独立，兼容未关联的旧版请求',async t=>{
  const {request,operator,reader}=await setup(t);
  const editor=await operator('content');
  const save=(post,status)=>request('/admin/editions',editor,post,status);
  for(const role of ['analyst','ops','support']){
    const headers=await operator(role);
    await request('/admin/editions',headers,undefined,403);
    await request('/admin/editions',headers,{...edition(),bookId:'sample-clock'},403);
  }
  for(const bookId of ['private-upload','https://example.org','sample-other',{},null,0])
    await save({...edition(),bookId},400);
  for(const kind of ['challenge','writing'])await save({...edition(),kind,bookId:'sample-mountain'},400);
  for(const bookId of ['sample-mountain','sample-ferry','sample-clock']){
    const template={...edition(),bookId};
    const {id}=await save(template);
    await save({...template,bookId:''},409);
    const copy={...template,token:randomUUID(),state:'draft',title:'另一份草稿'};
    const {id:copyId}=await save(copy);
    assert.notEqual(copyId,id);
    const list=await request('/admin/editions?state=draft',editor);
    assert.equal(list.items.find(x=>x.id===copyId).bookId,bookId);
    const visible=async()=>(await request('/api/editions',reader)).items;
    assert.equal((await visible()).find(x=>x.id===id).bookId,bookId);
    assert.ok(!(await visible()).some(x=>x.id===copyId));
    // An older editor can change a title without silently dropping the active book.
    await save({...edition(),id,revision:1});
    assert.equal((await visible()).find(x=>x.id===id).bookId,bookId);
    await save({...edition(),id,revision:2,bookId:''});
    assert.equal((await visible()).find(x=>x.id===id).bookId,'');
  }
});
