// Only the signed-in owner's current imported editions appear in this list.
let arShelfPage=1, arShelfSequence=0, arShelfItems=[], arRestoring='';
window.arResetShelf=function(){
  arShelfPage=1;arShelfSequence++;arShelfItems=[];arRestoring='';
};
pages.cloudShelf=()=>topbar('云端藏书','home')+
  '<main class="rdPad"><p id="cloud-status" class="rdSmallNotice" role="status">正在读取藏书…</p>'+
  '<div id="cloud-list" class="rdList"></div><div id="cloud-pages"></div></main>';

function arLocalCopy(resource){
  const books=rdState().books;
  return books.find(b=>(b.id===resource.digest || (b.cloudKey||b.id)===resource.cloudKey)
    && (!resource.original || b.hasOriginal));
}
function arShelfRow(resource,index){
  const local=arLocalCopy(resource);
  const detail=[resource.author,resource.original?resource.format.toUpperCase():'TXT 文字副本',rdBytes(resource.size)].filter(Boolean).join(' · ');
  const action=local?'打开':resource.id===arRestoring?'正在取回…':'取回';
  return '<button class="rdChoice" '+(arRestoring?'disabled':'')+' onclick="arShelfSelect('+index+')">'+
    '<span class="rdChoiceIcon">'+ic('book-open',20)+'</span><span class="rdChoiceText"><b>'+rdEsc(resource.title)+'</b>'+
    '<small>'+rdEsc(detail)+'</small></span><span>'+action+'</span></button>';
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
    arShelfPage=result.page;arShelfItems=result.items;
    status.textContent=result.total?'共 '+result.total+' 本':'还没有已归档的导入书。';
    list.innerHTML=result.items.map(arShelfRow).join('');
    if(result.page>1)paging.innerHTML='<button class="secondary rdWide" onclick="arLoadShelf('+(result.page-1)+')">上一页</button>';
    if(result.page*result.pageSize<result.total)paging.innerHTML+='<button class="secondary rdWide" onclick="arLoadShelf('+(result.page+1)+')">下一页</button>';
  }catch(error){
    if(serial!==arShelfSequence || acSession!==session || !status.isConnected)return;
    status.textContent=error.status===404?'当前服务暂不支持取回藏书。':error.message;
    paging.innerHTML='<button class="secondary rdWide" onclick="arLoadShelf('+page+')">重新加载</button>';
  }
}
async function arShelfSelect(index){
  const resource=arShelfItems[index],session=acSession;
  if(!resource || arRestoring)return;
  const local=arLocalCopy(resource);
  if(local){rdOpen(local.id);return;}
  arRestoring=resource.id;
  document.getElementById('cloud-list').innerHTML=arShelfItems.map(arShelfRow).join('');
  const status=document.getElementById('cloud-status');
  status.textContent='正在取回《'+resource.title+'》…';
  try{
    const info=rdParseResult(await arNative('download',{id:resource.id,mode:'cloud',size:resource.size,
      filename:resource.filename,format:resource.format,digest:resource.digest,encoding:resource.encoding||''}));
    if(session!==acSession || !arOnline())return;
    const item=rdShelfItem(info);
    item.title=resource.title;item.author=resource.author||item.author;
    item.cloudKey=resource.cloudKey;item.hasOriginal=Boolean(resource.original);
    item.archiveRevision=resource.revision;item.cloudArchive=resource;
    if(!rdInstallEdition(item,false))throw Error('本机书架保存失败，请检查剩余空间后重试。');
    await window.rsRestore?.(item);
    if(session===acSession && current==='cloudShelf' && status.isConnected)rdOpen(item.id);
  }catch(error){
    if(session===acSession && current==='cloudShelf'){
      const message=document.getElementById('cloud-status');
      if(message)message.textContent=error.message;
    }
  }finally{
    if(session===acSession){
      arRestoring='';
      const list=current==='cloudShelf' && document.getElementById('cloud-list');
      if(list)list.innerHTML=arShelfItems.map(arShelfRow).join('');
    }
  }
}
