import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { createResources } from './resources.mjs';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createService } from './server.mjs';
import { adminCookie } from './test-support/admin.mjs';

test('书库原件、编辑快照、普通文件、聊天授权与发布重启', async t => {
  const dir=await mkdtemp(join(tmpdir(),'weekend-books-'));
  const config={adminPassword:randomUUID(),file:join(dir,'library.sqlite')};
  let root,server;
  async function start() {
    server=createService(config);
    await new Promise(done=>server.listen(0,'127.0.0.1',done));
    root='http://127.0.0.1:'+server.address().port;
  }
  async function stop(){if(server?.listening)await new Promise(done=>server.close(done));}
  t.after(async()=>{await stop(); await rm(dir,{recursive:true,force:true});});
  await start();
  function headers(u){return u?{authorization:'Bearer '+u.token}:{};}
  async function post(path,body,u){
    const res=await fetch(root+'/api/'+path,{method:'POST',headers:{...headers(u),'content-type':'application/json'},body:JSON.stringify(body)});
    assert.ok(res.ok,path+' '+res.status);return res.json();
  }
  async function upload(u,info,bytes,expected=200){
    const res=await fetch(root+'/api/resources?'+new URLSearchParams(info),{method:'POST',headers:{...headers(u),'content-type':'application/octet-stream'},body:bytes});
    const result=await res.json();assert.equal(res.status,expected,JSON.stringify(result));return result.resource;
  }
  async function get(path,h,status){
    const res=await fetch(root+path,{headers:h});
    assert.equal(res.status,status,path);return res;
  }
  const [a,b,c]=await Promise.all(['winter','spring','summer'].map(name=>post('register',{name,password:randomUUID()})));
  const credential=async()=>({cookie:await adminCookie(root,config.adminPassword)});
  let admin=await credential();
  const meta={kind:'import',key:'import-01',title:'春日手札',author:'河西',filename:'春日手札.txt',revision:100,format:'txt',original:0};
  const bookUrl=r=>'/api/resources/'+r.id+'/download';
  async function allowPrivate(id,ticket){
    const res=await fetch(root+'/admin/books/'+id+'/access',{method:'POST',headers:{...admin,'content-type':'application/json'},body:JSON.stringify({ticket,reason:'核对读者报告'})});
    assert.equal(res.status,200);
  }
  const adminUrl=r=>'/admin/books/'+r.id+'/download';
  const text=Buffer.from('旧书正文'),bytes=randomBytes(720*1024+7);
  const old=await upload(a,{...meta,encoding:'UTF-8'},text);
  const legacyList=await (await get('/api/library',headers(a),200)).json();
  assert.deepEqual(legacyList.items.map(r=>[r.id,r.cloudKey,r.original,r.encoding]),[[old.id,meta.key,0,'UTF-8']]);
  const upgraded={...meta,filename:'春日手札.epub',format:'epub',original:1,preview:'第一章 山道'};
  const book=await upload(a,upgraded,bytes);
  assert.equal((await upload(a,upgraded,bytes)).id,book.id);
  assert.equal((await upload(a,{...meta,revision:101},text)).id,book.id);
  await get(bookUrl(old),headers(a),404);
  const own=await get(bookUrl(book),headers(a),200);
  assert.deepEqual(Buffer.from(await own.arrayBuffer()),bytes);
  assert.match(own.headers.get('content-disposition'),/attachment/);
  await get(bookUrl(book),headers(b),404);
  await get('/admin/books',headers(a),401);
  await get(adminUrl(book),{},401);

  await post('social/requests',{userId:b.id},a);
  const pending=await (await get('/api/social/friends',headers(b),200)).json();
  await post('social/requests/'+pending.incoming[0].requestId+'/accept',{},b);
  const share=(actor,resource)=>post('social/chats/'+b.id+'/messages',{clientId:randomUUID(),resourceId:resource.id},actor);
  const shareBody={clientId:randomUUID(),resourceId:book.id};
  const shared=(await post('social/chats/'+b.id+'/messages',shareBody,a)).message;
  assert.equal((await post('social/chats/'+b.id+'/messages',shareBody,a)).message.id,shared.id);
  await post('report',{message:shared.id,reason:'测试消息申诉'},b);
  const moderation=async(body,code=200)=>{
    const res=await fetch(root+'/admin/oversight',{method:'POST',headers:{...admin,'content-type':'application/json'},body:JSON.stringify(body)});
    assert.equal(res.status,code);return res.json();
  };
  const scoped={owner:b.id,message:shared.id,reason:'复核读者选择的附件'};
  assert.equal((await moderation({...scoped,action:'evidence'})).attachment,1);
  await moderation({...scoped,action:'evidence',owner:c.id},404);
  await moderation({...scoped,action:'hold',days:1});
  await get(bookUrl(book),headers(b),404);
  await get(bookUrl(book),headers(a),200);
  await moderation({...scoped,action:'hold',days:0});
  const report=async()=> (await (await get('/admin/operations?days=7',admin,200)).json()).flows.share;
  assert.deepEqual(await report(),{delivered:1,shelved:0});
  const receipt={event:randomBytes(16).toString('hex'),kind:'shelf',at:new Date().toISOString(),message:shared.id};
  async function reportShelved(actor,body,status){
    const res=await fetch(root+'/api/flows',{method:'POST',headers:{...headers(actor),'content-type':'application/json'},body:JSON.stringify(body)});
    assert.equal(res.status,status);
  }
  await reportShelved(a,receipt,404);await reportShelved(c,receipt,404);
  await get(bookUrl(book),headers(b),200);
  assert.deepEqual(await report(),{delivered:1,shelved:0});
  await reportShelved(b,{...receipt,title:'不应采集'},400);
  await reportShelved(b,receipt,200);await reportShelved(b,receipt,200);
  await reportShelved(b,{...receipt,event:randomBytes(16).toString('hex')},200);
  assert.deepEqual(await report(),{delivered:1,shelved:1});
  const workMeta={...upgraded,kind:'work',key:'draft-1',title:'草木',filename:'草木.epub'};
  const draft=await upload(a,workMeta,Buffer.from('snapshot-1'));
  const prepare = 'resources/'+draft.id+'/prepare-share';
  assert.equal((await post(prepare,{},a)).resource.id,draft.id);
  const denied=await fetch(root+'/api/'+prepare,{method:'POST',headers:{...headers(b),'content-type':'application/json'},body:'{}'});
  assert.equal(denied.status,404);
  const revised=await upload(a,{...workMeta,revision:120},Buffer.from('snapshot-2'));
  await upload(a,{...workMeta,revision:101},Buffer.from('stale draft'),409);
  // The user selected v1, edited the book, and only then pressed Send.
  await get(bookUrl(draft),headers(b),404);
  await share(a,draft);
  assert.equal(await (await get(bookUrl(draft),headers(b),200)).text(),'snapshot-1');
  await get(bookUrl(revised),headers(b),404);
  const fileMeta={...meta,kind:'file',key:'file-1',filename:'笔记.bin',format:'file',original:1};
  const file=await upload(a,fileMeta,Buffer.from([0,12,35,255]));
  const nonBook=(await share(a,file)).message;
  await reportShelved(b,{...receipt,message:nonBook.id},404);
  assert.deepEqual(await report(),{delivered:2,shelved:1});
  await get(adminUrl(file),admin,404);
  await get(bookUrl(file),headers(c),404);
  await get(bookUrl(file),{},401);
  const shelf=await (await get('/api/library?page=2',headers(a),200)).json();
  assert.equal(shelf.page,1);
  assert.deepEqual(shelf.items.map(r=>[r.id,r.cloudKey,r.original,r.encoding]),[[book.id,meta.key,1,null]]);
  assert.equal(shelf.items[0].digest.length,64);
  await get('/api/library',{},401);
  await get('/api/library?page=0',headers(a),400);
  assert.equal((await (await get('/api/library?user='+a.id,headers(b),200)).json()).total,0);
  const list=await (await get('/admin/books',admin,200)).json();
  assert.equal(list.total,2);
  const filtered=await (await get('/admin/books?kind=work&user='+a.id+'&q='+encodeURIComponent('草木'),admin,200)).json();
  assert.deepEqual(filtered.items.map(r=>[r.id,r.account,r.preview]),[[revised.id,a.name,undefined]]);
  await get(adminUrl(revised),admin,403);
  await post('feedback',{event:randomUUID().replaceAll('-',''),category:'使用问题',content:'核对私稿'},a);
  const ticket=(await (await get('/admin/operations',admin,200)).json()).reports[0].id;
  await allowPrivate(revised.id,ticket);
  assert.equal((await (await get('/admin/books/'+revised.id+'/preview',admin,200)).json()).preview,upgraded.preview);
  assert.equal((await (await get('/admin/books?user='+b.id,admin,200)).json()).total,0);
  assert.equal(await (await get(adminUrl(revised),admin,200)).text(),'snapshot-2');
  await upload(null,meta,text,401);
  await upload(a,{...meta,filename:'../test.txt'},text,400);
  await upload(a,{...meta,key:'file-empty'},Buffer.alloc(0),400);

  await stop(); await start(); admin=await credential();
  assert.deepEqual(Buffer.from(await (await get(bookUrl(book),headers(b),200)).arrayBuffer()),bytes);
  assert.deepEqual(Buffer.from(await (await get(bookUrl(file),headers(b),200)).arrayBuffer()),Buffer.from([0,12,35,255]));
  assert.equal((await (await get('/admin/books',admin,200)).json()).total,2);
  // Round-trip an actual exported EPUB, including the recipient's access before shelving.
  const coverImage='data:image/jpeg;base64,'+(await readFile(new URL('../app/src/main/assets/cover.jpg',import.meta.url))).toString('base64');
  const manuscript={id:'wr-jacket',title:'山窗来信',author:'沈青',color:'teal',edited:1,chapters:[],coverImage};
  await post('drafts/wr-jacket',{base:0,deleted:false,book:manuscript},a);
  const catalog=await (await get('/admin/books?kind=work',admin,200)).json();
  const exported=catalog.items.find(row=>row.title===manuscript.title);
  await allowPrivate(exported.id,ticket);
  const epub=Buffer.from(await (await get(adminUrl(exported),admin,200)).arrayBuffer());
  const illustrated=await upload(a,{...workMeta,key:'jacket'},epub);
  const coverUrl='/api/resources/'+illustrated.id+'/cover';
  await get(coverUrl,{},401);
  await get(coverUrl,headers(b),404);
  assert.deepEqual(await (await get(coverUrl,headers(a),200)).json(),{image:coverImage});
  await share(a,illustrated);
  assert.deepEqual(await (await get(coverUrl,headers(b),200)).json(),{image:coverImage});
  await get(coverUrl,headers(c),404);
  assert.deepEqual(await (await get('/api/resources/'+book.id+'/cover',headers(b),200)).json(),{});
  const vector=await upload(a,{...workMeta,key:'vector'},await readFile(new URL('./test-support/legacy-manuscript.epub',import.meta.url)));
  assert.deepEqual(await (await get('/api/resources/'+vector.id+'/cover',headers(a),200)).json(),{color:'#ba9c65'});
  await post('social/friends/'+b.id+'/remove',{},a);
  await get(coverUrl,headers(b),404);
  await get(bookUrl(book),headers(b),404);
  await get(bookUrl(file),headers(b),404);
});

