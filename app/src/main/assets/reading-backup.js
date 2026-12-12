'use strict';

// Local, portable annotations and reading habits. No credentials, full book text,
// draft snapshots, analytics queues or remote synchronization state are exported.
const wkBackupType='weekend-reader/reading',wkBackupLimit=8*1024*1024;
let wkBackupJob=null,wkIncoming=null,wkBackupStatus='';
function wkResetBackup(){wkBackupJob=null;wkIncoming=null;wkBackupStatus='';}
function wkBackupPageChanged(id){
  if(id!=='readingBackup'&&id!=='confirmReadingBackup')wkResetBackup();
  else if(id==='readingBackup')wkIncoming=null;
}
function wkBackupOwner(){return acLocalKey('reader-notes-v1');}
function wkCaptureBackup(){
  if(!wkBackupJob||!acSessionActive()||wkBackupJob.owner!==wkBackupOwner())return null;
  return {readingBackup:{...wkBackupJob}};
}
function wkResumeBackup(job){
  if(!acSessionActive()||job.owner!==wkBackupOwner()||!['save','open'].includes(job.kind))return false;
  wkResetBackup();
  wkBackupJob={kind:job.kind,owner:job.owner};
  go('readingBackup');return true;
}

function wkReadingSnapshot(){
  const notes=rdNoteStore(), log=wkDays(), state=rdState();
  if(notes.error||rdReadFault||wkDayFault)throw Error('未能读取本机资料，请检查存储后重新打开应用。');
  return {format:wkBackupType,version:1,savedAt:Date.now(),notes:notes.notes,calendar:log,
    lists:wkAllLists().map(({title,keys})=>({title,keys})),finished:state.finished||{}};
}
function wkParseReadingBackup(raw){
  if(typeof raw!=='string'||new Blob([raw]).size>wkBackupLimit)throw Error('请选择 8 MiB 以内的阅读资料备份。');
  let data;
  try{data=JSON.parse(raw.replace(/^\uFEFF/,''));}catch{throw Error('无法解析备份，请确认文件完整。');}
  const valid=ok=>{if(!ok)throw Error('备份内容不完整或格式有误，未修改本机资料。');};
  const text=(value,max)=>typeof value==='string'&&value.length<=max;
  const number=(n,max)=>Number.isSafeInteger(n)&&n>=0&&n<=max;
  const time=n=>number(n,8640000000000000);
  const bookId=id=>text(id,64)&&/^(?:[a-f0-9]{64}|sample-(?:mountain|clock|ferry))$/.test(id);
  const record=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
  const goal=n=>number(n,240)&&n>=1;
  if(data?.format!==wkBackupType||data.version!==1)throw Error('请选择「阅读资料备份」导出的 JSON 文件。作品备份请在写作页恢复。');
  valid(time(data.savedAt)&&Array.isArray(data.notes)&&Array.isArray(data.lists)&&record(data.finished)&&
    record(data.calendar?.days)&&goal(data.calendar.goal));
  // Whitelist every imported field, including the text anchor used by the reader.
  const notes=data.notes.map(n=>{
    const l=n?.location;
    valid(bookId(n?.book)&&time(n.date)&&number(n.tone,3)&&text(n.title,4096)&&text(n.section,4096)&&
      text(n.body,1000)&&text(n.excerpt,16384)&&n.excerpt.length&&bookId(l?.edition)&&text(l.quote,64)&&
      number(l.pivot,l.quote.length)&&number(l.page,2147483647)&&number(l.anchor,2147483647));
    const {book,title,section,excerpt,tone,body,date}=n;
    const {edition,quote,pivot,page,anchor}=l;
    return {book,title,section,excerpt,tone,body,date,location:{edition,quote,pivot,page,anchor}};
  });
  const days={},finished={};
  for(const [date,row] of Object.entries(data.calendar.days)){
    valid(/^\d{4}-\d\d-\d\d$/.test(date)&&wkDate(new Date(date+'T12:00:00'))===date&&
      number(row?.seconds,2147483647)&&goal(row.goal));
    days[date]={seconds:row.seconds,goal:row.goal,achieved:row.achieved===true||row.seconds>=row.goal*60};
  }
  for(const [key,stamp] of Object.entries(data.finished)){
    valid(bookId(key)&&time(stamp));finished[key]=stamp;
  }
  if(data.lists.length>wkListLimit)throw Error('备份中的书单超过 '+wkListLimit+' 个，请检查文件。');
  const lists=data.lists.map(item=>{
    valid(text(item?.title,32)&&item.title.trim()&&Array.isArray(item.keys)&&item.keys.every(bookId));
    return {title:item.title.trim(),keys:[...new Set(item.keys)]};
  });
  return {notes,days,goal:data.calendar.goal,lists,finished,savedAt:data.savedAt};
}
function wkBackupStart(kind){
  if(!acSessionActive()||wkBackupJob||current!=='readingBackup')return;
  const owner=wkBackupOwner();
  try{
    let raw;
    if(kind==='save'){
      raw=JSON.stringify(wkReadingSnapshot());
      wkParseReadingBackup(raw);
    }
    wkBackupJob={kind,owner};wkBackupStatus='';go('readingBackup');
    if(kind==='save')Android.saveReadingBackup('周末读书-阅读资料-'+wkDate()+'.json',raw,owner);
    else Android.pickReadingBackup(owner);
  }catch(e){
    wkBackupJob=null;wkBackupStatus=e.message||'无法打开文件选择器。';go('readingBackup');
  }
}
function wkReadingBackupResult(kind,value,error){
  const job=wkBackupJob;
  if(!job||kind!==job.kind||job.owner!==wkBackupOwner()||!acSessionActive()||current!=='readingBackup')return;
  wkBackupJob=null;
  if(value===null||error)wkBackupStatus=error||'已取消。';
  else if(kind==='save')wkBackupStatus='已导出 '+value;
  else{
    try{
      wkIncoming={owner:job.owner,data:wkParseReadingBackup(value)};
      return go('confirmReadingBackup');
    }catch(e){wkBackupStatus=e.message;}
  }
  go('readingBackup');
}
function wkMergeReading(){
  if(!wkIncoming||wkIncoming.owner!==wkBackupOwner()||current!=='confirmReadingBackup'||!acSessionActive())return;
  const incoming=wkIncoming.data;
  try{
    const local=wkReadingSnapshot(),notes=local.notes.slice();
    const fingerprint=n=>JSON.stringify([n.book,n.location.edition,n.location.page,n.location.anchor,n.excerpt,n.tone,n.body,n.date]);
    const known=new Set(notes.map(fingerprint));
    for(const n of incoming.notes){
      const id=fingerprint(n);
      if(!known.has(id)){notes.push(n);known.add(id);}
    }
    notes.sort((a,b)=>b.date-a.date);
    const days={...local.calendar.days};
    for(const [date,day] of Object.entries(incoming.days)){
      const prev=days[date];
      if(!prev){days[date]=day;continue;}
      const seconds=Math.max(prev.seconds,day.seconds);
      days[date]={goal:prev.goal,seconds,achieved:prev.achieved||day.achieved||seconds>=prev.goal*60};
    }
    const goal=document.getElementById('wkUseGoal').checked?incoming.goal:local.calendar.goal;
    const today=days[wkDate()];
    if(today)days[wkDate()]={...today,goal,achieved:today.achieved||today.seconds>=goal*60};
    const lists=new Map(wkAllLists().map(l=>[l.title,{id:l.id,title:l.title,keys:new Set(l.keys)}]));
    for(const l of incoming.lists){
      const row=lists.get(l.title)||{id:acRandom(10),title:l.title,keys:new Set()};
      l.keys.forEach(k=>row.keys.add(k));lists.set(l.title,row);
    }
    if(lists.size>wkListLimit)return acMessage('合并后的书单超过 '+wkListLimit+' 个，未修改本机资料。');
    const nextLists=[...lists.values()].map(row=>({...row,keys:[...row.keys]}));
    const finished={...incoming.finished,...local.finished};
    const combined={...local,notes,calendar:{goal,days},lists:nextLists.map(({title,keys})=>({title,keys})),finished};
    if(new Blob([JSON.stringify(combined)]).size>wkBackupLimit)
      return acMessage('合并后的阅读资料超过 8 MiB，无法再次完整导出。未修改本机资料。');
    // Each document is written atomically. All merges are additive and idempotent,
    // so the same file can safely be retried following a partial write or interruption.
    if(!wkShelfWrite({lists:nextLists,finished}))throw Error();
    const store=rdNoteStore();
    acStore(store.key,notes);store.notes=notes;
    if(!wkDaySave({goal,days}))throw Error();
    wkBackupStatus='已合并。当前有 '+notes.length+' 条摘录、'+nextLists.length+' 个书单。';
    go('readingBackup');
  }catch{
    acMessage('未能完成合并。请检查存储空间，重新打开应用后重试。同一备份可以再次导入。');
  }
}
function wkBackupCounts(notes,lists,days,finished){
  return `<dl class="ac-dl">${[['摘录与批注',notes.length+' 条'],['个人书单',lists.length+' 个'],['读完标记',Object.keys(finished).length+' 本'],['有记录的日期',Object.keys(days).length+' 天']].map(([name,count])=>`<div><dt>${name}</dt><dd>${count}</dd></div>`).join('')}</dl>`;
}
pages.readingBackup=()=>{
  let summary='';
  try{const {notes,calendar,lists,finished}=wkReadingSnapshot();summary=wkBackupCounts(notes,lists,calendar.days,finished);}
  catch(e){summary=`<p class="ac-alert">${rdEsc(e.message)}</p>`;}
  const disabled=wkBackupJob||rdReadFault||wkDayFault||rdNoteStore().error?'disabled':'';
  return topbar('阅读资料备份','me')+`<main class="pagebody ac-detail">
    <div class="ac-title"><h1>带走你的读书记录</h1><p>把本机资料和每日目标保存为 JSON 文件。换机时可合并到新设备，不会上传到后台。</p></div>
    ${summary}<p class="wkHint">备份包含原文片段和私人批注，请妥善保管。图书文件、阅读位置、书签和写作资料不在其中。</p>
    <p role="status" class="wkHint">${wkBackupJob?'请在系统文件选择器中完成操作。':rdEsc(wkBackupStatus)}</p>
    <button class="primary rdWide" onclick="wkBackupStart('save')" ${disabled}>${ic('file-output')}导出阅读资料</button>
    <button class="secondary rdWide" onclick="wkBackupStart('open')" ${disabled}>${ic('archive-restore')}选择备份并预览</button>
    <p class="wkHint">支持 8 MiB 以内的阅读资料备份。作品请前往「作品备份」单独导出。</p></main>`;
};
pages.confirmReadingBackup=()=>{
  if(!wkIncoming)return pages.readingBackup();
  const {notes,lists,days,finished,savedAt,goal}=wkIncoming.data;
  return topbar('确认合并','readingBackup')+`<main class="pagebody ac-detail">
    <div class="ac-title"><h1>合并到当前书房？</h1><p>备份时间　${rdEsc(new Date(savedAt).toLocaleString('zh-CN'))}<br>接收账号　${rdEsc(acCurrent())}</p></div>
    ${wkBackupCounts(notes,lists,days,finished)}
    <p class="wkHint">保留已有资料。相同摘录去重，同名书单合并，重合日期取较长时长，保留本机当时的目标。重新导入或取回原书后可定位摘录和查看书单中的书。</p>
    ${wkCheck('applyGoal','使用备份中的每日目标（'+goal+' 分钟）',false,'1','','wkUseGoal')}
    ${wkErrorBox}<button class="primary rdWide" onclick="wkMergeReading()">确认合并</button>
    <button class="secondary rdWide" onclick="go('readingBackup')">取消</button></main>`;
};
