const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const scripts = ['icons','app','account','profile','chapter-surface','editor-layout','write','read'].map(name => new vm.Script(
  fs.readFileSync(path.join(__dirname,'../app/src/main/assets', name + '.js'),'utf8'), { filename:name+'.js' }
));
const base = 'https://reader.example.test';
function session(id) {
  return { id, name:id, token:'token-' + id, expires:Date.now() + 86400000, base };
}
const key = id => 'auth.outbox:remote.' + id;
function device(records = new Map(), onlineBase = base) {
  const elements = new Map(), requests = [], failures = [];
  const document = {
    hidden:false, addEventListener() {}, querySelector() { return null; },
    getElementById(id) {
      if (!elements.has(id)) elements.set(id,{ isConnected:true, value:'', childNodes:[], dataset:{}, querySelector:() => null });
      return elements.get(id);
    }
  };
  const Android = {
    apiBase:() => onlineBase, loadData:k => records.get(k) || '',
    saveData(k,v) { records.set(k,v); return true; },
    useLibrary(){}, setBarsDark(){}, pickBook(){}, createDocument(){}, pickBackup(){},
    deleteBook(){}, commitBook(){return '';}, discardBook(){}, readPage(){return '正文';}
  };
  const ctx = vm.createContext({
    Android, document, crypto:webcrypto, Blob, TextEncoder, AbortController, navigator:{onLine:false},
    alert(){}, addEventListener(){}, setTimeout, clearTimeout,
    async fetch(url,options) {
      const name = url.split('/').pop(), body = JSON.parse(options.body || 'null');
      requests.push({name, body, auth:options.headers.Authorization});
      const i = failures.findIndex(f => f.name === name), status = i < 0 ? 200 : failures.splice(i,1)[0].status;
      return {status,ok:status === 200,json:async () => ({})};
    }
  });
  ctx.window = ctx;
  for (const script of scripts) script.runInContext(ctx);
  const run = code => vm.runInContext(code,ctx);
  ctx.acRefreshLibrary();
  return {
    ctx, run, Android, requests, records, failures, node:id => document.getElementById(id),
    login(id) { ctx.acSwitch(session(id)); },
    queue(id='first') { return JSON.parse(records.get(key(id)) || '[]'); },
    actions(id) { return this.queue(id).filter(e => e.path === 'usage').map(e => e.body.action); },
    offline() { ctx.navigator.onLine=false; run('clearTimeout(acFlushTimer);acFlushDue=0'); }
  };
}

test('only a durably saved incoming book emits a shelf receipt, and offline flow reports stay account-scoped',async()=>{
  const d=device(),a=d.ctx;
  d.login('first');
  const book={id:'9'.repeat(64),kind:'TXT',title:'私密书名',filename:'私密.txt',author:'笔名',encoding:'UTF-8',canRecode:true,
    pageCount:1,chapters:[],preview:'私密正文',noChapters:true,size:42};
  const pick=()=>{a.rdStartImport();a.rdChooseFile();a.bookPicked(book,42);};
  const flows=()=>d.queue().filter(e=>e.path==='flows').map(e=>e.body);
  pick();assert.equal(flows().length,0);a.rdStartImport();
  pick();d.Android.commitBook=()=> '空间不足';a.rdCommit();assert.equal(flows().length,0);
  pick();d.Android.commitBook=()=>'';d.Android.recodeBook=(_,encoding)=>({...book,encoding});
  a.rdRecode('GB18030');a.rdCommit();a.rdCommit();
  a.acDraftAttempt('network','wr-local-id');
  assert.deepEqual(flows().map(e=>e.kind),['shelf','draft']);
  assert.equal(flows()[0].message,42);assert.equal(flows()[1].code,'network');
  assert.doesNotMatch(JSON.stringify(flows()),/私密|笔名/);
  const events=flows().map(e=>e.event);
  d.login('other');
  d.ctx.navigator.onLine=true;await a.acFlush();
  assert.equal(d.requests.filter(r=>r.name==='flows').length,0);
  d.offline();d.login('first');
  const restored=device(d.records);restored.login('first');
  assert.deepEqual(restored.queue().filter(e=>e.path==='flows').map(e=>e.body.event),events);
  restored.offline();
});

