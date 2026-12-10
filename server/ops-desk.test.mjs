import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {DatabaseSync} from 'node:sqlite';
import {createService} from './server.mjs';
import {adminCookie} from './test-support/admin.mjs';

test('版权有效期、批量分发幂等、工单回复与副本恢复、本机快照和隔离演练',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'weekend-desk-')),file=join(dir,'test.sqlite'),adminPassword=randomUUID();
  const server=createService({file,adminPassword});
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  t.after(async()=>{await new Promise(done=>server.close(done));await rm(dir,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+server.address().port;
  const owner={cookie:await adminCookie(base,adminPassword)};
  async function req(path,body,headers=owner,status=200){
    const r=await fetch(base+path,{method:body===undefined?'GET':'POST',
      headers:{'content-type':Buffer.isBuffer(body)?'application/octet-stream':'application/json',...headers},
      body:Buffer.isBuffer(body)?body:JSON.stringify(body)});
    const data=await r.json();
    assert.equal(r.status,status,path+' '+JSON.stringify(data));
    return data;
  }
  const a=await req('/api/register',{name:'desk_reader',password:randomUUID()},{},201);
  const b=await req('/api/register',{name:'desk_reader_b',password:randomUUID()},{},201);
  const auth={authorization:'Bearer '+a.token};
  const {book}=await req('/admin/catalog/import?filename=test.txt',Buffer.from('book'));
  const rights='/admin/desk/rights/'+book.id,batch='/admin/desk/distribute/'+book.id;
  const grant={base:0,status:'已授权',holder:'作者',basis:'试用授权',edition:'第一版',expiry:Date.now()+3600000};
  const delivery={action:'preview',request:randomUUID(),recipients:[a.name,b.id],reason:'首发'};
  await req(batch,delivery,owner,403);
  await req(rights,{...grant,scope:[a.name]});await req(rights,grant,owner,409);
  const source=await req('/api/resources?'+new URLSearchParams({kind:'import',key:'same',filename:'same.txt',format:'txt',title:'private',revision:'1',original:'1'}),Buffer.from('book'),auth);
  assert.ok(source.resource.id);
  const ledger=await req(rights);assert.deepEqual(ledger.scope,[a.name]);assert.ok(ledger.origins.includes('私人归档') && ledger.origins.includes('后台导入'));
  const outside=await req(batch,{...delivery,request:randomUUID(),recipients:[b.name]});assert.equal(outside.skipped,1);
  await req('/admin/catalog/'+book.id+'/push',{userId:b.id},owner,403);
  const preview=await req(batch,{...delivery,recipients:[a.name,'does_not_exist']});
  assert.equal(preview.pending,1);assert.equal(preview.skipped,1);
  assert.equal((await req('/api/library/pushes',undefined,auth)).total,0);
  const action=(name)=>req(batch,{request:delivery.request,action:name});
  await action('start');await action('pause');await wait(1100);
  assert.equal((await action('detail')).sent,0);
  await action('resume');
  for(let i=0;i<60 && (await action('detail')).status==='执行中';i++)await wait(50);
  assert.equal((await action('detail')).sent,1);
  assert.equal((await action('start')).sent,1);
  await req(batch,{...delivery,reason:'changed'},owner,409);
  assert.equal((await req(batch,{...delivery,request:randomUUID()})).skipped,2);
  const db=new DatabaseSync(file);
  t.after(()=>db.close());
  db.prepare('UPDATE desk_rights SET expiry=? WHERE book=?').run(Date.now()-1,book.id);
  assert.equal((await req(rights)).expired,true);
  assert.equal((await req('/api/library/pushes',undefined,auth)).total,0);
  assert.equal((await req('/admin/catalog')).items[0].allowed,0);
  await req(batch,{...delivery,request:randomUUID()},owner,403);
  await req('/admin/control',{action:'grant',subject:book.id,value:true,reason:'旧版操作'},owner,409);

  const original=await fetch(base+'/api/resources/'+source.resource.id+'/download',{headers:auth});
  assert.equal(original.status,200);assert.equal(await original.text(),'book');
  const cleanup=await req('/admin/desk/health',{action:'cleanup-preview'});
  await req('/admin/desk/health',{action:'cleanup',token:randomUUID(),reason:'演练'},owner,409);
  assert.equal((await req('/admin/desk/health',{action:'cleanup',token:cleanup.token,reason:'无候选对象'})).released,0);
  const work={id:'wr-original',title:'原稿',author:'读者',color:'teal',edited:1,chapters:[{id:'wr-c',title:'章节',body:'第一版'}]};
  await req('/api/drafts/'+work.id,{base:0,book:work,deleted:false},auth);
  await req('/api/drafts/'+work.id,{base:1,book:{...work,edited:2,chapters:[{...work.chapters[0],body:'第二版'}]},deleted:false},auth);
  const fid=randomUUID();
  db.prepare("INSERT INTO feedback(id,user_id,event,category,content,created) VALUES(?,?,?,?,?,?)").run(fid,a.id,randomUUID(),'建议','请恢复书稿',new Date().toISOString());
  const target=db.prepare('SELECT id FROM cloud_drafts WHERE owner=?').get(a.id).id;
  const recovery='/admin/desk/recovery/'+target;
  assert.equal((await req(recovery)).history.length,1);
  const recover={base:2,chapter:'wr-c',version:1,reason:'用户申请',ticket:fid,request:randomUUID()};
  await req(recovery,{...recover,ticket:randomUUID()},owner,403);
  const {copy}=await req(recovery,recover);
  assert.equal((await req(recovery,recover)).copy,copy);
  assert.equal((await req('/api/drafts/'+copy,undefined,auth)).book.chapters[0].body,'第一版');
  assert.equal((await req('/api/drafts/'+work.id,undefined,auth)).book.chapters[0].body,'第二版');

  const ticket='/admin/desk/tickets/'+fid;
  const changes={base:0,state:'已处理',priority:'紧急',assignee:'admin',reply:'已创建副本。',note:'仅内部可见'};
  await req(ticket,changes);
  const detail=await req(ticket);
  assert.equal(detail.item.priority,'紧急');assert.equal(detail.item.assignee,'admin');assert.equal(detail.replies[0].side,'staff');
  assert.equal(detail.item.due-Date.parse(detail.item.created),4*3600000);
  await req(ticket,changes,owner,409);
  await req(recovery,{...recover,request:randomUUID()},owner,403);
  assert.equal((await req('/api/my-tickets',undefined,auth)).items[0].replies[0].body,'已创建副本。');
  await req('/api/my-tickets/'+fid+'/reply',{body:'收到，谢谢。'},auth);
  const reopened=await req(ticket);assert.equal(reopened.item.state,'待处理');assert.ok(reopened.item.revision>detail.item.revision);
  assert.ok(reopened.item.due>=detail.item.due);
  await req(ticket,{...changes,base:detail.item.revision},owner,409);

  async function job(action){
    const path='/admin/desk/health';
    const {id}=await req(path,{action});
    for(let i=0;i<100;i++){
      const info=await req(path);assert.equal(info.offsite,false);
      const entry=info.jobs.find(j=>j.id===id);
      if(entry.status!=='执行中'){assert.equal(entry.status,'成功',JSON.stringify(entry));return info;}
      await wait(50);
    }
    assert.fail('后台任务未结束');
  }
  await req('/admin/desk/health',{action:'drill'},owner,409);
  assert.ok((await job('snapshot')).latestSnapshot);
  const health=await job('drill');assert.ok(health.latestDrill);
  assert.equal(health.alerts.includes('尚无可读的本机快照'),false);
});
