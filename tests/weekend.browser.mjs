// Exercise the app's shipped JS and DOM. The native storage bridge, wall clock
// and API are fixtures. Keep queued measurements local for payload inspection.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

async function verify(){
  const check=(ok,why)=>{if(!ok)throw Error(current+' — '+why);};
  const find=q=>document.querySelector(q), all=q=>[...document.querySelectorAll(q)];
  const click=q=>{
    const el=typeof q==='string'?find(q):q;
    check(el && !el.disabled,'missing or disabled control '+q);
    el.click();
  };
  const named=(q,name)=>click(all(q).find(el=>el.textContent.trim()===name));
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const queue=()=>acRead(acLocalKey('auth.outbox'),[]);
  const events=kind=>queue().filter(e=>e.path==='engagement' && e.body.kind===kind);
  const account=id=>({base:acBase,id,name:'fixture-'+id,expires:Date.now()+86400000});
  const first=account('reader'),second=account('guest');
  let feed=()=>({items:[]});
  window.acApi=async(path,body,session)=>{
    if(path==='editions')return feed(session,body);
    if(path==='social/friends')return {friends:[],incoming:[],outgoing:[]};
    if(path==='reading-state')return {items:[],ack:[],cursor:0,more:false};
    return {items:[],page:1,pageSize:20,total:0};
  };
  window.acScheduleFlush=window.arSchedule=()=>{};
  Object.defineProperty(navigator,'onLine',{configurable:true,value:true});
  acSwitch(first);go('home');
  check(find('.wkWelcome') && all('.wkShorts [data-book]').length===3,'empty shelf short stories');

  const a='a'.repeat(64),b='b'.repeat(64),c='c'.repeat(64),key='d'.repeat(64);
  const book=(id,title,added,props={})=>({
    id,title,author:'私藏作者',kind:'TXT',pageCount:2,added,hasOriginal:true,
    chapters:[{title:'私藏章节',start:0},{title:'私藏尾声',start:1}],...props
  });
  const imported=book(a,'A 私藏甲',1,{cloudKey:key});
  check(rdInstallEdition(imported,false) &&
    rdInstallEdition(book(b,'B 私藏乙',2,{source:'friend'}),false) &&
    rdInstallEdition(book(c,'C 私藏丙',3),true),'install fixture books');
  rdRemember(a,{page:1,anchor:0,progress:50});
  go('home');
  const tiles=(...ids)=>check(all('.rdTile').map(t=>t.dataset.id).join()===ids.join(),'tile order '+ids.map(id=>id[0]));
  const filter=(name,...ids)=>{
    named('.rdChips button',name);
    check(find('.rdChips [aria-pressed=true]').textContent===name,'selected filter '+name);
    tiles(...ids);
  };
  tiles(c,b,a);
  check(find('.rdContinue').dataset.id===a && find('.rdFeatureFoot').textContent.includes('50%'),'resume position');
  click('.wkView');
  check(find('.rdGrid.wkRows') && find('.wkView').ariaLabel.includes('封面'),'row view');
  click('.rdSort');named('dialog [role=option]','书名排序');click('[data-picker-confirm]');
  tiles(a,b,c);
  filter('在读',a);filter('未读',b,c);filter('收到',b);filter('导入',a,c);filter('读完');
  check(find('.rdEmpty'),'empty filter');
  filter('全部',a,b,c);
  click('[aria-label="搜索书架"]');
  const search=find('.rdSearch input');
  search.value='私藏乙';search.dispatchEvent(new Event('input'));
  tiles(b);click('.back');

  const listName='私藏书单 <b>夜读</b>';
  const lists=()=>named('.wkQuick button','书单');
  const save=()=>click('form .primary');
  lists();click('.wkText');
  find('[name=title]').value='  '+listName+'  ';
  click('[name=book][value="'+key+'"]');click('[name=book][value="'+b+'"]');
  save();
  check(all('.rdTile').length===2 && find('.rdTile[data-id="'+b+'"]') && find('.rdTile[data-id="'+a+'"]'),'list membership');
  check(find('.wkBody h1').textContent===listName && !find('.wkBody h1 b'),'escaped list title');
  const listId=wkList().id;
  click('.wkText');
  check(all('[name=book]:checked').length===2,'list edit did not preload members');
  click('[name=book][value="'+b+'"]');
  const store=Android.saveData;
  Android.saveData=(k,v)=>k!==rdKey() && store(k,v);
  save();
  check(current==='editList' && !find('#ac-message').hidden && wkList().keys.length===2 && events('list_save').length===1,
    'failed write must leave membership, measurements and form intact');
  Android.saveData=store;
  save();tiles(a);
  click('.back');click('.wkText');
  find('[name=title]').value=listName;save();
  check(current==='editList' && find('#ac-message').textContent.includes('同名') && wkAllLists().length===1,'duplicate list');
  click('.back');click('.back');
  click('.wkMore[data-id="'+a+'"]');
  check(find('[name="list-'+listId+'"]').checked,'organize did not preload list');
  click('[name=done]');find('[name=newList]').value='私藏第二单';save();
  filter('读完',a);
  check(find('.wkStage').textContent==='已读完' && rdState().positions[a].page===1,'finishing erased reading position');
  click('.wkMore');save();
  check(events('book_finish').length===1,'unchanged save recounted a finish');
  lists();
  check(all('.wkListRow').length===2 && all('.wkListRow').every(el=>el.textContent.includes('已读完 1 本')),
    'multi-list completion counts');
  click('.wkListRow');click('.wkText');click('.wkDanger summary');click('.wkDanger button');
  check(wkAllLists().length===1 && wkAllLists()[0].id===listId && rdBook(a),'deleting a list removed its book');
  click('.back');click('.wkMore');click('[name=done]');save();
  tiles();filter('在读',a);
  click('.wkMore');click('[name=done]');save();tiles();

  // Restoring an original EPUB can replace a TXT under a different local ID.
  const restored='e'.repeat(64);
  check(rdInstallEdition({...imported,id:restored,kind:'EPUB'},false),'replace edition');
  go('home');filter('读完',restored);
  lists();click('.wkListRow');tiles(restored);
  click('.rdTile');
  check(find('.rdReadBody').dataset.book===restored && find('.rdReadBody').dataset.first==='1' && find('.rdTextBody').textContent.includes('私藏正文'),'list reader');
  check(handleBack() && current==='listBooks','reader back to list');
  click('.back');click('.back');
  click('.rdShelfManage');
  click('.wkManaged button[aria-label][data-id="'+restored+'"]');click('.rdImport .primary');
  check(!rdBook(restored),'remove local copy');
  lists();click('.wkListRow');tiles();
  click('.wkText');save();
  check(wkList().keys.includes(key),'editing while a book is absent lost its canonical key');
  check(rdInstallEdition({...imported,id:restored,kind:'EPUB'},false),'reinstall original');
  click('.back');click('.wkListRow');tiles(restored);
  check(find('.wkStage').textContent==='已读完','completion lost on reinstall');
  click('.back');click('.back');

  // The fixture fixes today on Wednesday. Two sessions cross local midnight, first
  // over New Year and then from Sunday to Monday. Dates must use local time.
  const log=(seconds,day,hour=12,second=0)=>wkLogTime(seconds,new Date(2026,0,day,hour,0,second).getTime());
  log(55,1,0,30);log(5,2);log(5,3);log(1230,5,0,30);log(5,6);
  const days=()=>wkDays().days;
  check(days()['2025-12-31'].seconds===25 && days()['2026-01-01'].seconds===30,'year boundary');
  check(days()['2026-01-04'].seconds===1200 && days()['2026-01-05'].seconds===30,'week boundary');
  check(wkStreak(days())===7,'yesterday streak before reading today');
  log(640,7);
  click('.wkToday');
  check(find('.wkSummary').textContent.includes('连续阅读 8 天') && events('goal_reached').length===1,'cross-week streak');
  const totals=()=>all('.wkTotals b').map(el=>el.textContent).join();
  check(totals()==='31,7,1' && find('[aria-label=下月]').disabled,'January totals');
  check(all('.wkCal i').length===3 && all('.wkCal button:disabled').length===24,'Monday-first calendar and future days');
  click('[aria-label=上月]');
  check(totals()==='0,1,0' && all('.wkCal i').length===0,'December totals');
  named('.wkCal button','31');
  check(find('.wkMonth p').textContent.includes('25 秒'),'previous year day detail');
  click('[aria-label=下月]');
  check(find('.wkCal [aria-pressed=true]').textContent==='7','return to today');
  click('.wkSummary');
  for(const value of ['0','241','10.5']){
    find('[name=minutes]').value=value;save();
    check(current==='goals' && wkDays().goal===20 && !events('goal_set').length,'invalid goal '+value);
  }
  named('.wkGoals .secondary','10 分');save();
  check(totals()==='31,7,2' && find('.wkSummary').textContent.includes('今天已达标'),'lower goal applies immediately');
  check(days()['2026-01-04'].goal===20 && days()['2026-01-07'].goal===10,'preserve earlier goals');
  click('.wkSummary');save();log(1,7);
  check(events('goal_set').length===1 && events('goal_reached').length===2,'duplicate goal measurements');
  click('.back');
  check(find('.wkToday b').textContent.includes('10 / 10'),'daily progress on shelf');

  const expires=delta=>new Date(Date.now()+delta).toISOString();
  const pick={id:101,kind:'book',title:'私藏选读 <em>渡口</em>',body:'私藏来信 <img src=x>',bookId:'sample-ferry',ends:expires(86400000)};
  const picks=[
    pick,{...pick,id:102,bookId:'sample-clock'},{...pick,id:103,bookId:''},
    {...pick,id:104,kind:'challenge'},{...pick,id:105,kind:'writing'},
    {...pick,id:106,ends:expires(-1)},{...pick,id:107,kind:'unknown'}
  ];
  const discover=async()=>{go('discover');await wait(0);};
  let failed=true;
  feed=(session,body)=>{
    if(session!==first || body!==undefined)throw Error('unexpected editions request');
    if(failed)throw Error('offline');
    return {items:picks};
  };
  named('.tabbar button','选读');await wait(0);
  check(find('#wkEditions .wkLink') && all('.wkShorts button').length===3,'retry and offline stories');
  failed=false;click('#wkEditions .wkLink');await wait(0);
  const cards=()=>all('#wkEditions .wkPick');
  const open=i=>{click(cards()[i]);click('.wkArticle .primary');};
  check(cards().length===5 && !find('#wkEditions em'),'expired or invalid picks should be hidden and title escaped');
  for(const [index,id,fragment] of [[0,'sample-ferry','售票窗'],[1,'sample-clock','修钟']]){
    click(cards()[index]);
    check(find('.wkArticle h1').textContent===pick.title && find('.wkArticle p').textContent===pick.body &&
      !find('.wkArticle img') && find('.wkArticle button').textContent.includes(wkShortBook(id).title),'edition rendering');
    click('.wkArticle .primary');
    check(current==='reader' && find('.rdReadBody').dataset.book===id && find('.rdTextBody').textContent.includes(fragment),
      'linked story '+id);
    if(index===0)await wait(1100);
    check(handleBack() && current==='edition','reader back to edition');
    click('.back');await wait(0);
  }
  check(events('read_seconds').length && days()['2026-01-07'].seconds>=642,'foreground reader time');
  open(2);
  check(current==='shelfSearch' && find('.rdSearch input').value==='','unlinked recommendation resets old query');
  await discover();open(3);
  check(current==='goals' && find('[name=minutes]').value==='10','challenge routes to goals');
  await discover();open(4);
  check(current==='newBook' && find('#wr-new-title').value===pick.title && find('.wrPrompt p').textContent===pick.body &&
    !find('.wrPrompt img'),'writing prompt prefill');
  await discover();
  check(events('edition_open').map(e=>e.body.edition).join()==='101,102,103,104,105' &&
    events('edition_action').map(e=>e.body.edition).join()==='101,102,103,104,105','edition attribution');
  Object.defineProperty(navigator,'onLine',{value:false});
  await discover();
  check(!cards().length && find('#wkEditions').textContent.includes('离线'),'offline feed');
  click('.wkExplore > .wkPick.book');click('.wkArticle .primary');
  check(find('.rdReadBody').dataset.book===rdSampleBook.id && events('edition_action').length===5,'offline reading attribution');
  Object.defineProperty(navigator,'onLine',{value:true});
  rdToggleTools();click('[onclick="rdNotebook()"]');click('.rdNoteBookIntro button');
  find('#rdAnnotation').value='私藏批注';click('#rdNoteForm [type=submit]');
  check(rdNoteCount()===1 && events('note_create').length===1,'note creation event');

  // Usage and engagement are a separate payload from account sync. Verify
  // both the allowed shape and absence of any book, note or prompt content.
  const metrics=queue().filter(e=>['usage','engagement'].includes(e.path));
  check(metrics.some(e=>e.body.action==='shelf_search') && metrics.some(e=>e.body.action==='shelf_sort') &&
    events('shelf_filter').length && events('reading_log').length,'expected usage samples');
  for(const {path,body} of metrics){
    const keys=path==='usage'?['event','action','at']:['event','kind','at','amount','source','version','edition'];
    check(Object.keys(body).every(k=>keys.includes(k)) && /^[a-f0-9]{32}$/.test(body.event) &&
      Number.isFinite(Date.parse(body.at)),'unexpected metric fields');
    if(path==='engagement'){
      check(body.source==='' && Number.isInteger(body.version) && Number.isInteger(body.amount) &&
        (body.edition===undefined || Number.isInteger(body.edition)),'unexpected measurement values');
    }
  }
  check(!/私藏|末班渡船|山窗来信|山脚的邮局|售票窗|修钟|sample-|fixture-|[a-f0-9]{64}/.test(JSON.stringify(metrics)),'analytics contained reader data');

  // Simulate an outstanding request that returns after another account has
  // already loaded a different issue. Neither the DOM nor the cached feed
  // can be overwritten by the former account.
  let respond;
  feed=()=>new Promise(resolve=>{respond=resolve;});
  go('discover');
  const count=queue().length;
  acSwitch(second);go('home');
  check(!rdEntries().length && !wkAllLists().length && !rdState().finished && !rdState().rows &&
    rdState().order==='recent' && rdState().filter==='全部' && !rdQuery && !wkEdition && !wkSelectedList && !wkSelectedBook,
    'shelf or edition retained after account switch');
  check(wkDays().goal===20 && !Object.keys(days()).length && !events('edition_open').length && !rdNoteCount(),'calendar or queue retained');
  feed=()=>({items:[{...pick,id:201,title:'第二账号选读',bookId:'sample-clock'}]});
  await discover();respond({items:picks});await wait(0);
  check(cards().length===1 && cards()[0].textContent.includes('第二账号选读') && wkFeed[0].id===201,'late response crossed accounts');
  open(0);
  check(events('edition_open').length===1 && events('edition_open')[0].body.edition===201,'second account attribution');
  acSwitch(first);go('home');
  check(queue().length===count && wkDays().goal===10 && wkStreak(days())===8 && rdNoteCount()===1,'calendar or measurements lost on return');
  check(find('.rdGrid.wkRows') && rdState().order==='name' && rdState().filter==='读完','restored shelf preferences');
  tiles(restored);lists();click('.wkListRow');tiles(restored);
  check(wkList().title===listName && find('.wkStage').textContent==='已读完','restored list and completion');

  // A failed day-record write cannot report a new goal or discard saved days.
  go('home');click('.wkToday');click('.wkSummary');
  const dayKey=acLocalKey('reading-days-v1'),saved=Android.loadData(dayKey);
  Android.saveData=(k,v)=>k!==dayKey && store(k,v);
  named('.wkGoals .secondary','30 分');save();
  check(current==='goals' && !find('#ac-message').hidden && wkDays().goal===10 &&
    events('goal_set').length===1 && Android.loadData(dayKey)===saved,'failed daily target write');
  Android.saveData=store;
  acSwitch(second);go('home');click('.wkToday');click('.wkSummary');
  find('[name=minutes]').value='240';save();
  check(current==='readingLog' && wkDays().goal===240,'upper goal boundary');
  acSwitch(first);go('home');
  check(wkDays().goal===10 && wkStreak(days())===8 && find('.wkToday b').textContent.includes('10 / 10'),
    'persisted days after storage recovery');
}

