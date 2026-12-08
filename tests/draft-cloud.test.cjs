const test=require('node:test'), assert=require('node:assert/strict');
const vm=require('node:vm'), fs=require('node:fs'), path=require('node:path');
const os=require('node:os'), {randomUUID,webcrypto}=require('node:crypto');
const scripts=['write','drafts'].map(name=>new vm.Script(fs.readFileSync(path.join(__dirname,'../app/src/main/assets/'+name+'.js'),'utf8')));
function device(base,session){
  const disk=new Map(),ctx=vm.createContext({
    acBase:base,acSession:session,current:'home',pages:{},navigator:{onLine:true},crypto:webcrypto,
    document:{hidden:false,addEventListener(){},getElementById(){return null;}},
    Android:{loadData:key=>disk.get(key)||'',saveData(key,v){disk.set(key,v);return true;}},
    acSessionActive:()=>!!ctx.acSession,acLocalKey:key=>key+':'+ctx.acSession?.id,
    alert(){},confirm:()=>false,go(id){ctx.current=id;},setTimeout:()=>1,clearTimeout(){},addEventListener(){},
    async acApi(route,body,s){
      if(!ctx.navigator.onLine)throw Error('离线');
      const res=await fetch(base()+'/api/'+route,{headers:{authorization:'Bearer '+s.token,'content-type':'application/json'},method:body?'POST':'GET',body:body?JSON.stringify(body):undefined});
      const data=await res.json();if(!res.ok)throw Object.assign(Error(data.error),{status:res.status});return data;
    }
  });
  ctx.acBase='https://reader.test';
  ctx.window=ctx; scripts.forEach(s=>s.runInContext(ctx));ctx.wrSwitchUser();ctx.drSwitch();
  const run=cmd=>vm.runInContext(cmd,ctx);
  return {ctx,run,books:()=>JSON.parse(run('JSON.stringify(wrState.books)')),sync:()=>ctx.drRetry()};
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
  const [listed]=await items();assert.equal(listed.preview,'正文一\n第二段');assert.equal(listed.account,'alice_cloud');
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
