const test=require('node:test'), assert=require('node:assert/strict');
const vm=require('node:vm'), fs=require('node:fs'), path=require('node:path');
const os=require('node:os'), {randomUUID,webcrypto}=require('node:crypto');
const scripts=['write','drafts'].map(name=>new vm.Script(fs.readFileSync(path.join(__dirname,'../app/src/main/assets/'+name+'.js'),'utf8')));
async function readPermission(base,admin,reader,book){
  const post=(path,headers,body)=>fetch(base+path,{method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await post('/api/feedback',{authorization:'Bearer '+reader.token},{event:randomUUID().replaceAll('-',''),category:'使用问题',content:'测试工单'})).status,200);
  const {reports}=await (await fetch(base+'/admin/operations',{headers:admin})).json();
  const ticket=reports.find(r=>r.userId===reader.id).id;
  assert.equal((await post('/admin/books/'+book+'/access',admin,{ticket,reason:'验证导出内容'})).status,200);
}
function device(base,session,disk=new Map()){
  const requests=[],ctx=vm.createContext({
    acBase:base,acSession:session,current:'home',pages:{},navigator:{onLine:true},crypto:webcrypto,
    document:{hidden:false,addEventListener(){},getElementById(){return null;}},
    Android:{loadData:key=>disk.get(key)||'',saveData(key,v){disk.set(key,v);return true;}},
    acSessionActive:()=>!!ctx.acSession,acLocalKey:key=>key+':'+ctx.acSession?.id,
    alert(){},confirm:()=>false,go(id){ctx.current=id;},setTimeout:()=>1,clearTimeout(){},addEventListener(){},
    async acApi(route,body,s){
      if(!ctx.navigator.onLine)throw Error('离线');
      if(body)requests.push({route,body:JSON.parse(JSON.stringify(body))});
      const res=await fetch(base()+'/api/'+route,{headers:{authorization:'Bearer '+s.token,'content-type':'application/json'},method:body?'POST':'GET',body:body?JSON.stringify(body):undefined});
      const data=await res.json();if(!res.ok)throw Object.assign(Error(data.error),{status:res.status});return data;
    }
  });
  ctx.acBase='https://reader.test';
  ctx.window=ctx; scripts.forEach(s=>s.runInContext(ctx));ctx.wrSwitchUser();ctx.drSwitch();
  const run=cmd=>vm.runInContext(cmd,ctx);
  return {ctx,run,requests,disk,books:()=>JSON.parse(run('JSON.stringify(wrState.books)')),sync:()=>ctx.drRetry()};
}
test('在线书稿可在全新设备恢复编辑，冲突副本、回收状态、账户隔离和后台 EPUB 均持久保存',async t=>{
  const {createService}=await import('../server/server.mjs');
  const {adminCookie}=await import('../server/test-support/admin.mjs');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'weekend-drafts-')),config={file:path.join(dir,'db'),adminPassword:randomUUID()};
  let server,root;
  const start=async()=>{server=createService(config);await new Promise(r=>server.listen(0,'127.0.0.1',r));root='http://127.0.0.1:'+server.address().port;};
  const stop=async()=>{if(server.listening)await new Promise(r=>server.close(r));};
  t.after(async()=>{await stop();fs.rmSync(dir,{recursive:true,force:true});});
  await start();
  const auth=async(action,name,password)=>{const res=await fetch(root+'/api/'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name,password})});assert.ok(res.ok);return res.json();};
  const password=randomUUID(),alice=await auth('register','alice_cloud',password),bob=await auth('register','bob_cloud',randomUUID());
  const first=device(()=>root,alice),other=device(()=>root,bob);
  assert.equal(await first.sync(),true);
  const cover='data:image/jpeg;base64,'+fs.readFileSync(path.join(__dirname,'../app/src/main/assets/cover.jpg')).toString('base64');
  const book={id:'wr-a',title:'远山',author:'山河',color:'clay',coverImage:cover,edited:1,lastChapterId:'wr-c2',
    chapters:[{id:'wr-c2',title:'冬',body:'正文一\n第二段'},{id:'wr-c1',title:'春',body:'🌿'}]};
  first.ctx.book=book;first.run('wrState.books=[book];wrPersist()');
  assert.equal(await first.ctx.drBeforeLogout(),true);
  await stop();await start();
  const fresh=device(()=>root,await auth('login','alice_cloud',password));
  assert.equal(await fresh.sync(),true);assert.deepEqual(fresh.books(),[book]);
  assert.equal(await other.sync(),true);assert.deepEqual(other.books(),[]);
  await assert.rejects(other.ctx.acApi('drafts/wr-a',undefined,bob),e=>e.status===404);
  const admin={cookie:await adminCookie(root,config.adminPassword)};
  const items=async()=> (await (await fetch(root+'/admin/books?kind=work&user='+alice.id,{headers:admin})).json()).items;
  const [listed]=await items();assert.equal(listed.preview,undefined);await readPermission(root,admin,alice,listed.id);assert.equal(listed.account,'alice_cloud');
  const file=await fetch(root+'/admin/books/'+listed.id+'/download',{headers:admin});
  assert.equal(file.status,200);const bytes=Buffer.from(await file.arrayBuffer());assert.equal(bytes.length,listed.size);
  const {recoverLegacyWork}=await import('../server/legacy-manuscript.mjs');
  const read=recoverLegacyWork(bytes,{key:book.id,...book,format:'epub',revision:book.edited});
  assert.deepEqual(read.chapters.map(c=>[c.title,c.body]),book.chapters.map(c=>[c.title,c.body]));
  assert.equal(read.coverImage,cover);
  // Seed only a 0.4.0 reading archive for Bob: there is no structured snapshot on his account.
  const attrs=new URLSearchParams({kind:'work',key:book.id,title:book.title,author:book.author,
    format:'epub',filename:'远山.epub',revision:1});
  const uploaded=await fetch(root+'/api/resources?'+attrs,{method:'POST',headers:{
    authorization:'Bearer '+bob.token,'content-type':'application/octet-stream'},body:bytes});
  assert.equal(uploaded.status,200);
  assert.equal(await other.sync(),true);
  const migrated=other.books()[0];
  assert.equal(migrated.coverImage,cover);
  assert.deepEqual(migrated.chapters.map(c=>c.body),book.chapters.map(c=>c.body));
  const oldDevice=device(()=>root,bob);
  oldDevice.ctx.original=book;oldDevice.run('wrState.books=[original];wrPersist()');
  assert.equal(await oldDevice.sync(),true);
  const converted=device(()=>root,bob);assert.equal(await converted.sync(),true);
  assert.deepEqual(converted.books(),[book]);
  fresh.ctx.navigator.onLine=false;fresh.run('wrState.books[0].chapters[0].body="离线修改";wrState.books[0].edited++;wrPersist()');
  assert.equal(await fresh.ctx.drBeforeLogout(),false);
  first.run('wrState.books[0].title="另一台设备的修改";wrState.books[0].edited++;wrPersist()');assert.equal(await first.sync(),true);
  fresh.ctx.navigator.onLine=true;assert.equal(await fresh.sync(),true);assert.equal(await fresh.sync(),true);
  const merged=fresh.books();assert.equal(merged.length,2);
  assert.equal(merged.find(b=>b.id===book.id).title,'另一台设备的修改');
  assert.equal(merged.find(b=>b.id!==book.id).chapters[0].body,'离线修改');
  first.run("wrRemove('book','wr-a')");assert.equal(await first.sync(),true);
  assert.equal(await fresh.sync(),true);assert.equal(fresh.books().length,1);
  assert.ok(fresh.run("wrState.trash.some(t=>t.bookId==='wr-a')"));
  assert.equal((await items()).length,1);
  fresh.run("wrRestore(wrState.trash.find(t=>t.bookId==='wr-a').id)");assert.equal(await fresh.sync(),true);
  assert.equal((await items()).length,2);
});