test('分享预留只保留选定快照，历史上传不会替换新版，过期时仍保留已发送的附件', async t=>{
  const db=new DatabaseSync(':memory:'), shared=new Set();
  t.after(()=>db.close());
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT); INSERT INTO users VALUES ('r','r')");
  const archive=createResources(db,id=>shared.has(id));
  const base={kind:'work',key:'m',title:'河岸',author:'',filename:'河岸.epub',format:'epub'};
  async function upload(version,pin=false) {
    const req=Readable.from([Buffer.from('选中的版本 '+version)]); req.headers={'content-type':'application/octet-stream'};
    return archive.upload(req,'r',new URLSearchParams({...base,revision:String(version),pin:pin?'1':'0'}),()=>{});
  }
  const one=await upload(1,true);
  const two=await upload(2);
  const three=await upload(3);
  assert.equal(archive.shareableResource('r',two.id),null);
  assert.equal(archive.prepareShare('r',one.id).id,one.id);
  const late=await upload(2,true);
  assert.equal((await upload(2,true)).id,late.id);
  assert.deepEqual(archive.list(new URLSearchParams()).items.map(x=>x.id),[three.id]);
  const count=()=>db.prepare('SELECT count(*) n FROM archive_resources').get().n;
  assert.equal(count(),3);
  archive.sweep();assert.equal(count(),3);
  const until=db.prepare('SELECT expires FROM archive_share_reservations WHERE resource_id=?').get(one.id).expires;
  assert.ok(until>Date.now()+23*60*60*1000 && until<=Date.now()+24*60*60*1000);
  shared.add(one.id);
  db.prepare('UPDATE archive_share_reservations SET expires=0').run();
  archive.sweep();assert.equal(count(),2);
  assert.equal(archive.shareableResource('r',late.id),null);
  assert.ok(archive.shareableResource('r',one.id));
  shared.clear();archive.sweep();assert.equal(count(),1);
});