test('reader and shelf count explicit actions and never send search, file or book data',async () => {
  const d = device(), a = d.ctx;
  d.login('first');
  a.go('home'); a.go('home');
  a.go('shelfSearch');
  a.rdTypeShelfSearch('私'); a.rdTypeShelfSearch('私人书名'); a.go('shelfSearch');
  a.rdSet('filter','导入','home'); a.rdSet('filter','导入','home'); a.rdSet('order','name','home');
  a.rdOpen('sample-mountain'); a.go('reader');
  a.rdGoPage(1,'page_turn'); a.rdGoPage(1,'page_turn');
  a.rdLeave('toc');
  assert.match(d.node('screen').innerHTML,/rdGoPage\(2,'toc_jump'\)/);
  a.rdGoPage(2,'toc_jump'); a.rdToggleMark(); a.rdJumpMark(0); a.rdToggleMark(); a.rdJumpMark(0);
  a.rdSet('theme','dark','readSettings'); a.rdSet('size',22,'readSettings'); a.rdSet('leading',1.6,'readSettings');
  a.go('bookSearch'); await a.rdFind(''); await a.rdFind('私人搜索'); await a.rdFind('私人搜索',true);
  a.rdStartImport(); a.rdChooseFile(); a.rdChooseFile(); a.bookPickFailed('');
  assert.ok(!d.queue().some(e => e.path === 'metrics'));
  a.rdChooseFile();
  const book = {id:'a'.repeat(64),title:'私人书名',kind:'TXT',filename:'秘密.txt',author:'笔名',encoding:'UTF-8',canRecode:true,
    pageCount:2,chapters:[],preview:'私人正文',noChapters:true,size:42};
  a.bookPicked(book);
  d.Android.recodeBook = (_,encoding) => ({...book, encoding});
  a.rdRecode('GB18030'); a.rdRecode('GB18030'); a.rdCommit(); a.rdAskRemove(book.id); a.rdRemove(); a.rdRemove();
  a.go('storage'); a.go('storage');
  assert.deepEqual(d.actions(),[
    'app_open','shelf_search','shelf_filter','shelf_sort','read_open','page_turn','toc_jump',
    'bookmark_add','bookmark_jump','bookmark_remove','theme_change','font_change','spacing_change',
    'book_search','import_start','import_start','encoding_change','book_remove','storage_open'
  ]);
  assert.deepEqual(d.queue().filter(e => e.path === 'metrics').map(e => [e.body.kind,e.body.code]),[['import','ok']]);
  const ids = new Set();
  for (const {body} of d.queue().filter(e => e.path === 'usage')) {
    assert.deepEqual(Object.keys(body).sort(),['action','at','event']);
    assert.match(body.event,/^[a-f0-9]{32}$/);
    assert.equal(new Date(body.at).toISOString(),body.at);
    assert.ok(!ids.has(body.event)); ids.add(body.event);
  }
  assert.doesNotMatch(JSON.stringify(d.queue()),/私人|秘密|笔名|token-/);
});

test('reselecting a legacy EPUB restores its private cover without replacing the book or its reading history', () => {
  const d=device(), a=d.ctx, library='b'.repeat(64), id='a'.repeat(64);
  d.Android.useLibrary=()=>library;
  d.login('first');
  const legacy={id, title:'河岸来信', kind:'EPUB', author:'佚名', chapters:[{title:'沿岸',start:0}], pageCount:4, added:31};
  const s=a.rdState();
  s.books.push(legacy);
  s.positions[id]={page:2,offset:110};
  s.marks[id]=[{page:1,offset:35}];
  assert.equal(a.rdSave(),true);
  function pick(book){a.rdStartImport();a.rdChooseFile();a.bookPicked(book);}
  pick({...legacy,hasCover:true});
  const saved=JSON.parse(d.records.get(a.rdKey()));
  assert.deepEqual(saved.books,[{...legacy,hasCover:true}]);
  assert.deepEqual(saved.positions[id],{page:2,offset:110});
  assert.deepEqual(saved.marks[id],[{page:1,offset:35}]);
  assert.ok(d.node('screen').innerHTML.includes('/book-covers/'+library+'/'+id+'.jpg'));

  const next={...legacy,id:'c'.repeat(64),hasCover:true};
  pick(next);
  assert.ok(d.node('screen').innerHTML.includes('/book-covers/'+library+'/'+next.id+'.jpg'));
  a.rdCommit();
  const index=d.records.get(a.rdKey());
  assert.equal(JSON.parse(index).books.find(b=>b.id===next.id).hasCover,true);
  assert.doesNotMatch(index,/data:image|book-covers/);
  d.login('second');
  assert.equal(a.rdState().books.length,0);
});

