import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createService} from './server.mjs';
import {adminCookie} from './test-support/admin.mjs';

test('账号资料在重启后保留并用于展示，登录与好友查找沿用账户名',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'weekend-profile-')), file=join(dir,'test.sqlite');
  const adminPassword=randomUUID(), password=randomUUID();
  let server,base;
  async function start(){
    server=createService({file,adminPassword});
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    base='http://127.0.0.1:'+server.address().port;
  }
  const stop=()=>new Promise(resolve=>server.close(resolve));
  await start();
  t.after(async()=>{if(server.listening)await stop();await rm(dir,{recursive:true,force:true});});
  async function api(path,{body,session,headers={},status=200}={}){
    const response=await fetch(base+path,{method:body===undefined?'GET':'POST',
      headers:{...(session && {authorization:'Bearer '+session.token}),'content-type':'application/json',...headers},
      body:body===undefined?undefined:JSON.stringify(body)});
    assert.equal(response.status,status,path);
    return response.headers.get('content-type')==='image/jpeg'?Buffer.from(await response.arrayBuffer()):response.json();
  }
  const first=await api('/api/register',{body:{name:'first_reader',password},status:201});
  const second=await api('/api/register',{body:{name:'other_reader',password},status:201});
  // Upgrade a database whose accounts predate profiles.
  await stop();
  const db=new DatabaseSync(file);
  db.exec('DROP VIEW reader_directory; DROP TABLE reader_profiles;');db.close();
  await start();
  const get=(session=first)=>api('/api/profile',{session});
  const patch=(body,session=first,status=200)=>api('/api/profile',{body,session,status});
  const search=account=>api('/api/social/search?account='+account,{session:second});
  const list=session=>api('/api/social/friends',{session});
  assert.deepEqual(await get(),{id:first.id,name:first.name,displayName:first.name,avatarVersion:''});
  await api('/api/profile',{status:401});
  const bytes=await readFile(new URL('./test-support/avatar.jpg',import.meta.url));
  const avatar='data:image/jpeg;base64,'+bytes.toString('base64');
  const avatarVersion=createHash('sha256').update(bytes).digest('hex');
  const avatarUrl='/api/profiles/'+first.id+'/avatar?v='+avatarVersion;
  await Promise.all([patch({avatar}),patch({displayName:'  浮舟📖  '})]);
  const expected={id:first.id,name:first.name,displayName:'浮舟📖',avatarVersion};
  assert.deepEqual(await get(),expected);
  await patch({displayName:'浮舟📖'},second);
  assert.equal((await get(second)).avatarVersion,'');
  assert.deepEqual(await api(avatarUrl,{session:second}),bytes);
  await api(avatarUrl,{status:401});
  await api(avatarUrl.replace(avatarVersion,'f'.repeat(64)),{session:second,status:404});
  await patch({name:'overwritten'},first,400);
  await patch({id:second.id,displayName:'覆盖他人'},first,400);
  await patch({displayName:'不同名称',avatar:'data:image/jpeg;base64,dGV4dA=='},first,400);
  await patch({avatar:'data:image/jpeg;base64,'+Buffer.alloc(65537).toString('base64')},first,413);
  await patch({displayName:'○'.repeat(25)},first,400);
  await patch({displayName:'\u202e'},first,400);
  assert.deepEqual(await get(),expected);
  assert.deepEqual((await search(first.name)).user,{...expected,relation:'none',requestId:null});
  await patch({displayName:'reader_alias'});
  assert.equal((await search('reader_alias')).user,null);
  await api('/api/login',{body:{name:'reader_alias',password},status:401});
  assert.equal((await api('/api/login',{body:{name:first.name,password}})).id,first.id);
  await api('/api/social/requests',{session:first,body:{userId:second.id}});
  const [incoming]=(await list(second)).incoming;
  assert.equal(incoming.displayName,'reader_alias');
  assert.equal(incoming.avatarVersion,avatarVersion);
  await api('/api/social/requests/'+incoming.requestId+'/accept',{session:second,body:{}});
  const friends=(await list(second)).friends;
  assert.equal(friends[0].displayName,'reader_alias');
  assert.equal(friends[0].name,first.name);
  assert.ok(!JSON.stringify(friends).includes('base64'));
  const chat=await api('/api/social/chats/'+first.id+'/messages',{session:second});
  assert.deepEqual(chat.peer,{...expected,displayName:'reader_alias'});
  await stop();await start();
  assert.deepEqual(await get(),chat.peer);
  const cookie=await adminCookie(base,adminPassword);
  const admin=await api('/admin/operations',{headers:{cookie}});
  assert.ok(admin.users.some(row=>row.account===first.name && row.displayName==='reader_alias'));
  await api('/admin/users/'+first.id,{body:{state:'停用'},headers:{cookie}});
  await api(avatarUrl,{session:second,status:404});
  await api('/admin/users/'+first.id,{body:{state:'正常'},headers:{cookie}});
  const fresh=await api('/api/login',{body:{name:first.name,password}});
  assert.equal((await patch({avatar:null},fresh)).avatarVersion,'');
  await api(avatarUrl,{session:second,status:404});
  await patch({avatar},fresh);
  await api('/api/account/delete',{session:fresh,body:{name:first.name,password}});
  await api(avatarUrl,{session:second,status:404});
  const checkDb=new DatabaseSync(file,{readOnly:true});
  assert.equal(checkDb.prepare('SELECT count(*) AS n FROM reader_profiles WHERE owner=?').get(first.id).n,0);
  checkDb.close();
});
