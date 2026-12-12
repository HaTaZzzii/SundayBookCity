'use strict';

// Keep offline edits and their remote acknowledgements under the same account
// key as the book index. A re-imported archive can have a new local file ID.
let rsTimer,rsOwner='',rsRunning=null,rsDelay=0;
const rsBookPattern=/^(?:[a-f0-9]{64}|wr__wr-[a-zA-Z0-9-]{1,120}|sample-(?:mountain|ferry|clock))$/;
function rsOnline(){return Boolean(acBase && acSessionActive() && acSession.id);}
function rsData(){return rdState().readingSync ||= {cursor:0,rows:{},dirty:{}};}
function rsBookId(id){
  return rdState().books.find(book=>book.id===id)?.cloudKey || id;
}
function rsMarkKey(mark){
  return mark.syncKey || (mark.chapter?'c:'+mark.chapter:'m:'+mark.page)+':'+(mark.anchor||0)+(mark.offset?':'+mark.offset:'');
}
function rsNewer(a,b){
  return !b || a.at>b.at || (a.at===b.at && a.nonce>b.nonce);
}
function rsRecord(id,key,value,legacy=false){
  const book=rsBookId(id);
  if(!rsBookPattern.test(book))return;
  const data=rsData(),slot=book+'|'+key,old=data.rows[slot];
  if(legacy && old)return;
  const event={book,key,value:value && {...value},at:legacy?0:Math.max(Date.now(),(old?.at||0)+1),nonce:legacy?'legacy':acRandom(16)};
  data.rows[slot]=event;data.dirty[slot]=true;
  if(key==='pos' && !legacy)rdState().lastReadAt=event.at;
}
function rsSchedule(delay=600){
  clearTimeout(rsTimer);rsTimer=0;
  if(rsOnline() && !document.hidden)rsTimer=setTimeout(rsFlush,delay);
}
function rsPosition(id,pos,opening=false,changedBook=false){
  if(!rsOnline() || rdReadFault)return;
  const data=rsData(),old=data.rows[rsBookId(id)+'|pos'];
  // Opening a book on a fresh device must allow a position already saved
  // elsewhere to win the initial download.
  if(opening && !changedBook && old && !old.value.offset && (old.value.quote || !pos.quote) && old.value.chapter===pos.chapter && old.value.page===pos.page && old.value.anchor===pos.anchor)return;
  rsRecord(id,'pos',pos,opening && !old && !data.initialPull);
  rsSchedule();
}
function rsMarkEdits(id,removed,added){
  if(!rsOnline() || rdReadFault)return;
  const data=rsData(),previous=[];
  for(const mark of [...removed,...added]){
    const key=rsMarkKey(mark),slot=rsBookId(id)+'|'+key;
    previous.push({slot,row:data.rows[slot],dirty:data.dirty[slot]});
    rsRecord(id,key,added.includes(mark)?mark:null);
  }
  rsSchedule();
  return ()=>{
    for(const {slot,row,dirty} of previous){
      if(row)data.rows[slot]=row;else delete data.rows[slot];
      if(dirty)data.dirty[slot]=true;else delete data.dirty[slot];
    }
  };
}
function rsMigrateMarks(id,marks){
  if(!rsOnline())return;
  for(const m of marks){
    if(m.syncKey && !m.offset)rsRecord(id,m.syncKey,m);
  }
  rsSchedule();
}
function rsApplyTo(id,row){
  const state=rdState();
  if(row.key==='pos'){
    state.positions[id]={...row.value};
    if(row.at>0 && row.at>=(state.lastReadAt||0)){state.lastRead=id;state.lastReadAt=row.at;}
    return;
  }
  const marks=state.marks[id]||[],index=marks.findIndex(mark=>rsMarkKey(mark)===row.key);
  if(!row.value){if(index>=0)marks.splice(index,1);}
  else if(index>=0)marks[index]={...row.value,syncKey:row.key};
  else marks.unshift({...row.value,syncKey:row.key});
  state.marks[id]=marks;
}
async function rsRestore(book){
  if(!rsOnline() || rdReadFault || !book)return;
  const data=rsData(),key=book.cloudKey||book.id;
  const session=acSession;
  if(navigator.onLine!==false){
    try{
      let cursor=0,result;
      do{
        result=await acApi('reading-state',{book:key,cursor,changes:[]},session);
        if(session!==acSession || !rsOnline())return;
        result.items.forEach(rsReceive);
        cursor=result.cursor;
      }while(result.more);
    }catch(_){
      if(session!==acSession || !rsOnline())return;
      rsSchedule();
    }
  }
  // Records may precede the local re-download, including after a fresh install.
  for(const row of Object.values(data.rows))if(row.book===key)rsApplyTo(book.id,row);
  rdSave();
}
function rsReceive(row){
  const data=rsData(),slot=row.book+'|'+row.key;
  const old=data.rows[slot];
  if(!rsNewer(row,old) && !(old.at===0 && row.at===0 && old.nonce===row.nonce && JSON.stringify(old.value)!==JSON.stringify(row.value)))return false;
  data.rows[slot]=row;delete data.dirty[slot];
  const matches=rdState().books.filter(book=>(book.cloudKey||book.id)===row.book).map(book=>book.id);
  if(row.book.startsWith('wr__') || row.book===rdSampleBook.id || window.wkShortBook?.(row.book))matches.push(row.book);
  matches.forEach(id=>rsApplyTo(id,row));
  return matches.length>0;
}
function rsSeed(){
  const state=rdState(),data=rsData();
  if(data.seeded)return;
  for(const [id,pos] of Object.entries(state.positions)){
    if(!pos || (id.startsWith('wr__') && !pos.chapter))continue;
    rsRecord(id,'pos',pos,true);
  }
  for(const [id,marks] of Object.entries(state.marks)){
    for(const mark of marks)rsRecord(id,rsMarkKey(mark),mark,true);
  }
  data.seeded=true;rdSave();
}
function rsSwitch(){
  clearTimeout(rsTimer);rsTimer=0;rsRunning=null;rsDelay=0;
  rsOwner=rsOnline()?acSession.id:'';
  if(rsOwner && !rdReadFault){rsSeed();rsSchedule(0);}
}
function rsFlush(){
  if(!rsOnline() || document.hidden || rdReadFault)return;
  if(rsOwner!==acSession.id)rsSwitch();
  if(rsRunning)return rsRunning.done;
  clearTimeout(rsTimer);rsTimer=0;
  const run=rsRunning={};
  run.done=rsPullChanges(run);
  return run.done;
}
async function rsPullChanges(run){
  const session=acSession,data=rsData(),slots=Object.keys(data.dirty).slice(0,60);
  const changes=slots.map(key=>data.rows[key]);
  let delay=60000;
  try{
    const result=await acApi('reading-state',{cursor:data.cursor,changes},session);
    if(session!==acSession || rsRunning!==run || !rsOnline())return;
    let updated=false,readerMoved=false;
    for(const row of [...result.items,...result.ack]){
      const changed=rsReceive(row);
      updated=updated||changed;
      if(changed && rdLayout && row.key==='pos' &&
        (rdLayout.preview?wrPreviewBack==='home' && row.book==='wr__'+wrBook()?.id:row.book===rsBookId(rdLayout.body.dataset.book)))readerMoved=true;
    }
    for(const sent of changes){
      const key=sent.book+'|'+sent.key,current=data.rows[key];
      if(current?.at===sent.at && current.nonce===sent.nonce)delete data.dirty[key];
    }
    data.cursor=result.cursor;
    data.initialPull=!result.more;
    if(!rdSave())throw Error('本机阅读记录保存失败。');
    if(updated && rdCurrentRoute==='home')rdUpdateHome(true);
    else if(updated && rdCurrentRoute==='discover')window.wkUpdateShorts?.();
    else if(updated && ['bookmarks','workBookmarks'].includes(rdCurrentRoute))go(rdCurrentRoute);
    else if(readerMoved && rdLayout && !rdLayout.interacted){
      if(rdLayout.preview)wrOpenPreviewFromShelf(wrBook().id);
      else rdOpen(rdLayout.body.dataset.book,false);
    }
    rsDelay=0;
    if(result.more || Object.keys(data.dirty).length)delay=0;
    return true;
  }catch(_){
    rsDelay=Math.min(120000,rsDelay?rsDelay*2:3000);delay=rsDelay;
  }finally{
    if(rsRunning===run){rsRunning=null;rsSchedule(delay);}
  }
}
window.addEventListener('online',()=>rsSchedule(0));
document.addEventListener('visibilitychange',()=>{if(!document.hidden)rsSchedule(0);});
window.addEventListener('load',()=>{if(rsOnline())rsSwitch();});
