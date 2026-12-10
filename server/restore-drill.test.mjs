import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createService} from './server.mjs';
import {snapshotDatabase} from './migrate-database.mjs';
import {adminCookie} from './test-support/admin.mjs';

test('隔离恢复演练：账号登录、书稿续写、导出 EPUB、原书逐字节核验',async t=>{
  const root=await mkdtemp(join(tmpdir(),'weekend-restore-'));
  const file=join(root,'original','library.sqlite'),snapshot=join(root,'backup','library.sqlite');
  const restored=join(root,'restored','library.sqlite'),adminPassword=randomUUID();
  let server,base;
  async function start(file,existingDatabase=false){
    server=createService({file,adminPassword,existingDatabase});
    await new Promise(done=>server.listen(0,'127.0.0.1',done));
    base='http://127.0.0.1:'+server.address().port;
  }
  async function stop(){if(server?.listening)await new Promise(done=>server.close(done));}
  t.after(async()=>{await stop();await rm(root,{recursive:true,force:true});});
  async function call(path,headers,body){
    const r=await fetch(base+path,{method:body?'POST':'GET',headers:{'content-type':'application/json',...headers},
      body:body?JSON.stringify(body):undefined});
    assert.ok(r.ok,path+' '+r.status);return r.json();
  }
  const access=login=>({authorization:'Bearer '+login.token});
  const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
  const credentials={name:'drill_reader',password:randomUUID()};
  const draft={id:'wr-drill',title:'恢复演练',author:'测试作者',color:'teal',edited:1,
    chapters:[{id:'wr-chapter',title:'第一章',body:'恢复前的文字。'}]};
  const original=Buffer.from('恢复演练用原书，中文与标点。\r\n'.repeat(30000));
  const uploadInfo=new URLSearchParams({kind:'import',key:'drill-text',title:'演练原书',format:'txt',filename:'演练原书.txt',revision:'1',original:'1'});
  await start(file);
  const writer=access(await call('/api/register',{},credentials));
  const upload=await fetch(base+'/api/resources?'+uploadInfo,{method:'POST',headers:{...writer,'content-type':'application/octet-stream'},body:original});
  assert.equal(upload.status,200);
  const uploaded=(await upload.json()).resource;
  await call('/api/drafts/'+draft.id,writer,{base:0,book:draft,deleted:false});
  // Take the snapshot while the source is serving writes in WAL mode.
  const copied=spawnSync(process.execPath,[fileURLToPath(new URL('./migrate-database.mjs',import.meta.url)),'--snapshot',file,snapshot],
    {encoding:'utf8'});
  assert.ifError(copied.error);assert.equal(copied.status,0,copied.stderr);
  await stop();
  await rm(join(root,'original'),{recursive:true});
  snapshotDatabase(snapshot,restored);
  await start(restored,true);
  const login=access(await call('/api/login',{},credentials));
  const library=await call('/api/drafts',login);
  assert.equal(library.items[0].id,draft.id);
  const recovered=await call('/api/drafts/'+draft.id,login);
  assert.deepEqual(recovered.book.chapters,draft.chapters);
  recovered.book.chapters[0].body+='恢复后继续写。';recovered.book.edited++;
  const ack=await call('/api/drafts/'+draft.id,login,{base:recovered.version,book:recovered.book,deleted:false});
  assert.equal(ack.version,recovered.version+1);
  await stop();await start(restored,true);
  const reader=access(await call('/api/login',{},credentials));
  assert.equal((await call('/api/drafts/'+draft.id,reader)).book.chapters[0].body,recovered.book.chapters[0].body);
  const admin={cookie:await adminCookie(base,adminPassword)};
  const catalog=await call('/admin/books',admin);
  const manuscript=catalog.items.find(row=>row.kind==='work');
  assert.ok(manuscript);
  await call('/api/feedback',reader,{event:randomUUID().replaceAll('-',''),category:'使用问题',content:'恢复演练授权'});
  const {reports}=await call('/admin/operations',admin);
  await call('/admin/books/'+manuscript.id+'/access',admin,{ticket:reports[0].id,reason:'隔离演练'});
  const download=await fetch(base+'/admin/books/'+manuscript.id+'/download',{headers:admin});
  assert.equal(download.status,200);assert.equal(download.headers.get('content-type'),'application/epub+zip');
  const epub=Buffer.from(await download.arrayBuffer());
  const parsed=spawnSync('python3',['-c',[
    'import io, sys, zipfile, xml.etree.ElementTree as et',
    'with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as book:',
    '    assert book.testzip() is None',
    '    assert book.read("mimetype") == b"application/epub+zip"',
    '    chapter = et.fromstring(book.read("chapter-1.xhtml"))',
    '    sys.stdout.buffer.write("".join(chapter.itertext()).encode("utf-8"))'
  ].join('\n')],{input:epub,encoding:'utf8'});
  assert.ifError(parsed.error);assert.equal(parsed.status,0,parsed.stderr);
  assert.ok(parsed.stdout.includes(recovered.book.chapters[0].body));
  const bytes=await fetch(base+'/api/resources/'+uploaded.id+'/download',{headers:reader});
  assert.equal(bytes.status,200);
  const actual=Buffer.from(await bytes.arrayBuffer());
  assert.equal(digest(actual),digest(original));assert.deepEqual(actual,original);
});