async function cloud(t) {
  const {createService}=await import('../server/server.mjs');
  const {adminCookie}=await import('../server/test-support/admin.mjs');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wr-sync-')),file=path.join(dir,'db'),adminPassword=randomUUID();
  const server=createService({file,adminPassword});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const base='http://127.0.0.1:'+server.address().port;
  const stop=async()=>{if(server.listening)await new Promise(r=>server.close(r));};
  t.after(async()=>{await stop();fs.rmSync(dir,{recursive:true,force:true});});
  const register=async name=>{
    const res=await fetch(base+'/api/register',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({name,password:randomUUID()})});
    assert.equal(res.status,201);return res.json();
  };
  return {base,file,register,stop,admin:async()=>({cookie:await adminCookie(base,adminPassword)})};
}

function manuscript(){
  return {id:'wr-history',title:'潮汐',author:'作者',color:'teal',edited:1,lastChapterId:'wr-a',
    chapters:[{id:'wr-a',title:'序',body:'第一版'},{id:'wr-b',title:'尾',body:'结尾'}]};
}
function saveBook(client,book){
  client.ctx.sample=book;
  client.run('wrState.books=[sample];wrPersist()');
}
function edit(client,index,text){
  client.ctx.nextText=text;
  client.run('wrState.books[0].chapters['+index+'].body=nextText;wrState.books[0].edited=wrTouch(wrState.books[0]);wrPersist()');
}

