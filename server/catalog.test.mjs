import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {createService} from './server.mjs';
import {adminCookie} from './test-support/admin.mjs';

test('系统书库支持后台导入、读者搜索、定向推送、移除、旧库迁移与重启',async t=>{
  const tmp=await mkdtemp(join(tmpdir(),'weekend-catalog-')), file=join(tmp,'catalog.db'),adminPassword=randomUUID();
  let service,base,cookie;
  async function start(){
    service=createService({file,adminPassword});
    await new Promise(r=>service.listen(0,'127.0.0.1',r));
    base='http://127.0.0.1:'+service.address().port;
    cookie={cookie:await adminCookie(base,adminPassword)};
  }
  async function stop(){if(service.listening)await new Promise(r=>service.close(r));}
  t.after(async()=>{await stop();await rm(tmp,{recursive:true,force:true});});
  await start();
  async function req(path,headers={},body,status=200){
    const binary=Buffer.isBuffer(body);
    const r=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{...headers,
      ...(body!==undefined&&{'Content-Type':binary?'application/octet-stream':'application/json'})},
      body:binary?body:JSON.stringify(body)});
    const value=r.headers.get('content-type')?.includes('json')?await r.json():Buffer.from(await r.arrayBuffer());
    assert.equal(r.status,status, path+' '+(Buffer.isBuffer(value)?'(file)':JSON.stringify(value)));
    return value;
  }
  const password=randomUUID();
  const register=name=>req('/api/register',{}, {name,password},201);
  const [a,b,c]=await Promise.all(['catalog_alice','catalog_bob','catalog_chang'].map(register));
  const auth=u=>({Authorization:'Bearer '+u.token});
  const importUrl=filename=>'/admin/catalog/import?'+new URLSearchParams({filename});
  const importFile=(filename,body,status,headers=cookie)=>req(importUrl(filename),headers,body,status);
  const epub=await readFile(new URL('./test-support/legacy-manuscript.epub',import.meta.url));
  const digest=createHash('sha256').update(epub).digest('hex');
  await importFile('sample.epub',epub,401,auth(a));
  await importFile('sample.epub',epub,403,{...cookie,Origin:'https://unrelated.invalid'});
  await importFile('bad.pdf',epub,400); await importFile('broken.epub',Buffer.from('whatever'),400);
  await importFile('binary.txt',Buffer.from([0,1,2,3,4]),400);
  const added=await importFile('示例.epub',epub);
  assert.equal(added.duplicate,false);assert.equal(added.book.source,'admin');
  const protectedBook=await readFile(new URL('./test-support/catalog-protected.epub',import.meta.url));
  assert.match((await importFile('受保护.epub',protectedBook,400)).error,/DRM/);
  const retry=await importFile('duplicate.epub',epub);
  assert.equal(retry.book.id,added.book.id);assert.equal(retry.duplicate,true);
  const txt=await importFile('短篇.txt',Buffer.from('A short book.','utf16le'));
  await req('/api/profile',auth(a),{displayName:'晴天'});
  const accounts=await req('/admin/catalog/users?q='+encodeURIComponent('晴天'),cookie);
  assert.deepEqual(accounts.items,[{id:a.id,account:a.name,displayName:'晴天'}]);
  assert.equal((await req('/admin/catalog/users?q='+b.id,cookie)).items[0].id,b.id);
  const push=(id,to,headers=cookie,status)=>req('/admin/catalog/'+id+'/push',headers,{userId:to},status);
  const authorize=id=>req('/admin/control',cookie,{action:'grant',subject:id,value:true,reason:'测试用分发授权'});
  await push(added.book.id,a.id,auth(a),401);
  await push(added.book.id,b.id,cookie,403);
  await authorize(added.book.id);
  await authorize(txt.book.id);
  await push(added.book.id,randomUUID(),cookie,404);
  assert.deepEqual(await push(added.book.id,b.id),{duplicate:false,dismissed:false});
  assert.deepEqual(await push(added.book.id,b.id),{duplicate:true,dismissed:false});
  assert.deepEqual(await push(txt.book.id,b.id),{duplicate:false,dismissed:false});
  const feed=u=>req('/api/library/pushes',auth(u));
  assert.equal((await feed(a)).total,0);assert.equal((await feed(c)).total,0);
  const items=(await feed(b)).items, item=items.find(i=>i.digest===digest);
  assert.equal(items.length,2);assert.equal(items.find(i=>i.format==='txt').encoding,'UTF-16LE');
  assert.equal(item.cloudKey,digest);assert.equal(item.source,'push');assert.ok(item.pushedAt>0);
  assert.equal((await req('/api/library',auth(b))).total,2);
  const read=(id,u,status)=>req('/api/resources/'+id+'/download',auth(u),undefined,status);
  await read(item.id,c,404);await read(added.book.id,b,404);
  assert.deepEqual(await read(item.id,b),epub);
  const dismiss=(u,status)=>req('/api/library/pushes/'+item.id+'/dismiss',auth(u),{},status);
  await dismiss(c,404);await dismiss(b);await dismiss(b);await read(item.id,b,404);
  assert.deepEqual(await push(added.book.id,b.id),{duplicate:true,dismissed:true,dismissedId:item.id});
  const redeliver=(owner,oldId,status=200)=>req('/admin/catalog/'+added.book.id+'/push',cookie,{userId:owner,redeliver:oldId,reason:'读者要求重发'},status);
  await redeliver(c.id,item.id,409); // Confirmation belongs to a different recipient.
  await redeliver(b.id,randomUUID(),409);
  assert.equal((await feed(b)).total,1);
  const results=await Promise.all([redeliver(b.id,item.id),redeliver(b.id,item.id)]);
  assert.deepEqual(results.map(r=>r.duplicate).sort(),[false,true]);
  const replacement=(await feed(b)).items.find(row=>row.digest===digest);
  assert.notEqual(replacement.id,item.id);
  assert.ok(replacement.pushedAt>item.pushedAt);
  await dismiss(b,404); // A late offline dismissal still addresses the retired delivery.
  assert.deepEqual(await read(replacement.id,b),epub);
  assert.deepEqual(await redeliver(b.id,item.id),{duplicate:true,dismissed:false});
  await req('/api/library/pushes/'+replacement.id+'/dismiss',auth(b),{});
  await redeliver(b.id,item.id,409);
  assert.deepEqual(await push(added.book.id,b.id),{duplicate:true,dismissed:true,dismissedId:replacement.id});
  assert.equal((await feed(b)).total,1);
  const upload=(kind,key,body)=>req('/api/resources?'+new URLSearchParams({kind,key,filename:'读本.txt',title:'读本',format:'txt',revision:1}),auth(a),Buffer.from(body));
  await upload('import','read-1','书库正文');
  await upload('file','chat-txt','只出现在聊天中的资料');
  const result=await req('/admin/catalog?q='+encodeURIComponent('读本'),cookie);
  assert.equal(result.total,1);assert.equal(result.items[0].source,'user');
  const book=result.items[0],url='/admin/catalog/'+book.id+'/download';
  await req(url,auth(a),undefined,401); await req(url,cookie,undefined,403);
  assert.equal((await req('/admin/catalog',cookie)).total,3);
  // Simulate an imported edition that predates the system catalog.
  await stop();
  const db=new DatabaseSync(file);
  db.prepare('DELETE FROM system_books WHERE id=?').run(book.id);
  db.close();await start();
  const migrated=(await req('/admin/catalog?q='+encodeURIComponent('读本'),cookie)).items[0];
  assert.ok(migrated);await push(migrated.id,c.id,cookie,403);await authorize(migrated.id);await push(migrated.id,c.id);
  const newDelivery=(await feed(c)).items[0];
  await req('/api/account/delete',auth(a),{name:a.name,password});
  assert.equal((await req('/admin/catalog/'+migrated.id+'/download',cookie)).toString(),'书库正文');
  assert.equal((await read(newDelivery.id,c)).toString(),'书库正文');
  await stop();await start();
  assert.equal((await feed(b)).total,1);
  assert.deepEqual(await req('/admin/catalog/'+added.book.id+'/download',cookie),epub);
  assert.equal((await read(newDelivery.id,c)).toString(),'书库正文');
  const fontBook=await readFile(new URL('./test-support/catalog-fonts.epub',import.meta.url));
  assert.equal((await importFile('内嵌字体.epub',fontBook)).book.format,'epub');
});
