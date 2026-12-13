// The acknowledged server version lives in the same atomic device record as the editable chapter data.
let drSession=null, drTimer=0, drDue=0, drRunning=null, drDelay=0, drError='', drLoaded=false, drDeferred=false;
let drChapterSync=false;
let drConflictBook='';
const drBases=new Map();
function drOnline(){return Boolean(acBase && acSessionActive() && acSession.id);}
function drNetwork(){return navigator.onLine!==false || acBase.startsWith('http://127.0.0.1:');}
function drSwitch(){
  clearTimeout(drTimer);drTimer=0;drRunning=null;drDelay=0;drError='';drLoaded=false;drDeferred=false;
  drSession=drOnline()?acSession:null;
  drChapterSync=false;drConflictBook='';drBases.clear();
  if(drSession)drSchedule(0);
}
function drEntries(){
  const list=new Map(wrState.books.map(book=>[book.id,{book,deleted:false}]));
  for(const t of wrState.trash) if(t.kind==='book')list.set(t.item.id,{book:t.item,deleted:true});
  for(const entry of list.values())entry.chapterTrash=[];
  for(const t of wrState.trash)if(t.kind==='chapter')list.get(t.bookId)?.chapterTrash.push({id:t.id,pos:t.pos,at:t.at,item:{...t.item}});
  return list;
}
function drDirty(entry){
  const ack=wrState.cloud?.[entry.book.id];
  return !ack || ack.edited!==entry.book.edited || ack.deleted!==entry.deleted ||
    (drChapterSync && !ack.trashSynced && !!entry.chapterTrash?.length);
}
function drMessage(book){
  if(wrReadError || wrUnsaved)return '本机修改尚未保存';
  if(!drOnline())return '';
  const dirty=book?drDirty({book,deleted:false}):[...drEntries().values()].some(drDirty);
  if(drError && (!book || dirty || !drLoaded))return drError;
  if(drConflictBook && drConflictBook===book?.id)return '其他设备也修改了书稿，当前编辑的是本机副本。';
  if(drDeferred)return '其他设备有更新，退出编辑后将同步。';
  if(!drNetwork() && (dirty||!drLoaded))return '当前离线，联网后自动同步。';
  return '';
}
function drPaint(){
  if(!drOnline() || !wrState)return;
  const saved=document.getElementById('wr-saved');
  if(saved && current==='editor' && !wrUnsaved){
    const message=drMessage(wrBook());
    if(saved.textContent!==message)saved.textContent=message;
  }
}
function drSchedule(ms){
  if(!drSession || !drNetwork() || drRunning || document.hidden)return;
  const due=Date.now()+ms;
  if(drTimer && drDue<=due)return;
  clearTimeout(drTimer);drDue=due;
  drTimer=setTimeout(()=>{drTimer=0;drFlush();},ms);
}
function drChanged(){
  if(!drOnline())return;
  if(drSession!==acSession)drSwitch();
  // Throttle even continuous typing. Long drafts still get regular checkpoints.
  drSchedule(drDelay||10000);drPaint();
}
function drRender(id){
  if(!drOnline())return;
  if(drSession!==acSession)drSwitch();
  if(id!=='editor')drConflictBook='';
  if(['studio','chapters'].includes(id) || (drDeferred && !['editor','editCover','wrHistory'].includes(id))){
    if(drDeferred)drDeferred=false;
    drSchedule(150);
  }
  drPaint();
}
function drRetry(){clearTimeout(drTimer);drTimer=0;drDelay=0;return drFlush();}
function drCheck(session){if(acSession!==session || drSession!==session || !wrEnsureAccount())throw Error('书稿账号已切换。');}
function drCommit(){
  if(!wrPersist(false,false))throw Error('本机存储失败，等待重试。');
}
function drCopyBook(book){
  return {...book,characters:book.characters?.slice(),chapters:book.chapters.map(c=>({...c}))};
}
function drAck(book,deleted,version,chapterTrash){
  wrState.cloud||={};
  wrState.cloud[book.id]={version,edited:book.edited,deleted,trashSynced:drChapterSync};
  if(drChapterSync)drBases.set(book.id,{version,book:drCopyBook(book),chapterTrash:chapterTrash||[]});
}
function drInstall(remote){
  const book=remote.book,id=book.id;
  const index=wrState.books.findIndex(b=>b.id===id);
  wrState.trash=wrState.trash.filter(t=>t.kind!=='book'||t.bookId!==id);
  if(remote.deleted){
    if(index>=0)wrState.books.splice(index,1);
    wrState.trash.unshift({id:wrId(),kind:'book',bookId:id,bookTitle:book.title,pos:Math.max(0,index),item:book,at:Date.now()});
  }else if(index>=0)wrState.books[index]=book;
  else wrState.books.unshift(book);
  if(remote.chapterTrash){
    wrState.trash=wrState.trash.filter(t=>t.kind!=='chapter' || t.bookId!==id);
    wrState.trash.push(...remote.chapterTrash.map(t=>({...t,kind:'chapter',bookId:id,bookTitle:book.title})));
  }
  drAck(book,remote.deleted,remote.version,remote.chapterTrash);
}
function drSameCharacters(left=[],right=[]){
  return left.length===right.length && left.every((item,i)=>item.id===right[i].id &&
    item.prompt===right[i].prompt && item.image===right[i].image);
}
function drEqual(a,b){
  return a.deleted===b.deleted && (!b.chapterTrash || drSameTrash(a.chapterTrash||[],b.chapterTrash)) &&
    ['id','title','color','coverImage','author','edited'].every(k=>a.book[k]===b.book[k])
    && drSameCharacters(a.book.characters,b.book.characters)
    && a.book.chapters.length===b.book.chapters.length && a.book.chapters.every((c,i)=>{
      const d=b.book.chapters[i];return c.id===d.id && c.title===d.title && c.body===d.body;
    });
}
function drSameTrash(left,right){
  return left.length===right.length && left.every((t,i)=>{
    const r=right[i];
    return t.id===r.id && t.pos===r.pos && t.at===r.at && t.item.id===r.item.id &&
      t.item.title===r.item.title && t.item.body===r.item.body;
  });
}
function drPatch(book,base){
  const patch={chapters:[]};
  for(const k of ['title','author','color','coverImage','edited','lastChapterId']){
    if(book[k]!==base[k])patch[k]=book[k]??null;
  }
  if(!drSameCharacters(book.characters,base.characters))patch.characters=book.characters||[];
  const old=new Map(base.chapters.map(c=>[c.id,c]));
  for(const c of book.chapters){
    const before=old.get(c.id);
    if(!before){patch.chapters.push(c);continue;}
    if(c.title===before.title && c.body===before.body)continue;
    const splice=wrTextDelta(before.body,c.body);
    patch.chapters.push(splice.text.length+64<c.body.length?{id:c.id,title:c.title,splice}:c);
  }
  if(book.chapters.length!==base.chapters.length || book.chapters.some((c,i)=>c.id!==base.chapters[i].id))
    patch.order=book.chapters.map(c=>c.id);
  return patch;
}
async function drPush(session,entry,base){
  const book=drCopyBook(entry.book), deleted=entry.deleted, chapterTrash=entry.chapterTrash||[];
  const known=drBases.get(book.id);
  const payload={base,deleted};
  if(drChapterSync && known?.version===base)payload.patch=drPatch(book,known.book);
  else payload.book=book;
  // Explicit empty trash also distinguishes a restoration from an older client.
  if(drChapterSync && (!payload.patch || !drSameTrash(chapterTrash,known.chapterTrash)))
    payload.chapterTrash=chapterTrash;
  let result;
  try {
    result=await acApi('drafts/'+book.id,payload,session);
    if(!Number.isSafeInteger(result?.version) || result.version<1)throw Error('书稿版本无效。');
  } catch(error) {
    const s=error.status,why=s===409?'conflict':s===429?'busy':s===401||s===403?'session':s>=500?'service':s>=400?'invalid':'network';
    if(session===acSession)window.acDraftAttempt?.(why,book.id);
    throw error;
  }
  drCheck(session);
  window.acDraftAttempt?.('ok',book.id);
  const oldAck=wrState.cloud?.[book.id];
  drAck(book,deleted,result.version,chapterTrash);
  if(!wrPersistAcknowledgement(book.id)){
    if(oldAck)wrState.cloud[book.id]=oldAck;
    else delete wrState.cloud?.[book.id];
    drBases.delete(book.id);
    throw Error('本机存储失败，等待重试。');
  }
}
async function drSyncBook(session,id,header){
  const entry=drEntries().get(id), ack=wrState.cloud?.[id];
  const dirty=entry && drDirty(entry);
  if(drChapterSync && entry && !dirty && header?.version===ack?.version && !drBases.has(id))
    drBases.set(id,{version:ack.version,book:drCopyBook(entry.book),chapterTrash:entry.chapterTrash});
  if(!header || (header.version===ack?.version && !header.legacy) ||
      (header.legacy && entry && (!ack || dirty) && entry.book.edited>=header.revision)){
    if(entry && (!header || dirty))await drPush(session,entry,header?.version||0);
    return false;
  }
  if(header.version===ack?.version && !dirty)return false;
  const remote=await acApi('drafts/'+id,undefined,session);
  drCheck(session);
  if(!wrValidBook(remote.book) || remote.book.id!==id || !Number.isSafeInteger(remote.version))throw Error('云端书稿无效。');
  if(remote.chapterTrash!==undefined && (!Array.isArray(remote.chapterTrash) || !remote.chapterTrash.every(t=>
    t && wrStoredId(t.id) && Number.isSafeInteger(t.pos) && t.pos>=0 && Number.isSafeInteger(t.at) && wrValidChapter(t.item))))
    throw Error('云端章节回收记录无效。');
  // Re-read the local object after the request, since the user may still be typing.
  const local=drEntries().get(id);
  if(local && drEqual(local,remote)){
    drAck(local.book,local.deleted,remote.version,local.chapterTrash);drCommit();return false;
  }
  const editing=['editor','editCover','wrHistory'].includes(current) && wrBookId===id;
  if(local && editing && !drDirty(local)){drDeferred=true;return false;}
  if(local && drDirty(local)){
    // Both sides wrote after the same base. Keep the local text in a separately editable copy.
    const fork={...local.book,id:wrId(),title:local.book.title+'（本机副本）',edited:Date.now()};
    if(local.deleted){
      const t=wrState.trash.find(t=>t.kind==='book' && t.bookId===id);
      wrState.trash.unshift({...t,id:wrId(),bookId:fork.id,bookTitle:fork.title,item:fork});
    }else wrState.books.unshift(fork);
    for(const t of wrState.trash){
      if(t.kind==='chapter' && t.bookId===id){t.id=wrId();t.bookId=fork.id;t.bookTitle=fork.title;}
    }
    if(wrBookId===id){
      wrBookId=fork.id;
      if(current==='editor')drConflictBook=fork.id;
    }
    if(wrCoverDraft?.id===id)wrCoverDraft.id=fork.id;
  }
  drInstall(remote);drCommit();return true;
}
async function drCycle(session){
  drCheck(session);
  const list=await acApi('drafts',undefined,session);
  drCheck(session);
  if(!Array.isArray(list.items))throw Error('无法读取云端书目。');
  drChapterSync=list.chapterSync===1;
  const remote=new Map(list.items.map(r=>[r.id,r]));
  const ids=new Set([...drEntries().keys(),...remote.keys()]);
  let changed=false,errors=[];
  for(const id of ids){
    drCheck(session);
    try {changed=await drSyncBook(session,id,remote.get(id))||changed;}
    catch(error){
      drCheck(session);errors.push(error);
      if(!error.status || error.status===429 || error.status>=500)break;
    }
  }
  drLoaded=true;
  if(changed && ['studio','chapters','trash','home'].includes(current))go(current);
  if(errors.length)throw errors[0];
}
function drFlush(){
  if(drRunning)return drRunning;
  if(!drOnline() || drSession!==acSession || !drNetwork() || !wrEnsureAccount())return Promise.resolve(false);
  clearTimeout(drTimer);drTimer=0;
  const session=drSession;
  drRunning=Promise.resolve().then(()=>drCycle(session)).then(()=>{
    if(session===drSession){drDelay=0;drError='';}
    return true;
  }).catch(error=>{
    if(session===drSession){
      drError=error.status===404?'后台尚未支持云书稿，作品已留在本机。':String(error.message||'云端保存失败，稍后重试。');
      drDelay=Math.min(drDelay?drDelay*2:5000,120000);
    }
    return false;
  }).finally(()=>{
    if(session===drSession){
      drRunning=null;drPaint();
      if(drDelay)drSchedule(drDelay);
      else if([...drEntries().values()].some(drDirty))drSchedule(10000);
      else if(['studio','chapters','editor'].includes(current))drSchedule(45000);
    }
  });
  drPaint();return drRunning;
}
async function drBeforeLogout(){
  if(!drOnline() || !wrEnsureAccount() || ![...drEntries().values()].some(drDirty))return true;
  const session=acSession;
  await drRetry();
  if(session!==acSession)return false;
  if([...drEntries().values()].some(drDirty) && drNetwork())await drRetry();
  return session===acSession && (![...drEntries().values()].some(drDirty) ||
    confirm('还有书稿只保存在这台设备。再次登录同一账号后会继续保存到云端。仍然退出吗？'));
}
window.addEventListener('online',()=>{if(drOnline())drRetry();});
window.addEventListener('offline',drPaint);
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){if(drOnline() && wrEnsureAccount() && [...drEntries().values()].some(drDirty))drFlush();}
  else if(drOnline())drRetry();
});