test('reading taps toggle the tools without changing chapters or consuming a drag, long press or selection', () => {
  const d=device(), a=d.ctx;
  d.login('first');
  a.rdOpen('sample-mountain');
  const events={}, immersive=[];
  let hidden, expanded, selected=false;
  const frame={
    classList:{toggle:(name,on)=>{if(name==='rdToolsHidden')hidden=on;},contains:()=>false},
    querySelector:selector=>selector==='.rdToolsToggle'?{setAttribute:(name,value)=>{expanded=value;}}:null
  };
  const body={scrollTop:21,addEventListener:(name,cb)=>{events[name]=cb;},parentElement:{querySelector:()=>null}};
  a.Android.setReadingImmersive=on=>immersive.push(on);
  a.document.querySelector=selector=>selector==='.rdFocusReader'?frame:null;
  a.getSelection=()=>({isCollapsed:!selected});
  a.rdBindToolsTap(body);
  a.rdSyncTools(frame);
  const event={target:{closest:()=>null},button:0,isPrimary:true,pointerId:1,clientX:120,clientY:75,timeStamp:0,detail:1};
  function finish(ms=70){events.pointerup({...event,timeStamp:ms});events.click(event);}
  events.pointerdown(event);finish();
  assert.equal(expanded,'true'); assert.equal(hidden,false);
  events.pointerdown(event);finish();
  assert.equal(hidden,true); assert.equal(body.scrollTop,21);
  events.pointerdown(event);events.pointermove({...event,clientX:180});finish();
  events.pointerdown(event);finish(700);
  events.pointerdown(event);events.pointercancel();finish();
  selected=true;events.pointerdown(event);selected=false;finish();
  assert.deepEqual(immersive,[true,false,true]);
  assert.equal(a.rdLocation(a.rdCurrentBook()).page,0);
});

test('reader preserves the source text and only supplies a missing title at chapter start', () => {
  const {ctx:a}=device();
  const section={start:4,title:'第一篇 你的财富蓝图'};
  assert.equal(a.rdChapterHeading({},section,4,'第一篇\n你的财富蓝图\n正文'), '');
  assert.equal(a.rdChapterHeading({},section,5,'接下来的文字'), '');
  assert.equal(a.rdChapterHeading({noChapters:true},section,4,'正文'), '');
  assert.equal(a.rdChapterHeading({},section,4,'正文'), '<h1>第一篇 你的财富蓝图</h1>');
});

test('horizontal swipes request one page turn while vertical drags, selection and pinch leave the page alone',() => {
  const d=device(), a=d.ctx;
  d.login('first');
  a.rdOpen('sample-mountain');
  const events={};
  const body={clientWidth:360,scrollTop:0,addEventListener(name,handler){events[name]=handler;}};
  const turns=[];
  a.rdTurn=direction=>turns.push(direction);
  let selected=false;
  a.getSelection=()=>({isCollapsed:!selected});
  a.rdBindSwipe(body);
  const target={closest:()=>null};
  const point=(x,y)=>({identifier:1,clientX:x,clientY:y});
  const start=()=>events.touchstart({target,touches:[point(240,180)]});
  const end=(x,y)=>events.touchend({touches:[],changedTouches:[point(x,y)]});
  start();end(224,182); // tap or small drift
  start();events.touchmove({touches:[point(238,217)]});end(70,220); // started vertically
  start();events.touchstart({target,touches:[point(240,180),point(30,30)]});end(60,180);
  start();events.touchcancel();end(60,180);
  selected=true;start();end(60,180);selected=false;
  assert.deepEqual(turns,[]);
  start();end(60,184);start();end(340,180);
  start();events.touchmove({touches:[point(237,220)]});end(60,240);
  selected=true;start();end(60,184);selected=false;
  assert.deepEqual(turns,[1,-1]);
  assert.equal(body.scrollTop,0);
});

