// A reader can retrieve their archived editions and books assigned to this account.
let arShelfPage=1, arShelfSequence=0, arShelfItems=[], arRestoring='';
let arPushTimer=0, arPushRun=null, arPushNext=0;
window.arResetShelf=function(){
  clearTimeout(arPushTimer);arPushTimer=0;arPushRun=null;arPushNext=0;
  arShelfPage=1;arShelfSequence++;arShelfItems=[];arRestoring='';
};
pages.cloudShelf=()=>topbar('云端藏书','home',
  `<button type="button" class="rdCloudSettings" onclick="go('archiveSettings')">同步设置</button>`)+
  '<main class="rdPad rdCloudShelf"><p id="cloud-status" class="rdCloudStatus" role="status">正在读取藏书…</p>'+
  '<div id="cloud-list" class="rdCloudList"></div><div class="rdCloudPages" id="cloud-pages"></div></main>';

function arLocalCopy(resource){
  const books=rdState().books;
  return books.find(b=>(b.id===resource.digest || (b.cloudKey||b.id)===resource.cloudKey)
    && (!resource.original || b.hasOriginal));
}
function arShelfRow(resource,index){
  const local=arLocalCopy(resource);
  const detail=[resource.author,resource.original?resource.format.toUpperCase():'TXT 文字副本',rdBytes(resource.size)].filter(Boolean).join(' · ');
  const action=local?'打开':resource.id===arRestoring?'正在取回…':'取回';
  const cover=local?.hasCover?rdCover(local,'rdCloudThumb'):
    '<span class="rdCloudSpine" aria-hidden="true">'+rdEsc(resource.format.toUpperCase())+'</span>';
  return '<button type="button" class="rdCloudRow" '+(arRestoring?'disabled':'')+' onclick="arShelfSelect('+index+')">'+cover+
    '<span class="rdCloudInfo"><strong>'+rdEsc(resource.title)+'</strong><small>'+rdEsc(detail)+'</small></span>'+
    '<span class="rdCloudAction">'+action+'</span></button>';
}
async function arLoadShelf(page=arShelfPage){
  const serial=++arShelfSequence,session=acSession;
  const status=document.getElementById('cloud-status');
  if(!status)return;
  const list=document.getElementById('cloud-list'),paging=document.getElementById('cloud-pages');
  list.innerHTML='';paging.innerHTML='';arShelfItems=[];
  status.textContent='正在读取藏书…';
  try{
    const result=await acApi('library?page='+page,undefined,session);
    if(serial!==arShelfSequence || acSession!==session || !status.isConnected)return;
    arShelfPage=result.page;arShelfItems=result.items.filter(r=>!arPushDismissed(r));
    const pending=rdState().dismissPushes?.length;
    if(pending && result.total>result.pageSize)status.textContent='第 '+result.page+' 页 · 本页 '+arShelfItems.length+' 本';
    else {
      const count=pending?arShelfItems.length:result.total;
      status.textContent=count?'共 '+count+' 本':'暂无云端藏书。';
    }
    list.innerHTML=arShelfItems.map(arShelfRow).join('');
    if(result.page>1)paging.innerHTML='<button class="secondary rdWide" onclick="arLoadShelf('+(result.page-1)+')">上一页</button>';
    if(result.page*result.pageSize<result.total)paging.innerHTML+='<button class="secondary rdWide" onclick="arLoadShelf('+(result.page+1)+')">下一页</button>';
  }catch(error){
    if(serial!==arShelfSequence || acSession!==session || !status.isConnected)return;
    status.textContent=error.status===404?'当前服务暂不支持取回藏书。':error.message;
    paging.innerHTML='<button class="secondary rdWide" onclick="arLoadShelf('+page+')">重新加载</button>';
  }
}
async function arShelfSelect(index){
  const resource=arShelfItems[index];
  if(!resource || arRestoring)return;
  const local=arLocalCopy(resource);
  if(local){rdOpen(local.id);return;}
  await arFetchEdition(resource);
}
function arPushDismissed(resource){
  return resource.source==='push' && rdState().dismissPushes?.includes(resource.id);
}
function arOpenPush(resource){
  if(arRestoring)return;
  return arFetchEdition(resource);
}
async function arFetchEdition(resource){
  if(arRestoring || arPushDismissed(resource))return;
  const session=acSession,origin=current;
  if(navigator.onLine===false && !acBase.startsWith('http://127.0.0.1:')){
    const status=document.getElementById('cloud-status');
    const message='联网后即可取回这本书，下载后可离线阅读。';
    if(status)status.textContent=message;
    else rdPushNotice(message);
    return;
  }
  arRestoring=resource.id;
  const status=document.getElementById('cloud-status');
  const originNode=status || document.getElementById('rd-shelf-notice');
  const stillHere=()=>current===origin && (!originNode || originNode.isConnected);
  const list=document.getElementById('cloud-list');
  if(list)list.innerHTML=arShelfItems.map(arShelfRow).join('');
  const loading='正在取回《'+resource.title+'》…';
  if(status)status.textContent=loading;
  rdPushNotice(loading);
  try{
    const info=rdParseResult(await arNative('download',{id:resource.id,mode:'cloud',size:resource.size,
      filename:resource.filename,format:resource.format,digest:resource.digest,encoding:resource.encoding||''}));
    if(session!==acSession || !arOnline())return;
    // A deletion or a remote dismissal may finish while the native download runs.
    if(resource.source==='push' && (arPushDismissed(resource) ||
      (origin!=='cloudShelf' && !(rdState().pushes||[]).some(r=>r.id===resource.id)))){
      rdFreeIfUnused(info.id);return;
    }
    const item=rdShelfItem(info);
    item.title=resource.title;item.author=resource.author||item.author;
    item.cloudKey=resource.cloudKey;item.hasOriginal=Boolean(resource.original);
    item.archiveRevision=resource.revision;item.cloudArchive=resource;
    if(resource.source==='push')item.source='push';
    const existing=arLocalCopy(resource);
    if(existing){if(stillHere())rdOpen(existing.id);return;}
    if(!rdInstallEdition(item,false))throw Error('本机书架保存失败，请检查剩余空间后重试。');
    // The file is already readable. Don't wait for the separate progress request.
    if(rdNotice===loading)rdPushNotice('');
    if(current==='home')rdUpdateHome();
    await window.rsRestore?.(item);
    if(session!==acSession || !arOnline())return;
    if(stillHere())rdOpen(item.id);
    else if(current==='home')rdUpdateHome(true);
  }catch(error){
    if(session===acSession && (current===origin || current==='home')){
      if(status?.isConnected)status.textContent=error.message;
      else rdPushNotice(error.message);
    }
  }finally{
    if(session===acSession){
      arRestoring='';
      const list=current==='cloudShelf' && document.getElementById('cloud-list');
      if(list)list.innerHTML=arShelfItems.map(arShelfRow).join('');
      if(rdNotice===loading)rdPushNotice('');
    }
  }
}
function rdPushNotice(message){
  rdNotice=message;
  const target=document.getElementById('rd-shelf-notice');
  if(target){target.textContent=message;target.hidden=!message;}
}

