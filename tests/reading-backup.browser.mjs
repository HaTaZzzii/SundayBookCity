// Exercise the real WebView scripts and DOM with only Android persistence and file selection mocked.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

async function verify(){
  const check=(ok,message)=>{if(!ok)throw Error(message);};
  const el=q=>document.querySelector(q);
  const click=q=>{
    const button=el(q);
    check(button&&!button.disabled,'missing button '+q+' on '+current);
    button.click();
  };
  const main='.ac-detail .primary',secondary='.ac-detail .secondary';
  const message=()=>el('.ac-detail [role=status]')?.textContent;
  const summary=()=>{
    const {savedAt,...rest}=wkReadingSnapshot();
    return JSON.stringify(rest);
  };
  const launch=account=>{acSwitch(account);go('readingBackup');};
  const show=raw=>{
    click(secondary);wkReadingBackupResult('open',raw,'');
    check(current==='confirmReadingBackup'&&!el('#wkUseGoal').checked,'preview '+message());
  };
  const complete=()=>{
    click(main);
    check(current==='readingBackup'&&message().includes('已合并'),'merge failed '+message());
  };
  const invalid=(raw,why)=>{
    const before=summary();
    click(secondary);wkReadingBackupResult('open',raw,'');
    check(current==='readingBackup'&&message()&&!wkIncoming&&!wkBackupJob,'accepted '+why);
    check(summary()===before,'changed records on rejection '+why);
  };
  const first={name:'reader',base:'',token:'private-session'},other={name:'other',base:''};
  const book=rdSampleBook.id,original='a'.repeat(64),extra='b'.repeat(64),today=wkDate();
  const body='<b>第一条笔记</b> 📚',title='<img id="untrusted">';
  let exported,picks=0;
  Android.saveReadingBackup=(name,raw,owner)=>{exported={name,raw,owner};};
  Android.pickReadingBackup=owner=>{check(owner===acLocalKey('reader-notes-v1'),'picker owner');picks++;};

  // Export a real reader-generated location including the surrounding quote.
  acSwitch(first);go('home');
  el('#screen').style.width='320px';el('#screen').style.height='540px';
  rdOpen(book);rdToggleTools();click('[onclick="rdNotebook()"]');
  click('.rdNoteBookIntro button');click('details button:nth-of-type(3)');
  el('#rdAnnotation').value=body;click('#rdNoteForm [type=submit]');
  check(rdNoteCount()===1,'create source note');
  check(wkShelfWrite({lists:[{id:'local-id',title,keys:[original]}],finished:{[original]:123,[book]:456},
    marks:{[book]:[{title:'private-bookmark'}]}}),'create source shelf');
  check(wkDaySave({goal:8,days:{
    [today]:{goal:8,seconds:400,achieved:false},
    '2024-02-29':{goal:8,seconds:600,achieved:true},
    '2024-03-01':{goal:8,seconds:400,achieved:false}
  }}),'create source calendar');
  acStore(acLocalKey(wrStorageKey),{manuscript:'private-manuscript'});
  go('readingBackup');
  const before=summary();
  click(main);
  check(exported?.owner===acLocalKey('reader-notes-v1')&&exported.name.endsWith('.json'),'export bridge '+message());
  const {raw,name,owner}=exported,source=JSON.parse(raw);
  check(source.format==='weekend-reader/reading'&&source.version===1&&source.savedAt,'export metadata');
  check(source.notes[0].body===body&&source.notes[0].location.edition===book&&source.notes[0].location.quote,'real note');
  check(source.calendar.goal===8&&source.finished[original]===123&&source.lists[0].keys[0]===original,'all categories');
  check(Object.keys(source).sort().join()==='calendar,finished,format,lists,notes,savedAt,version','unexpected top-level export');
  check(!/private-|local-id|positions|marks|cloudArchive/.test(raw),'leaked identity or unrelated state');
  const saveContext=JSON.parse(JSON.stringify(capturePicker('readingBackup')));
  check(saveContext.readingBackup.kind==='save'&&saveContext.readingBackup.owner===owner&&!JSON.stringify(saveContext).includes(body),'safe save context');
  wkBackupStart('open');wkReadingBackupResult('open',raw,'');
  check(!picks&&el(main).disabled&&el(secondary).disabled,'concurrent picker or mismatched callback');
  acSwitch(first);go('home');
  check(resumePicker(saveContext)&&current==='readingBackup','recreate save picker');
  wkReadingBackupResult('save',name,'');
  check(message().includes(name)&&summary()===before&&!capturePicker('readingBackup'),'successful export');
  click(main);wkReadingBackupResult('save',null,'');
  check(message().includes('取消')&&!el(main).disabled,'save cancel');
  click(secondary);wkReadingBackupResult('open',null,'');
  check(message().includes('取消')&&!wkIncoming,'open cancel');
  click(secondary);wkReadingBackupResult('open',null,'无法打开 '+title);
  check(message().includes(title)&&!el('#untrusted')&&summary()===before,'native error displayed safely');
  const pick=Android.pickReadingBackup;
  Android.pickReadingBackup=()=>{throw Error('picker busy');};
  click(secondary);
  check(message().includes('picker busy')&&!el(secondary).disabled,'synchronous failure');
  Android.pickReadingBackup=pick;

  click(secondary);
  const context=JSON.parse(JSON.stringify(capturePicker('readingBackup')));
  acSwitch(first);go('home');
  check(context.readingBackup.kind==='open'&&resumePicker(context)&&el(secondary).disabled,'recreate open picker');
  wkReadingBackupResult('open','\uFEFF'+raw,'');
  check(current==='confirmReadingBackup'&&summary()===before&&el('#screen').textContent.includes(first.name),'non-mutating preview');
  check(handleBack()&&current==='readingBackup'&&!wkIncoming,'system back clears preview');
  show(raw);click(secondary);wkMergeReading();
  check(!wkIncoming&&summary()===before,'cancel clears preview');
  click(secondary);go('home');wkReadingBackupResult('open',raw,'');
  check(current==='home'&&!wkIncoming&&!wkBackupJob,'late callback after exit');
  go('readingBackup');click(secondary);launch(other);
  const empty=summary();
  check(!resumePicker(context)&&!resumePicker(saveContext),'foreign picker accepted');
  wkReadingBackupResult('open',raw,'');
  check(!wkIncoming&&summary()===empty,'foreign callback accepted');
  launch(first);show(raw);launch(other);wkMergeReading();
  check(!wkIncoming&&summary()===empty,'preview survived account switch');
  launch(first);click(secondary);acSwitch(null);go('login');
  check(!resumePicker(context)&&!capturePicker('readingBackup'),'logged out restore');
  wkReadingBackupResult('open',raw,'');
  check(current==='login'&&!wkIncoming,'logged out callback accepted');

  launch(other);
  for(const value of ['{','null','[]','{}','{"format":"manuscript"}'])invalid(value,'bad JSON or format');
  for(const [why,mutate] of Object.entries({
    version:x=>x.version=2,
    timestamp:x=>x.savedAt=-1,
    notes:x=>x.notes={},
    invalidNote:x=>x.notes.push(null),
    book:x=>x.notes[0].book='__proto__',
    tone:x=>x.notes[0].tone=4,
    annotation:x=>x.notes[0].body='字'.repeat(1001),
    excerpt:x=>x.notes[0].excerpt='',
    quote:x=>x.notes[0].location.quote='a'.repeat(65),
    pivot:x=>x.notes[0].location.pivot=x.notes[0].location.quote.length+1,
    anchor:x=>x.notes[0].location.anchor=-1,
    page:x=>x.notes[0].location.page=1.5,
    edition:x=>x.notes[0].location.edition='../book',
    calendar:x=>x.calendar=null,
    goal:x=>x.calendar.goal=241,
    seconds:x=>x.calendar.days[today].seconds=-1,
    date:x=>x.calendar.days['2025-02-29']=x.calendar.days[today],
    title:x=>x.lists[0].title='  ',
    listKey:x=>x.lists[0].keys.push('constructor'),
    finished:x=>x.finished[book]='123',
    pollution:x=>x.finished=JSON.parse('{"__proto__":{"polluted":1}}')
  })){
    const input=JSON.parse(raw);mutate(input);invalid(JSON.stringify(input),why);
  }
  check(!({}).polluted,'prototype changed');
  const manyLists=Array.from({length:wkListLimit},(_,i)=>({title:'书单'+i,keys:[]}));
  invalid(JSON.stringify({...source,lists:[...manyLists,...source.lists]}),'over list limit');
  const max=8*1024*1024,atLimit=raw+' '.repeat(max-new Blob([raw]).size);
  show(atLimit);click(secondary);invalid(atLimit+' ','over 8 MiB by one UTF-8 byte');
  check(summary()===empty,'validation mutated local state');

  // Untrusted extra fields are discarded. Local changes made after preview must still win.
  const file=JSON.parse(raw);
  file.notes[0].unknown='hidden-marker';file.notes[0].location.secret='hidden-marker';
  file.notes.push({...file.notes[0]});
  file.lists[0].id='hidden-marker';file.lists.push({title:'独立书单',keys:[book,book]});
  file.calendar.token='hidden-marker';file.calendar.days[today].extra='hidden-marker';
  file.auth='hidden-marker';
  show(JSON.stringify(file));
  check(wkShelfWrite({lists:[{id:'keep-me',title,keys:[extra]}],finished:{[book]:999,[extra]:111},
    positions:{[book]:{page:4}},marks:{[book]:[{title:'保留书签'}]}}),'local shelf');
  check(wkDaySave({goal:5,days:{[today]:{goal:5,seconds:90,achieved:false},
    '2024-02-29':{goal:12,seconds:700,achieved:false},
    '2024-03-01':{goal:5,seconds:300,achieved:true}}}),'local time');
  const store=rdNoteStore();
  store.notes=[{...source.notes[0],date:source.notes[0].date+1,body:'本机更新'}];
  acStore(store.key,store.notes);
  complete();
  const merged=summary(),state=rdState(),log=wkDays(),lists=wkAllLists();
  check(!merged.includes('hidden-marker')&&rdNoteCount()===2&&rdNoteStore().notes[0].body==='本机更新','notes or hidden data');
  check(state.positions[book].page===4&&state.marks[book][0].title==='保留书签','local progress changed');
  check(state.finished[book]===999&&state.finished[extra]===111&&state.finished[original]===123,'finished precedence');
  check(lists.length===2&&lists[0].id==='keep-me'&&lists[0].keys.join()===[extra,original].join()&&lists[1].keys.length===1,'list union');
  check(log.goal===5&&log.days[today].seconds===400&&log.days[today].goal===5&&log.days[today].achieved,'daily goal recompute');
  check(log.days['2024-02-29'].seconds===700&&log.days['2024-02-29'].goal===12,'larger local value lost');
  check(log.days['2024-02-29'].achieved,'lost imported milestone when local reading was longer');
  const longer=log.days['2024-03-01'];
  check(longer.seconds===400&&longer.goal===5&&longer.achieved,'lost historical goal when imported reading was longer');
  launch(other);show(JSON.stringify(file));complete();
  check(summary()===merged,'non-idempotent repeated import after recreation');
  wkLists();check(el('.wkListRow b').textContent===title&&!el('#untrusted'),'unsafe list name');
  rdNotebook('home');check(el('#rdNoteRows').textContent.includes(body)&&!el('.rdNoteRow p b'),'unsafe annotation');
  go('readingBackup');show(raw);click('#wkUseGoal');complete();
  check(wkDays().goal===8&&wkDays().days[today].goal===8&&wkDays().days[today].achieved,'opt-in goal or lost milestone');
  launch(first);check(summary()===before,'modifications leaked to source account');
  show(JSON.stringify({...source,lists:manyLists}));click(main);
  check(current==='confirmReadingBackup'&&summary()===before&&
    el('#ac-message').textContent.includes(String(wkListLimit)),'combined list limit');
  click(secondary);

  // Simulate storage exhaustion in each independent document and retry after recreation.
  const save=Android.saveData;
  for(const record of [rdStoreName,'reader-notes-v1','reading-days-v1']){
    const account={name:'retry-'+record,base:''};
    launch(account);show(raw);
    const key=acLocalKey(record);
    Android.saveData=(k,v)=>k!==key&&save(k,v);
    click(main);
    Android.saveData=save;
    check(current==='confirmReadingBackup'&&!el('#ac-message').hidden&&el('#ac-message').textContent,'silent write failure '+record);
    check(!Android.loadData(key),'failed record overwritten '+record);
    launch(account);show(raw);click('#wkUseGoal');complete();
    launch(account);
    check(rdNoteCount()===1&&wkAllLists().length===1&&wkDays().goal===8&&
      wkDays().days[today].seconds===400&&rdState().finished[original]===123,'retry failed '+record);
    save(key,'{');launch(account);
    check(el(main).disabled&&el(secondary).disabled&&el('.ac-alert'),'corrupt local record accepted '+record);
    check(Android.loadData(key)==='{','corrupt record overwritten '+record);
  }

  // Each file fits in 8 MiB, but their union would no longer be exportable.
  // Reject before attempting the first shelf write, even if storage has room.
  launch({name:'large',base:''});
  const largeNotes=start=>Array.from({length:280},(_,i)=>({
    ...source.notes[0],date:start+i,excerpt:'书'.repeat(5200)
  }));
  const largeStore=rdNoteStore();
  largeStore.notes=largeNotes(1000);acStore(largeStore.key,largeStore.notes);
  const incoming=JSON.stringify({...source,notes:largeNotes(2000)}),local=summary();
  const bytes=[incoming,local].map(s=>new Blob([s]).size);
  check(bytes.every(n=>n<max&&n>max/2)&&incoming.length+local.length<max,'oversize fixture');
  show(incoming);
  const writes=[];
  Android.saveData=(k,v)=>{writes.push(k);return save(k,v);};
  click(main);Android.saveData=save;
  check(!writes.length&&summary()===local,'oversize merge wrote local data');
  check(current==='confirmReadingBackup'&&!el('#ac-message').hidden&&/8\s*Mi?B/i.test(el('#ac-message').textContent),'missing combined size error');
  click(secondary);
}