test('manuscript mutations count once on durable success, and an editor session counts only its first change',() => {
  const d = device(), a = d.ctx;
  d.login('first'); a.go('studio');
  d.node('wr-new-title').value = '我的草稿'; d.node('wr-new-author').value = '笔名';
  a.wrCreate({preventDefault() {}});
  const book = a.wrBook(), id = book.id, c1 = book.chapters[0].id;
  a.wrAdd();
  const c2 = a.wrChapter().id;
  d.node('wr-title').value = a.wrChapter().title; d.node('wr-text').childNodes = [];
  a.wrTyping();
  d.node('wr-text').childNodes = [{nodeName:'#text',nodeType:3,data:'这段私密正文不能联网传输'}];
  const save = d.Android.saveData;
  d.Android.saveData = () => false;
  a.wrTyping(); a.wrReorder(c2,-1);
  assert.equal(d.actions().includes('chapter_edit'),false);
  d.Android.saveData = save;
  a.wrTyping(); a.wrTyping(); d.node('wr-title').value = '改标题'; a.wrTyping();
  a.wrPreview('editor'); a.wrPreviewChapter(c1); a.wrBack('preview'); a.wrTyping();
  a.wrEdit(c2); d.node('wr-title').value = '再改'; a.wrTyping();
  a.wrReorder(c2,-1); a.wrReorder(c2,-1);
  a.wrRemove('chapter',c1); a.wrRemove('book',id);
  a.wrRestore(d.run("wrState.trash.find(t => t.kind==='book').id"));
  a.wrRestore(d.run("wrState.trash.find(t => t.kind==='chapter').id"));
  a.rdOpen('wr__'+id);
  a.wrWriteTxt(); a.wrWriteTxt(); a.documentSaved(false,'');
  a.wrWriteTxt(); a.documentSaved(true,'已导出');
  a.wrBackupWrite(); a.documentSaved(false,'');
  a.wrBackupWrite(); a.documentSaved(true,'已保存');
  a.wrPickBackup(); a.backupPicked('invalid');
  a.wrPickBackup(); a.backupPicked(JSON.stringify({format:'weekend-reader/works',version:1,books:[book]}));
  assert.deepEqual(d.actions(),[
    'app_open','work_create','chapter_add','chapter_edit','work_preview','chapter_edit','chapter_reorder',
    'chapter_trash','work_trash','work_restore','chapter_restore','read_open','export_start','export_start','backup_save','backup_restore'
  ]);
  assert.deepEqual(d.queue().filter(e => e.path === 'metrics').map(e => [e.body.kind,e.body.code]),[['export','ok']]);
  assert.doesNotMatch(JSON.stringify(d.queue()),/私人|我的草稿|改标题|私密正文|笔名/);
});

test('offline queues survive restart and login switching, and device accounts generate no usage',async () => {
  const d = device(), a = d.ctx;
  d.login('first'); a.go('recoveryCode'); a.go('home'); a.go('me');
  d.login('second'); a.go('home'); a.go('storage');
  d.login('first'); a.go('home'); a.go('storage');
  a.acSwitch(null); a.go('storage');
  assert.deepEqual(d.actions('first'),['app_open','storage_open']);
  assert.deepEqual(d.actions('second'),['app_open','storage_open']);
  assert.equal(d.requests.length,0);
  const firstEvent = d.queue()[0].body.event;
  const restarted = device(d.records);
  restarted.login('first'); restarted.ctx.go('home');
  assert.deepEqual(restarted.actions(),['app_open','storage_open','app_open']);
  restarted.ctx.document.hidden = true; restarted.ctx.navigator.onLine = true;
  await restarted.ctx.acFlush(); assert.equal(restarted.requests.length,0);
  restarted.ctx.document.hidden = false;
  await restarted.ctx.acFlush();
  restarted.offline();
  assert.equal(restarted.requests[0].body.event,firstEvent);
  assert.equal(restarted.requests[0].auth,'Bearer token-first');
  assert.equal(d.queue('second').length,2);
  const local = device(new Map(),'');
  local.ctx.acSwitch({base:'',name:'first'}); local.ctx.go('home'); local.ctx.rdOpen('sample-mountain');
  assert.equal([...local.records.keys()].some(k => k.includes('outbox')), false);
});

