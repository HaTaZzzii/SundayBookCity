import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createService} from './server.mjs';

test('注销以当前密码和会话确认，删除个人资料并保留其他账号已独立保存的副本',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'reader-account-erasure-'));
  const file=join(dir,'test.sqlite'),svc=createService({file,adminPassword:randomUUID()});
  await new Promise(resolve=>svc.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+svc.address().port+'/api/';
  const db=new DatabaseSync(file);
  t.after(async()=>{db.close();await new Promise(resolve=>svc.close(resolve));await rm(dir,{recursive:true,force:true});});
  const headers=(s)=>s?{Authorization:'Bearer '+s.token}:{};
  async function call(path,s,body,status=200){
    const r=await fetch(url+path,{method:body?'POST':'GET',headers:{...headers(s),'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
    const data=await r.json();assert.equal(r.status,status,path+' '+JSON.stringify(data));return data;
  }
  const a={name:'spring',password:randomUUID()},b={name:'autumn',password:randomUUID()};
  const al=await call('register',null,a,201),bl=await call('register',null,b,201);
  const second=await call('login',null,a);
  async function upload(s,name,body){
    const q=new URLSearchParams({kind:'import',key:name,filename:name+'.txt',title:name,format:'txt',revision:1});
    const r=await fetch(url+'resources?'+q,{method:'POST',headers:{...headers(s),'Content-Type':'application/octet-stream'},body});
    assert.equal(r.status,200);return (await r.json()).resource;
  }
  const same=await upload(al,'spring','independent copy'),owned=await upload(bl,'autumn','independent copy');
  await upload(al,'private','private copy');
  const work={id:'wr-example',title:'窗外',author:'秋水',color:'teal',chapters:[{id:'wr-line',title:'溪流',body:'走下山坡。'}],edited:3};
  await call('drafts/wr-example',al,{book:work,base:0,deleted:false});
  await call('drafts/wr-example',bl,{book:{...work,title:'星河'},base:0,deleted:false});
  await call('feedback',al,{event:'a'.repeat(32),category:'功能建议',content:'test'});
  await call('usage',al,{event:'b'.repeat(32),action:'app_open',at:new Date().toISOString()});
  await call('social/requests',al,{userId:bl.id});
  const incoming=(await call('social/friends',bl)).incoming[0];
  await call('social/requests/'+incoming.requestId+'/accept',bl,{});
  await call('social/chats/'+bl.id+'/messages',al,{clientId:randomUUID(),text:'note',resourceId:same.id});
  const changes=[{book:'wr__'+work.id,key:'pos',at:15,nonce:'c'.repeat(32),value:{chapter:'wr-line',anchor:3}}];
  await call('reading-state',null,{cursor:0,changes},401);
  await call('reading-state',al,{cursor:0,changes});
  assert.equal((await call('reading-state',second,{cursor:0,changes:[]})).items[0].value.anchor,3);
  assert.deepEqual((await call('reading-state',bl,{cursor:0,changes:[]})).items,[]);
  await call('account/delete',al,{...a,password:randomUUID()},403);
  await call('account/delete',bl,a,400);
  await call('account/delete',null,a,401);
  assert.equal((await call('session',al)).id,al.id);
  await call('account/delete',al,a);
  await call('session',al,null,410);await call('session',second,null,410);
  await call('login',null,a,401);
  assert.equal((await call('session',bl)).id,bl.id);
  assert.equal((await call('social/friends',bl)).friends.length,0);
  assert.equal(await (await fetch(url+'resources/'+owned.id+'/download',{headers:headers(bl)})).text(),'independent copy');
  await call('resources/'+same.id+'/download',bl,null,404);
  for (const [table,col] of [['users','id'],['sessions','user_id'],['feedback','user_id'],['usage_events','user_id'],['metrics','user_id'],['archive_resources','owner'],['reading_state','owner']]){
    assert.equal(db.prepare('SELECT count(*) AS n FROM '+table+' WHERE '+col+'=?').get(al.id).n,0,table);
  }
  assert.equal(db.prepare('SELECT count(*) AS n FROM social_messages').get().n,0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM archive_blobs').get().n,2);
  assert.equal(db.prepare('SELECT count(*) AS n FROM system_books').get().n,2);
  assert.equal(db.prepare('SELECT count(*) n FROM cloud_drafts WHERE owner=?').get(al.id).n,0);
  assert.equal((await call('drafts/wr-example',bl)).book.title,'星河');
  const fresh=await call('register',null,a,201);
  assert.notEqual(fresh.id,al.id);
});