const chrome=process.env.CHROME_BIN||(process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'google-chrome');
const dir=mkdtempSync(join(tmpdir(),'weekend-reading-backup-'));
try{
  const assets=new URL('../app/src/main/assets/',import.meta.url);
  const bootstrap=`<base href="${assets.href}"><script>const records=new Map();window.Android={
    ready(){},apiBase:()=>'',setBarsDark(){},useLibrary(){},setReadingImmersive(){},
    saveData(k,v){records.set(k,v);return true},loadData(k){return records.get(k)||''}};</script>`;
  const run=`<script>window.addEventListener('load',async()=>{try{await (${verify.toString()})();document.title='PASS';}catch(e){document.title='FAILED '+e.message+' '+e.stack;}});</script>`;
  const page=join(dir,'backup.html');
  writeFileSync(page,readFileSync(new URL('index.html',assets),'utf8').replace('<head>','<head>'+bootstrap).replace('</body>',()=>run+'</body>'));
  const result=spawnSync(chrome,['--headless','--disable-gpu','--no-first-run','--disable-background-networking',
    '--allow-file-access-from-files','--force-prefers-reduced-motion','--user-data-dir='+join(dir,'profile'),
    '--virtual-time-budget=5000','--dump-dom',pathToFileURL(page).href],{encoding:'utf8',timeout:45000,maxBuffer:4*1024*1024});
  if(result.error)throw result.error;
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stdout.match(/<title>([\s\S]*?)<\/title>/)?.[1],'PASS');
  console.log('Reading backup browser checks passed.');
}finally{rmSync(dir,{recursive:true,force:true});}
