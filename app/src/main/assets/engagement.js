'use strict';
function wkMeasure(kind,amount=1,source='',edition) {
  if (!acBase || !acSessionActive()) return;
  try {
    const key=acLocalKey('auth.outbox'), entries=acRead(key,[]);
    const version=Android.versionCode();
    entries.push({path:'engagement',body:{event:acRandom(16),kind,amount,source,version,...(edition?{edition}:{}),at:new Date().toISOString()}});
    if(kind==='client_open'){
      const previous=acRead(acLocalKey('engagement.version'),null);
      if(Number.isInteger(previous) && previous<version)
        entries.push({path:'engagement',body:{event:acRandom(16),kind:'upgrade_seen',source:'',amount:1,version,at:new Date().toISOString()}});
      acStore(acLocalKey('engagement.version'),version);
    }
    acStore(key,acTrimUsage(entries));
    acScheduleFlush(100);
  } catch { /* Local storage may be full. Reading still works. */ }
}

let wkReadingStart=null, wkReadingTimer, wkReadingOwner, wkReadingRemainder=0;
function wkReadingPage(id) {
  clearTimeout(wkReadingTimer);
  if(acSession!==wkReadingOwner)wkReadingRemainder=0;
  if(wkReadingStart!==null && acSession===wkReadingOwner){
    const elapsed=wkReadingRemainder+Math.min(60000,performance.now()-wkReadingStart);
    const seconds=Math.floor(elapsed/1000);
    wkReadingRemainder=elapsed%1000;
    if(seconds>0){window.wkLogTime?.(seconds);wkMeasure('read_seconds',seconds);}
  }
  wkReadingStart=null;
  if(!document.hidden && ['reader','nightReader','preview'].includes(id) && acSessionActive()){
    wkReadingOwner=acSession;
    wkReadingStart=performance.now();
    wkReadingTimer=setTimeout(()=>wkReadingPage(current),60000);
  }
}
document.addEventListener('visibilitychange',()=>wkReadingPage(current));

async function wkReadNotice(el){
  if(!el.open || el.querySelector('summary small').textContent==='已读')return;
  const session=acSession;
  try {
    await acApi('inbox/'+Number(el.dataset.id)+'/read?version='+Android.versionCode(),{},session);
    if(el.isConnected && session===acSession)el.querySelector('summary small').textContent='已读';
  } catch(e){if(el.isConnected)acMessage(e.message);}
}

pages.myTickets=()=>topbar('我的反馈与申诉','feedback')+'<main class="pagebody ac-auth"><div id="wk-tickets">正在读取…</div>'+acAlert()+'</main>';
async function wkLoadTickets(){
  const box=document.getElementById('wk-tickets'), session=acSession;
  try {
    const {items}=await acApi('my-tickets',undefined,session);
    if(!box.isConnected || session!==acSession)return;
    box.innerHTML=items.map(t=>'<details class="ac-notice"><summary>'+acEsc(t.type)+' · '+acEsc(t.state)+'</summary><small>'+acEsc(new Date(t.date).toLocaleString('zh-CN'))+'</small><p>'+acEsc(t.content)+'</p>'+
      t.replies.map(r=>'<p><strong>'+(r.side==='staff'?'客服回复':'我的补充')+'</strong><br>'+acEsc(r.body)+'</p>').join('')+
      '<form data-ticket="'+acEsc(t.id)+'" onsubmit="event.preventDefault();wkReplyTicket(this)"><label class="ac-field">补充说明<textarea class="ac-textarea" name="reply" required maxlength="500"></textarea></label><button class="secondary" type="submit">提交补充</button></form></details>').join('')||'<p>暂无反馈记录</p>';
  } catch(e){if(box.isConnected)box.textContent=e.message;}
}
function wkReplyTicket(form){
  return acSubmit(form,async()=>{
    const body=form.elements.reply.value.trim();
    if(!body)throw Error('请填写补充说明。');
    await acApi('my-tickets/'+encodeURIComponent(form.dataset.ticket)+'/reply',{body},acSession);
    if(form.isConnected)await wkLoadTickets();
  });
}

function wkSyncOk(){
  try{acStore(acLocalKey('diag.sync'),new Date().toISOString());}catch{}
}
function wkRecordFault(path,status){
  const area=path.split('/')[0].split('?')[0];
  if(!['reading-state','drafts','resources','ai','social','inbox'].includes(area))return;
  try{acStore(acLocalKey('diag.error'),area+' '+Number(status));}catch{}
}
function wkDiagnosticConsent(){
  const agent=navigator.userAgent||'';
  const d={version:Android.versionCode?.()||0,online:navigator.onLine!==false,android:agent.match(/Android ([0-9.]+)/)?.[1]||'',webview:agent.match(/Chrome\/([0-9.]+)/)?.[1]||'',
    reference:acRandom(8),lastSync:acRead(acLocalKey('diag.sync'),null),error:acRead(acLocalKey('diag.error'),'')};
  return '<details class="ac-notice"><summary>预览诊断信息</summary><p>'+acEsc('诊断编号 '+d.reference+'\n版本码 '+d.version+' · Android '+(d.android||'未知')+' · WebView '+(d.webview||'未知')+'\n网络 '+(d.online?'在线':'离线')+' · 错误 '+(d.error||'无记录')+'\n最近阅读同步 '+(d.lastSync?new Date(d.lastSync).toLocaleString('zh-CN'):'无记录'))+'</p></details><label class="ac-delete-ack"><input type="checkbox" name="diag" data-snapshot="'+acEsc(JSON.stringify(d))+'">随反馈附上诊断信息</label>';
}