const chrome=process.env.CHROME_BIN||(process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'google-chrome');
const dir=mkdtempSync(join(tmpdir(),'weekend-shelf-'));
try{
  const assets=new URL('../app/src/main/assets/',import.meta.url);
  const bootstrap=`<base href="${assets.href}"><meta http-equiv="Content-Security-Policy" content="connect-src 'none'">
    <script>
      const RealDate=Date, noon=new RealDate(2026,0,7,12).getTime();
      window.Date=class extends RealDate{
        constructor(...args){super(...(args.length?args:[noon]));}
        static now(){return noon;}
      };
      const records=new Map(),failures=[];
      window.addEventListener('error',e=>failures.push(e.message));
      window.addEventListener('unhandledrejection',e=>failures.push(String(e.reason)));
      window.Android={
        ready(){},apiBase:()=> 'https://fixture.invalid',versionCode:()=>17,versionName:()=> '1.1.0',
        setBarsDark(){},setReadingImmersive(){},useLibrary(){},deleteBook(){},readPage:(_,index)=>['私藏开篇。','私藏正文。'][index],
        saveData(k,v){records.set(k,v);return true;},loadData:k=>records.get(k)||''
      };
    </script>`;
  const run=`<script>window.addEventListener('load',async()=>{
    try{await (${verify.toString()})();document.title=failures.length?'ERROR '+failures.join(' '):'PASS';}
    catch(e){document.title='FAILED '+e.stack+' '+failures.join(' ');}
  });</script>`;
  const page=join(dir,'weekend.html');
  writeFileSync(page,readFileSync(new URL('index.html',assets),'utf8').replace('<head>','<head>'+bootstrap).replace('</body>',run+'</body>'));
  const result=spawnSync(chrome,['--headless','--disable-gpu','--no-first-run','--disable-background-networking',
    '--allow-file-access-from-files','--force-prefers-reduced-motion','--user-data-dir='+join(dir,'profile'),
    '--virtual-time-budget=5000','--dump-dom',pathToFileURL(page).href],{encoding:'utf8',timeout:45000,maxBuffer:4*1024*1024});
  if(result.error)throw result.error;
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stdout.match(/<title>([\s\S]*?)<\/title>/)?.[1],'PASS');
  console.log('Weekend shelf verified: filters, lists, completion, reading goals, calendar, recommendations, analytics and account isolation.');
}finally{rmSync(dir,{recursive:true,force:true});}
