'use strict';

async function rdRefreshShelf(){
  // In-memory state includes live downloads and unsent local changes.
  rdUpdateHome();
  if(rdReadFault)return '书架读取失败';
  if(!acBase)return '书架已刷新';
  if(navigator.onLine===false && !acBase.startsWith('http://127.0.0.1:'))return '当前离线，已刷新本机书架';
  const results=await Promise.all([arSyncPushes(),rsFlush()]);
  return results.every(Boolean)?'书架已刷新':'同步未完成，请稍后重试';
}

function rdBindShelfPull(home){
  if(!home)return;
  const bar=home.querySelector('.rdPull');
  const threshold=80;
  let start=null,dragging=false,ready=false,busy=false,hideTimer;
  function show(state,label,icon){
    if(bar.dataset.state===state)return;
    bar.dataset.state=state;
    bar.innerHTML='<span>'+ic(icon,16)+label+'</span>';
  }
  function reset(){
    start=null;dragging=ready=false;
    bar.style.height='0px';
    bar.removeAttribute('data-state');
    bar.textContent='';
  }
  home.addEventListener('touchstart',event=>{
    if(busy)return;
    clearTimeout(hideTimer);
    reset();
    if(home.scrollTop>0 || event.touches.length!==1)return;
    const touch=event.touches[0];
    start={x:touch.clientX,y:touch.clientY};
  },{passive:true});
  home.addEventListener('touchmove',event=>{
    if(!start)return;
    if(event.touches.length!==1 || home.scrollTop>0 || !event.cancelable)return reset();
    const touch=event.touches[0];
    const dy=touch.clientY-start.y,dx=Math.abs(touch.clientX-start.x);
    if(!dragging){
      if(Math.max(Math.abs(dy),dx)<6)return;
      if(dy<=dx)return reset();
      dragging=true;
    }
    event.preventDefault();
    ready=dy>=threshold;
    show(ready?'ready':'pull',ready?'松开刷新':'下拉刷新','arrow-down');
    bar.style.height=Math.max(0,Math.min(68,dy*.6))+'px';
  },{passive:false});
  home.addEventListener('touchcancel',()=>{if(start)reset();},{passive:true});
  home.addEventListener('touchend',async()=>{
    if(!start)return;
    if(!ready)return reset();
    start=null;busy=true;
    const session=acSession;
    show('loading','正在刷新…','refresh-cw');
    bar.style.height='44px';
    let message;
    try{
      [message]=await Promise.all([rdRefreshShelf(),new Promise(resolve=>setTimeout(resolve,320))]);
    }catch(_){message='刷新失败，请稍后重试';}
    busy=false;
    if(!home.isConnected || session!==acSession)return reset();
    show('done',message,message==='书架已刷新'?'check':'refresh-cw');
    hideTimer=setTimeout(reset,800);
  },{passive:true});
}