test('existing feedback and metrics retain priority, invalid usage is discarded and rate-limited retries reuse event IDs',async () => {
  const d = device(), a = d.ctx;
  d.login('first');
  a.acUsage('page_turn'); a.acUsage('font_change');
  const [old,retry] = d.queue();
  old.body.at = new Date(Date.now() - 32 * 86400000).toISOString();
  const feedback = {path:'feedback',body:{event:'b'.repeat(32),category:'使用问题',content:'已有反馈'}};
  const metric = {path:'metrics',body:{event:'c'.repeat(32),kind:'export',code:'ok'}};
  d.records.set(key('first'),JSON.stringify([old,retry,metric,feedback]));
  d.failures.push({name:'usage',status:429});
  a.navigator.onLine = true;
  await a.acFlush(); await a.acFlush();
  assert.deepEqual(d.requests.map(r => r.name),['feedback','metrics','usage']);
  assert.deepEqual(d.queue(),[retry]);
  // Advance the retry deadline while keeping the frozen offline event unchanged.
  d.run("acRetry.get(acLocalKey('auth.outbox')+'/usage').after=Date.now()-1");
  d.failures.push({name:'usage',status:400});
  await a.acFlush();
  assert.deepEqual(d.requests[2],d.requests[3]); assert.deepEqual(d.queue(),[]);
  d.offline();
});

test('long offline use caps only usage entries and removes stale actions even before reconnecting',() => {
  const d = device(), a = d.ctx;
  d.login('first');
  const feedback = {path:'feedback',body:{event:'f'.repeat(32),content:'已有反馈',category:'功能建议'}};
  const metric = {path:'metrics',body:{event:'e'.repeat(32),kind:'export',code:'io'}};
  const at = new Date().toISOString();
  const usage = Array.from({length:2000},(_,i) => ({path:'usage',body:{event:i.toString(16).padStart(32,'0'),at,action:'page_turn'}}));
  d.records.set(key('first'),JSON.stringify([feedback,...usage,metric]));
  a.acUsage('bookmark_add');
  let queue = d.queue();
  assert.equal(queue.length,2002); assert.deepEqual(queue[0],feedback);
  assert.deepEqual(queue[1],usage[1]); assert.deepEqual(queue.at(-2),metric);
  queue[1].body.at = '2000-01-01T00:00:00.000Z';
  d.records.set(key('first'),JSON.stringify(queue));
  a.acUsage('bookmark_remove');
  queue = d.queue(); assert.equal(queue.length,2002); assert.deepEqual(queue[1],usage[2]);
  assert.equal(d.requests.length,0);
});

test('registered Android flow replays a lost HTTP acknowledgment once in the account dashboard',async t => {
  const {createService} = await import('../server/server.mjs');
  const password = webcrypto.randomUUID(), server = createService({file:':memory:',adminPassword:password});
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const root = 'http://127.0.0.1:' + server.address().port;
  const d = device(new Map(),root), a = d.ctx, button = {disabled:false};
  t.after(async () => {
    d.offline();
    await new Promise(resolve => server.close(resolve));
  });
  let dropResponse = true;
  a.fetch = async (url,options) => {
    const res = await fetch(url,{...options,headers:{...options.headers,Origin:'https://appassets.androidplatform.net'}});
    if (url.endsWith('/api/usage') && dropResponse) {
      assert.equal(res.status,200); await res.text(); dropResponse = false;
      throw Error('connection interrupted after server commit');
    }
    return res;
  };
  const credentials = {user:{value:'test_account'},password:{value:webcrypto.randomUUID()}};
  await a.acSignUp({elements:{...credentials,confirmation:credentials.password},isConnected:true,querySelector:() => button});
  const id = d.run('acSession.id');
  a.go('home'); a.rdOpen('sample-mountain');
  assert.deepEqual(d.actions(id),['app_open','read_open']);
  a.navigator.onLine = true;
  await a.acFlush();
  assert.equal(d.queue(id).length,2);
  for (let index = 0; index < 2; index++) {
    d.run("acRetry.get(acLocalKey('auth.outbox')+'/usage').after=0");
    await a.acFlush();
  }
  assert.equal(d.queue(id).length,0);
  const {adminCookie} = await import('../server/test-support/admin.mjs');
  const response = await fetch(root+'/admin/operations/users/'+id+'?days=7',{
    headers:{Cookie:await adminCookie(root,password)}
  });
  assert.equal(response.status,200);
  const detail = await response.json();
  assert.deepEqual(detail.features.filter(f => f.actions).map(f => [f.action,f.actions]).sort(),[
    ['app_open',1],['auth_register',1],['read_open',1]
  ]);
});