test('an offline deletion racing another device’s edit preserves both manuscripts and chapter trash after reinstall',async t=>{
  const c=await cloud(t),s=await c.register('writer_conflict');
  const a=device(()=>c.base,s),b=device(()=>c.base,s);
  saveBook(a,manuscript());assert.equal(await a.sync(),true);assert.equal(await b.sync(),true);
  b.ctx.navigator.onLine=false;edit(b,1,'离线写作');
  b.run("wrRemove('chapter','wr-a');wrRemove('book','wr-history')");
  edit(a,0,'联网作者的修改');assert.equal(await a.sync(),true);
  b.ctx.navigator.onLine=true;assert.equal(await b.sync(),true);assert.equal(await b.sync(),true);
  const clean=device(()=>c.base,s);assert.equal(await clean.sync(),true);
  assert.equal(clean.books()[0].chapters[0].body,'联网作者的修改');
  const removed=JSON.parse(clean.run("JSON.stringify(wrState.trash.find(t=>t.kind==='book'))"));
  assert.notEqual(removed.bookId,'wr-history');assert.equal(removed.item.chapters[0].body,'离线写作');
  clean.run("wrRestore(wrState.trash.find(t=>t.kind==='chapter').id)");
  assert.equal(await clean.sync(),true);
  const again=device(()=>c.base,s);assert.equal(await again.sync(),true);
  const restored=again.books().find(b=>b.id===removed.bookId);
  assert.deepEqual(restored.chapters.map(c=>c.body),['第一版','离线写作']);
  assert.equal(again.run('wrState.trash.length'),0);
});

test('chapter versions are private and bounded, recovery makes a copy, and EPUBs are generated only on demand',async t=>{
  const c=await cloud(t),owner=await c.register('history_owner'),other=await c.register('history_other');
  const d=device(()=>c.base,owner);
  const {DatabaseSync}=require('node:sqlite'),db=new DatabaseSync(c.file,{readOnly:true});
  t.after(()=>db.close());
  saveBook(d,manuscript());assert.equal(await d.sync(),true);
  const cache=()=>db.prepare("SELECT length(epub) n FROM cloud_drafts WHERE local_key='wr-history'").get().n;
  assert.equal(cache(),0);
  for(let i=0;i<22;i++){edit(d,0,'第 '+i+' 版');assert.equal(await d.sync(),true);}
  const list=await d.ctx.acApi('drafts/wr-history?chapter=wr-a',undefined,owner);
  assert.equal(list.items.length,20);
  await assert.rejects(d.ctx.acApi('drafts/wr-history?chapter=wr-a&version=1',undefined,owner),e=>e.status===404);
  await assert.rejects(d.ctx.acApi('drafts/wr-history?chapter=wr-a',undefined,other),e=>e.status===404);
  d.run("wrSelectBook('wr-history');wrEdit('wr-a')");
  await d.ctx.wrOpenHistory(list.items[0].version);
  d.ctx.wrCopyHistory();
  const chapters=d.books()[0].chapters;
  assert.equal(chapters[0].body,'第 21 版');assert.equal(chapters[1].body,'第 20 版');
  assert.notEqual(chapters[0].id,chapters[1].id);assert.equal(await d.sync(),true);
  // An older app writes a complete book while knowing nothing about the trash protocol.
  const remote=await d.ctx.acApi('drafts/wr-history',undefined,owner),old=remote.book;
  old.chapters=old.chapters.filter(c=>c.id!=='wr-b');old.edited++;
  await d.ctx.acApi('drafts/wr-history',{book:old,base:remote.version,deleted:false},owner);
  const restore=device(()=>c.base,owner);
  assert.equal(await restore.sync(),true);
  assert.equal(restore.run("wrState.trash.find(t=>t.kind==='chapter').item.body"),'结尾');
  assert.equal(cache(),0);
  const admin=await c.admin();
  const rows=await (await fetch(c.base+'/admin/books?kind=work',{headers:admin})).json();
  assert.ok(rows.items[0].size>0);assert.equal(cache(),rows.items[0].size);
  await readPermission(c.base,admin,owner,rows.items[0].id);
  const file=await fetch(c.base+'/admin/books/'+rows.items[0].id+'/download',{headers:admin});
  assert.equal((await file.arrayBuffer()).byteLength,rows.items[0].size);
});