// Keep the complete list of assigned files under the same atomic, per-account
// shelf index as locally readable copies. Only opening a book consumes file data.
function arPushAllowed(){
  return arOnline() && !document.hidden && !rdReadFault &&
    (navigator.onLine!==false || acBase.startsWith('http://127.0.0.1:')) &&
    (['home','shelfSearch','shelfManage','cloudShelf','me'].includes(current) || rdState().dismissPushes?.length);
}
function arPushOnPage(){
  if(!arPushAllowed() || arPushRun || arPushTimer)return;
  arPushTimer=setTimeout(()=>{arPushTimer=0;arSyncPushes();},Math.max(0,arPushNext-Date.now()));
}
function arPushSoon(){
  clearTimeout(arPushTimer);arPushTimer=0;arPushNext=0;
  arPushOnPage();
}
function arSyncPushes(){
  if(!arPushAllowed())return;
  if(arPushRun)return arPushRun.done;
  clearTimeout(arPushTimer);arPushTimer=0;
  const run=arPushRun={};
  run.done=arPullPushes(run);
  return run.done;
}
async function arPullPushes(run){
  const session=acSession;
  const active=()=>run===arPushRun && session===acSession && arOnline();
  arPushNext=Date.now()+30000;
  try{
    const pending=[...(rdState().dismissPushes||[])];
    for(const id of pending){
      try{
        await acApi('library/pushes/'+encodeURIComponent(id)+'/dismiss',{},session);
      }catch(error){
        // A restored server may never have seen this ID. Reconcile absence
        // against a complete, supported feed before forgetting the removal.
        if(error.status!==404)throw error;
      }
      if(!active())return;
    }
    const rows=[],ids=new Set();let total;
    for(let page=1;;page++){
      const data=await acApi('library/pushes?page='+page,undefined,session);
      if(!active())return;
      if(!Array.isArray(data.items) || data.page!==page || !Number.isSafeInteger(data.pageSize) ||
          data.pageSize<1 || !Number.isSafeInteger(data.total) || (total!==undefined && total!==data.total))return;
      total=data.total;
      for(const row of data.items){
        if(row.source!=='push' || !/^[a-zA-Z0-9_-]{1,128}$/.test(row.id) || !/^[a-f0-9]{64}$/.test(row.digest) ||
            row.cloudKey!==row.digest || !['txt','epub'].includes(row.format) || ids.has(row.id))return;
        rows.push(row);ids.add(row.id);
      }
      if(rows.length>=total || !data.items.length)break;
    }
    if(rows.length!==total || ['reader','nightReader','toc','bookmarks','readSettings','bookSearch','notebook','noteEdit'].includes(current))return;
    const state=rdState();
    const previous=state.pushes||[],removed=state.dismissPushes||[];
    const pushes=rows.filter(r=>!removed.includes(r.id));
    const books=state.books.filter(b=>b.source!=='push'||ids.has(b.cloudArchive?.id));
    const changed=JSON.stringify(previous)!==JSON.stringify(pushes)||books.length!==state.books.length;
    const remaining=removed.filter(id=>!pending.includes(id) || ids.has(id));
    const acknowledged=remaining.length!==removed.length;
    if(!changed && !acknowledged)return true;
    const oldBooks=state.books;
    state.books=books;state.pushes=pushes;state.dismissPushes=remaining;
    if(!rdSave()){
      state.books=oldBooks;state.pushes=previous;state.dismissPushes=removed;return;
    }
    for(const book of oldBooks){
      if(book.source==='push' && !ids.has(book.cloudArchive?.id))rdFreeIfUnused(book.id);
    }
    if(changed){
      if(current==='home')rdUpdateHome();
      else if(['me','shelfManage'].includes(current))go(current);
      else if(current==='shelfSearch')document.getElementById('rdHits').innerHTML=rdShelfHits();
    }
    if(current==='cloudShelf')arLoadShelf();
    return true;
  }catch(error){
    // Older installations may not have the catalog route yet; the local
    // shelf and imports stay usable, and offline dismissals remain queued.
    if(active() && error.status===404)arPushNext=Date.now()+300000;
  }finally{
    if(active()){
      arPushRun=null;
      if((rdState().dismissPushes||[]).length && !arPushNext)arPushNext=Date.now()+30000;
      arPushOnPage();
    }
  }
}
window.addEventListener('online',arPushSoon);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)arPushSoon();});