test('the USB loopback service can receive events when Android reports no internet transport',async () => {
  const loopback = 'http://127.0.0.1:8787', d = device(new Map(),loopback);
  d.ctx.acSwitch({...session('first'),base:loopback});
  d.ctx.go('home');
  await d.ctx.acFlush();
  assert.deepEqual(d.requests.map(r => r.body.action),['app_open']);
  d.offline();
});

test('custom manuscript covers persist across picker recreation, studio, account switches and backups', () => {
  const d = device(), a = d.ctx;
  const jpeg = fs.readFileSync(path.join(__dirname, '../app/src/main/assets/cover.jpg')).toString('base64');
  const image = 'data:image/jpeg;base64,' + jpeg;
  const preview = {innerHTML:'', querySelector:() => ({})};
  a.document.querySelector = () => preview;
  d.Android.pickCover = () => {};
  d.login('first');
  a.wrNew();
  d.node('wr-new-title').value = '林间';
  d.node('wr-new-author').value = '白露';
  a.wrNewCoverLive();
  a.wrPickCover();
  const picker = JSON.parse(JSON.stringify(a.capturePicker()));
  a.wrSwitchUser();
  assert.equal(a.resumePicker(picker), true);
  assert.match(d.node('screen').innerHTML, /林间/);
  a.coverPicked(image, '');
  assert.ok(preview.innerHTML.includes(image));
  assert.equal(a.wrShelfBooks().length, 0);
  a.wrCreate({preventDefault() {}});
  assert.equal(a.wrBook().coverImage, image);
  const originalId = a.wrBook().id;
  a.wrSwitchUser();
  assert.ok(!a.rdEntries().some(b => b.id === 'wr__' + originalId));
  assert.ok(a.wrCover(a.wrBook()).includes(image));
  a.wrOpenBook(originalId);
  a.wrEditCover();
  a.wrPickCover(); a.coverPicked('', ''); // system picker canceled
  a.wrCreate({preventDefault() {}});
  assert.equal(a.wrBook().coverImage, image);
  a.wrEditCover(); a.wrSetColor('sand'); a.wrBack('editCover'); // discard form changes
  assert.equal(a.wrBook().coverImage, image);
  let backup;
  d.Android.createDocument = (name, mime, data) => { backup = data; };
  a.wrBackupWrite(); a.documentSaved(true, 'backup.json');
  a.wrPickBackup(); a.backupPicked(backup);
  assert.equal(a.wrBook().coverImage, image);
  assert.ok(a.wrShelfBooks().find(b => b.id !== originalId && b.coverImage === image));
  assert.throws(() => a.wrCloneBackupBook({...a.wrBook(), coverImage:'https://example.invalid/remote.png'}));
  a.wrOpenBook(originalId); a.wrEditCover(); a.wrSetColor('clay');
  a.wrCreate({preventDefault() {}});
  assert.equal(a.wrBook().color, 'clay');
  assert.equal(a.wrBook().coverImage, undefined);
  a.wrEditCover(); a.wrPickCover();
  d.login('second');
  a.coverPicked(image, '');
  assert.equal(a.wrShelfBooks().length, 0);
  assert.equal(a.resumePicker(picker), false);
  assert.ok(!JSON.stringify(d.queue('first')).includes(jpeg.slice(0, 48)));
});