test('a large work survives process death after every keystroke using a chapter delta; cloud sends the changed span',async t=>{
  const c=await cloud(t),s=await c.register('writer_journal'),d=device(()=>c.base,s);
  const book=manuscript(),big='山川水色🌿'.repeat(20000);
  book.chapters[0].body=big;
  for(let i=0;i<10;i++)book.chapters.push({id:'wr-long-'+i,title:'长章',body:big});
  saveBook(d,book);assert.equal(await d.sync(),true);
  const nodes={'wr-text':{dataset:{}},'wr-title':{value:'序'},'wr-count':{},'wr-saved':{}};
  d.ctx.document.getElementById=id=>nodes[id];
  d.ctx.wrSurfaceText=()=>big+'甲';
  d.run("wrSelectBook('wr-history');wrEdit('wr-a')");
  d.ctx.navigator.onLine=false;
  const snapshot=d.disk.get('manuscripts-v1:'+s.id);
  assert.equal(d.ctx.wrTyping(),true);
  assert.equal(d.disk.get('manuscripts-v1:'+s.id),snapshot);
  const raw=d.disk.get('manuscripts-edit-v1:'+s.id);
  assert.ok(Buffer.byteLength(raw)<500);
  const recovered=device(()=>c.base,s,d.disk);
  assert.equal(recovered.books()[0].chapters[0].body,big+'甲');
  d.ctx.wrSurfaceText=()=>big+'甲乙';assert.equal(d.ctx.wrTyping(),true);
  d.ctx.navigator.onLine=true;assert.equal(await d.sync(),true);
  const patch=d.requests.at(-1).body;
  assert.equal(patch.patch.chapters.length,1);assert.equal(patch.patch.chapters[0].splice.text,'甲乙');
  assert.ok(Buffer.byteLength(JSON.stringify(patch))<500);
  const all=device(()=>c.base,s);assert.equal(await all.sync(),true);
  assert.equal(all.books()[0].chapters[0].body,big+'甲乙');
  // If a process stops between snapshot commit and journal removal, the stale edit cannot override it.
  const originalSave=d.ctx.Android.saveData;
  d.ctx.Android.saveData=(key,v)=>key.startsWith('manuscripts-edit-v1:') && v===''?false:originalSave(key,v);
  d.run("wrRemove('chapter','wr-a')");
  const reopened=device(()=>c.base,s,d.disk);
  assert.equal(reopened.books()[0].chapters.some(c=>c.id==='wr-a'),false);
  assert.equal(reopened.run("wrState.trash.find(t=>t.kind==='chapter').item.body"),big+'甲乙');
});