test('大文件替换、下载中断重启和配额拒绝保留正确的版本', async t => {
  const temporary=await mkdtemp(join(tmpdir(),'weekend-quota-'));
  const db=new DatabaseSync(':memory:');
  t.after(async()=>{db.close();await rm(temporary,{recursive:true,force:true});});
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT); INSERT INTO users VALUES ('reader','reader')");
  const service=createResources(db,()=>false);
  const count=(db,table)=>db.prepare('SELECT COUNT(*) n FROM '+table).get().n;
  const params=new URLSearchParams({kind:'file',key:'file-one',title:'海堤',author:'',filename:'海堤.txt',format:'txt',revision:'1'});
  async function put(bytes,info=params) {
    const req=Readable.from([bytes.subarray(0,19),bytes.subarray(19)]);
    req.headers={'content-type':'application/octet-stream'};
    return service.upload(req,'reader',info,()=>{});
  }
  const payload=randomBytes(1024*1024+3);
  const first=await put(payload);
  assert.equal(count(db,'archive_chunks'),5);
  // Pause a reader at the first chunk while a new version is committed.
  const res=new EventEmitter(), output=[];
  res.writeHead=()=>{};res.end=()=>{};
  res.write=chunk=>{output.push(Buffer.from(chunk));return output.length!==1;};
  const reading=service.download(res,first.id,'reader',()=>false);
  assert.equal(output.length,1);
  params.set('revision','2');
  const second=await put(Buffer.from('新正文'));
  assert.notEqual(second.id,first.id);
  assert.equal(count(db,'archive_resources'),1);
  assert.equal(count(db,'archive_blobs'),2);
  // A snapshot taken now represents the committed state after a process interruption.
  const snapshot=join(temporary,'restart.sqlite');
  db.prepare('VACUUM INTO ?').run(snapshot);
  const restart=new DatabaseSync(snapshot);
  try {
    restart.exec('PRAGMA foreign_keys=ON');
    createResources(restart,()=>false);
    assert.equal(count(restart,'archive_blobs'),1);
    assert.equal(count(restart,'archive_chunks'),1);
    assert.equal(restart.prepare('SELECT id FROM archive_heads').get().id,second.id);
  } finally {restart.close();}
  res.emit('drain');
  await reading;
  assert.deepEqual(Buffer.concat(output),payload);
  assert.equal(count(db,'archive_chunks'),1);

  // Seed the accounting boundary without allocating a gigabyte in a test.
  const filler=new URLSearchParams(params);
  filler.set('key','another-work');
  const reserved=await put(Buffer.from('其它'),filler);
  db.prepare('UPDATE archive_resources SET size=? WHERE id=?').run(1024**3-7,reserved.id);
  params.set('revision','3');
  await assert.rejects(put(Buffer.from('这一版超过剩余配额')),err=>err.status===413);
  assert.ok(service.shareableResource('reader',second.id));
  assert.equal(count(db,'archive_heads'),2);
  assert.equal(count(db,'archive_resources'),2);
  assert.equal(count(db,'archive_blobs'),2);
  const small=await put(Buffer.from('足够'));
  assert.equal(service.shareableResource('reader',small.id).revision,3);
});