test('a device account can export EPUB via the system picker and resume after recreation',()=>{
  const d=device(new Map(),''),a=d.ctx;
  a.acSwitch({name:'local_writer',base:''});
  a.go('studio');
  d.node('wr-new-title').value='春/日';d.node('wr-new-author').value='江';
  a.wrCreate({preventDefault(){}});
  a.wrOpenExport('chapters');
  let picked;
  d.Android.createDocument=(name,mime,value,owner)=>{picked={name,mime,book:JSON.parse(value),owner};};
  a.wrWriteEpub();
  assert.equal(picked.mime,'application/epub+zip');
  assert.equal(picked.name,'春_日.epub');
  assert.equal(picked.book.id,a.wrBook().id);
  assert.equal(picked.book.chapters[0].id,a.wrBook().chapters[0].id);
  const context=a.capturePicker();
  assert.equal(context.write.owner,picked.owner);
  a.wrSwitchUser();
  assert.equal(a.resumePicker(context),true);
  assert.equal(d.run('current'),'exportBook');
  a.documentSaved(true,picked.name);
  assert.equal(d.run('current'),'exportDone');
  assert.match(a.wrExportDone(),/春_日.epub/);
  const content=a.wrExportText(picked.book);
  assert.doesNotMatch(content,/第一章　第一章/);
});

test('selecting the original file replaces a restored text fallback and preserves the canonical book position',()=>{
  const d=device(),a=d.ctx,original='a'.repeat(64),fallback='b'.repeat(64);
  d.login('reader');
  const s=a.rdState();
  s.books=[{id:fallback,cloudKey:original,title:'旧书',kind:'TXT',author:'江',hasOriginal:false}];
  s.positions[fallback]={page:1,anchor:4};s.marks[fallback]=[{page:1,anchor:4}];s.lastRead=fallback;
  a.rdSave();
  a.rdStartImport();a.rdChooseFile();a.bookPicked({id:original,kind:'EPUB',title:'旧书',author:'江',
    hasCover:true,chapters:[{title:'序',start:0}],pageCount:3});
  a.rdCommit();
  const saved=JSON.parse(d.records.get(a.rdKey()));
  assert.deepEqual(saved.books.map(b=>b.id),[original]);assert.equal(saved.books[0].hasOriginal,true);
  assert.deepEqual(saved.positions,{[original]:{page:1,anchor:4}});
  assert.deepEqual(saved.marks,{[original]:[{page:1,anchor:4}]});assert.equal(saved.lastRead,original);
});

function shelfDevice(records) {
  const d=device(records),a=d.ctx;
  a.setTimeout=()=>1;a.clearTimeout=()=>{};
  // Background refresh now updates individual regions without navigating home.
  a.document.querySelector=selector=>selector==='.rdHome'?{querySelector:d.node}:null;
  for(const name of ['archive','cloud-shelf']){
    new vm.Script(fs.readFileSync(path.join(__dirname,'../app/src/main/assets',name+'.js'),'utf8')).runInContext(a);
  }
  d.login('first');a.navigator.onLine=true;a.go('home');
  return d;
}