test('offline downgrade preparation fills every live EPUB, resumes after a write error and leaves trashed works alone',async t=>{
  const c=await cloud(t),s=await c.register('writer_downgrade'),d=device(()=>c.base,s);
  for(const id of ['wr-one','wr-two','wr-three']){
    const book={...manuscript(),id};
    await d.ctx.acApi('drafts/'+id,{base:0,book,deleted:id==='wr-three'},s);
  }
  await c.stop();
  const {DatabaseSync}=require('node:sqlite'),db=new DatabaseSync(c.file);t.after(()=>db.close());
  db.exec("CREATE TRIGGER test_storage_error BEFORE UPDATE OF epub ON cloud_drafts WHEN OLD.local_key='wr-two' AND length(NEW.epub)>0 BEGIN SELECT RAISE(ABORT,'storage unavailable'); END");
  const prepare=()=>require('node:child_process').spawnSync(process.execPath,
    [path.join(__dirname,'../server/server.mjs'),'--prepare-legacy-exports'],{env:{...process.env,DB_PATH:c.file},encoding:'utf8'});
  const bytes=id=>db.prepare('SELECT epub FROM cloud_drafts WHERE local_key=?').get(id).epub;
  const first=prepare();assert.equal(first.status,1);assert.match(first.stderr,/storage unavailable/);
  assert.ok(bytes('wr-one').length);assert.equal(bytes('wr-two').length,0);
  db.exec('DROP TRIGGER test_storage_error');
  const restored=prepare();assert.equal(restored.status,0,restored.stderr);assert.match(restored.stdout,/已补齐 1 部/);
  const {recoverLegacyWork}=await import('../server/legacy-manuscript.mjs');
  const book=recoverLegacyWork(Buffer.from(bytes('wr-two')),{...manuscript(),key:'wr-two',format:'epub',revision:1});
  assert.deepEqual(book.chapters.map(c=>c.body),manuscript().chapters.map(c=>c.body));
  assert.equal(bytes('wr-three').length,0);assert.match(prepare().stdout,/已补齐 0 部/);
});

test('人物图随作品跨设备保存、备份和删除，旧客户端更新章节保留新设备的图片',async t=>{
  const cloudStore=await cloud(t),session=await cloudStore.register('art_writer');
  const a=device(()=>cloudStore.base,session),b=device(()=>cloudStore.base,session);
  const book=manuscript();
  const photo='data:image/jpeg;base64,'+fs.readFileSync(path.join(__dirname,'../server/test-support/avatar.jpg')).toString('base64');
  const gallery=[{id:'wr-portrait',prompt:'山间旅人',image:photo}];
  saveBook(a,book);assert.equal(await a.sync(),true);
  a.ctx.gallery=gallery;
  a.run('wrState.books[0].characters=gallery;wrState.books[0].edited++;wrPersist()');
  assert.equal(await a.sync(),true);assert.deepEqual(a.requests.at(-1).body.patch.characters,gallery);
  assert.equal(await b.sync(),true);assert.deepEqual(b.books()[0].characters,gallery);
  const cloned=JSON.parse(b.run('JSON.stringify(wrCloneBackupBook(wrState.books[0]))'));
  assert.equal(cloned.characters[0].image,photo);assert.equal(cloned.characters[0].prompt,gallery[0].prompt);
  assert.notEqual(cloned.characters[0].id,gallery[0].id);

  const api=(body)=>a.ctx.acApi('drafts/'+book.id,body,session);
  const current=await api();
  const legacy={...current.book,title:'旧版改名',edited:current.book.edited+1};
  delete legacy.characters;
  const next=await api({base:current.version,deleted:false,book:legacy});
  assert.deepEqual((await api()).book.characters,gallery);
  await assert.rejects(api({base:current.version,deleted:false,patch:{chapters:[],characters:[]}}),e=>e.status===409);
  const overflow=Array.from({length:13},(_,i)=>({...gallery[0],id:'wr-c-'+i}));
  for (const invalid of [overflow,[gallery[0],gallery[0]],[{...gallery[0],image:'invalid'}]]) {
    await assert.rejects(api({base:next.version,deleted:false,patch:{chapters:[],characters:invalid}}),e=>e.status===400);
  }
  assert.equal(await b.sync(),true);
  b.run('wrState.books[0].characters=[];wrState.books[0].edited++;wrPersist()');
  assert.equal(await b.sync(),true);assert.deepEqual(b.requests.at(-1).body.patch.characters,[]);
  const after=(await api()).book;assert.deepEqual(after.characters,[]);assert.deepEqual(after.chapters,book.chapters);
  assert.equal(after.title,legacy.title);assert.equal(await a.sync(),true);assert.deepEqual(a.books()[0].characters,[]);
});