test('assigned files appear once automatically, cache on first open, and offline removal survives login and retries',async()=>{
  const records=new Map();
  const id='d'.repeat(64);
  const resource={id:'delivery',digest:id,cloudKey:id,title:'由运营分发',author:'远山',source:'push',
    pushedAt:1777777777777,size:40,format:'epub',original:1,revision:2,filename:'文集.epub'};
  const replies=rows=>({items:rows,page:1,pageSize:40,total:rows.length});
  const d=shelfDevice(records),a=d.ctx;
  a.acApi=async()=>replies([resource]);
  await a.arSyncPushes();
  assert.equal(a.rdEntries().length,1);assert.equal(a.acShelfCount(),1);
  assert.match(d.node('.rdGrid').innerHTML,/由运营分发/);assert.equal(a.rdState().books.length,0);
  let downloads=0;
  a.arNative=async(action,params)=>{
    assert.equal(action,'download');assert.equal(params.id,'delivery');downloads++;
    return {id,kind:'EPUB',title:'文集',pageCount:1,chapters:[],size:40,hasCover:true,noChapters:true};
  };
  await a.arOpenPush(resource);
  assert.equal(downloads,1);assert.equal(a.rdState().books[0].source,'push');
  assert.equal(a.rdEntries().length,1);assert.equal(a.arPending().length,0);
  // A second device which already cached this file removes only its assigned copy.
  const c=shelfDevice(new Map(records)).ctx;
  c.acApi=async()=>replies([]);await c.arSyncPushes();
  assert.equal(c.rdState().books.length,0);assert.equal(c.rdEntries().length,0);
  a.go('home');a.navigator.onLine=false;
  a.rdAskRemove(id);assert.match(d.node('screen').innerHTML,/其他设备/);
  a.rdRemove();assert.equal(a.rdEntries().length,0);
  const b=shelfDevice(records).ctx;
  assert.equal(b.rdEntries().length,0);assert.equal(b.rdState().dismissPushes[0],'delivery');
  b.acApi=async()=>{throw Error('临时断网');};await b.arSyncPushes();
  assert.equal(b.rdState().dismissPushes.length,1);
  let dismissed=false;
  b.acApi=async(path,body,who)=>{
    assert.equal(who.id,'first');
    if(path.endsWith('/dismiss')){assert.deepEqual(Object.keys(body),[]);dismissed=true;return {};}
    assert.equal(dismissed,true);return replies([]);
  };
  await b.arSyncPushes();assert.equal(b.rdState().dismissPushes.length,0);assert.equal(b.rdEntries().length,0);
  assert.equal(a.wrShelfBooks().length,0);
});

test('a delayed delivery list cannot enter another account, and duplicate personal imports remain independent',async()=>{
  const d=shelfDevice(),a=d.ctx;
  const id='b'.repeat(64);
  const row={id:'delivery',digest:id,cloudKey:id,source:'push',format:'txt',size:8,pushedAt:1,title:'共享文本'};
  const data=r=>({items:r,page:1,pageSize:40,total:r.length});
  let finish;
  a.acApi=()=>new Promise(r=>finish=r);
  const pending=a.arSyncPushes();d.login('other');finish(data([row]));await pending;
  assert.equal(a.rdEntries().length,0);
  a.rdState().books.push({id,kind:'TXT',title:'原有导入',chapters:[],noChapters:true,size:8,pageCount:1});
  a.acApi=async()=>data([row]);await a.arSyncPushes();
  assert.equal(a.rdEntries().length,1);
  a.acApi=async()=>data([]);await a.arSyncPushes();
  assert.equal(a.rdEntries().length,1);assert.equal(a.rdState().books[0].title,'原有导入');
});

test('dismissals for missing IDs do not block live deliveries and survive a missing feed or an inconsistent response',async()=>{
  const a=shelfDevice().ctx;
  const missing=Object.assign(Error('未找到'),{status:404});
  const row={id:'fresh',digest:'f'.repeat(64),cloudKey:'f'.repeat(64),source:'push',format:'epub',size:83,title:'新推送'};
  const old={...row,id:'still-visible',digest:'d'.repeat(64),cloudKey:'d'.repeat(64)};
  a.rdState().dismissPushes=['unknown','still-visible','confirmed'];
  a.acApi=async()=>{throw missing;};
  await a.arSyncPushes();
  assert.deepEqual([...a.rdState().dismissPushes],['unknown','still-visible','confirmed']);
  const attempts=[];
  a.acApi=async path=>{
    if(path.endsWith('/dismiss')){
      const id=path.split('/')[2];attempts.push(id);
      if(id!=='confirmed')throw missing;
      return {};
    }
    return {total:2,items:[old,row],page:1,pageSize:40};
  };
  await a.arSyncPushes();
  assert.deepEqual(attempts,['unknown','still-visible','confirmed']);
  assert.deepEqual([...a.rdState().dismissPushes],['still-visible']);
  assert.deepEqual([...a.rdEntries()].map(b=>b.title),['新推送']);
});
