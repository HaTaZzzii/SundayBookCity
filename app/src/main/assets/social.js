'use strict';

// All drafts and conversation views belong to the current signed-in session.
const soEmptyList=()=>({friends:[],incoming:[],outgoing:[]});
let soDirectory=soEmptyList(), soLoaded=false, soShareChoice=null, soPeer=null, soFeed=[], soOlder=false;
let soView='all', soFilter='',soChatBack='friends';
let soPeerEpoch=0, soGeneration=0, soTimer=0, soReadThrough=0, soReading=false, soLastFetched=null;
let soDirectorySerial=0;
let soDrafts=new Map(), soRequestBusy=false, soQuery='', soResult, soSearchSerial=0;
const soNode=id=>document.getElementById('so-'+id);
const soPath=()=> 'social/chats/'+encodeURIComponent(soPeer.id);
const soError=e=>e?.message||'暂时无法连接，请重试。';

function soSwitchUser(){
  soView='all';soFilter='';soChatBack='friends';
  soResetCovers();
  clearTimeout(soTimer);
  soGeneration++; soPeerEpoch++; soSearchSerial++;
  soDirectory=soEmptyList();soLoaded=false;soShareChoice=null;soPeer=null;soFeed=[];soOlder=false;soReadThrough=0;soReading=false;soLastFetched=null;
  soDrafts=new Map();soRequestBusy=false;soQuery='';soResult=undefined;
}
function soDraft(id=soPeer.id){
  if(!soDrafts.has(id))soDrafts.set(id,{text:'',file:null,retry:null,busy:false});
  return soDrafts.get(id);
}
function soNote(text,kind='notice'){
  const el=soNode(kind);
  if(el){el.textContent=text;el.hidden=!text;}
}
function soButton(icon,label,action){
  return '<button type="button" class="soIcon" aria-label="'+label+'" title="'+label+'" onclick="'+action+'">'+ic(icon,20)+'</button>';
}
function soIdentity(user,note=''){
  return pfAvatar(user,'soAvatar')+'<div class="soIdentity"><strong>'+acEsc(pfDisplayName(user))+
    '</strong><small>账户名 · '+acEsc(user.name)+'</small>'+(note?'<small>'+acEsc(note)+'</small>':'')+'</div>';
}
function soRecipient(user){
  const display=pfDisplayName(user);
  return acEsc(display===user.name ? user.name : display+'（'+user.name+'）');
}
function soChatIdentity(){
  return pfAvatar(soPeer,'soAvatar')+'<span class="soChatName">'+acEsc(pfDisplayName(soPeer))+'</span>';
}
function soDate(iso){
  const at=new Date(iso);
  if(!Number.isFinite(+at))return '';
  const clock=String(at.getHours()).padStart(2,'0')+':'+String(at.getMinutes()).padStart(2,'0');
  return at.toDateString()===new Date().toDateString()?clock:(at.getMonth()+1)+'月'+at.getDate()+'日 '+clock;
}
function soBadge(){
  const count=soDirectory.incoming.length+soDirectory.friends.reduce((sum,f)=>sum+(f.unread||0),0);
  const badge=document.querySelector('.soTabCount');
  if(badge){badge.hidden=!count;badge.textContent=count>99?'99+':String(count);badge.setAttribute('aria-label',count+' 条待处理');}
}
const soStatus='<p id="so-notice" class="soNotice" role="status" hidden></p>';

function soFriends(){
  const selection=typeof wkOpenSelection==='function'?`<button type="button" class="soClub" onclick="wkOpenSelection()">
    <small>一起读</small><strong>周末共读</strong>
    <span>查看共读书单 ${ic('arrow-right',15)}</span>
  </button>`:'';
  const contactActions=acBase?`
      <button type="button" class="soContacts" onclick="soOpenContacts()">${ic('user-round',17)}我的好友</button>
      <button type="button" class="soAdd" aria-label="添加好友" onclick="soStartSearch()">${ic('plus',23)}</button>`:'';
  const unavailable=`<section class="soEmpty">${ic('messages-square',30)}<h2>好友需要联网账号</h2>
      <p>在联网版登录后，可以按账户名添加好友、聊天和交换书籍。</p></section>`;
  return `<main class="soPage soInbox">
    <header class="soMainHead"><h1>好友</h1>${contactActions}</header>
    ${selection}
    ${acBase?soStatus+'<div id="so-directory">'+soRows()+'</div>':unavailable}
    </main>${tabs('friends')}`;
}
function soSelectView(view) {
  soView = view;
  soPaintDirectory();
  soNode('directory')?.querySelector?.('[aria-pressed=true]')?.focus({preventScroll:true});
}
function soDraftPreview(id) {
  const draft = soDrafts.get(id);
  if (!draft || draft.busy) return '';
  return draft.text.trim() || draft.file?.title || draft.file?.filename || '';
}
function soLastLine(m) {
  if (m?.text) return m.text;
  if (!m?.resource) return '';
  return /^(epub|txt)$/i.test(m.resource.format) ? '[书籍] '+soBookTitle(m.resource) : '[文件] '+(m.resource.title||m.resource.filename);
}
function soConversationList(friends) {
  const all = friends.filter(f=>f.lastMessage || soDraftPreview(f.id));
  const views = {
    all:['聊天',all],
    unread:['未读',all.filter(f=>f.unread)],
    drafts:['草稿',all.filter(f=>soDraftPreview(f.id))]
  };
  const filters = Object.entries(views).map(([key,[name,rows]])=>
    `<button aria-pressed="${soView===key}" type="button" onclick="soSelectView('${key}')">${name}${rows.length ? `<small>${rows.length}</small>` : ''}</button>`
  ).join('');
  const rows = views[soView][1].map(f=>{
    const m=f.lastMessage, draft=soDraftPreview(f.id);
    return `<button class="soPerson soFriend" data-peer="${acEsc(f.id)}" onclick="soOpenRow(this)">
      ${pfAvatar(f,'soAvatar')}<span class="soInfo"><strong>${acEsc(pfDisplayName(f))}${pfDisplayName(f)!==f.name?' <span>@'+acEsc(f.name)+'</span>':''}</strong>
      <small>${draft?'<em>草稿</em> ':''}${acEsc(draft||soLastLine(m))}</small></span>
      <span class="soMeta">${m?'<time>'+acEsc(soDate(m.created))+'</time>':''}${f.unread?'<b aria-label="'+Number(f.unread)+' 条未读">'+(f.unread>99?'99+':Number(f.unread))+'</b>':''}</span></button>`;
  }).join('');
  let empty = friends.length ? '<div class="soEmpty">'+ic('message-square',30)+'<h3>还没有聊天</h3><button class="secondary" onclick="soOpenContacts()">选择好友聊天</button></div>' : soNoFriends();
  if (soView==='unread') empty='<div class="soEmpty">'+ic('circle-check',30)+'<h3>消息都看过了</h3></div>';
  if (soView==='drafts') empty='<div class="soEmpty">'+ic('notebook-pen',30)+'<h3>没有待发消息</h3></div>';
  return `<section><div class="soViewTabs" role="group" aria-label="会话筛选">${filters}</div>
    ${soView==='drafts'?'<p class="soMuted">未发出的内容仅保留到退出账号或关闭应用。</p>':''}${rows||empty}</section>`;
}
function soOpenContacts(){
  soFilter='';
  go('friendList');
}
function soContacts(){
  return topbar('我的好友','friends')+`<main class="soPage soContactPage">
    <label class="soField">${ic('search',18)}<input type="search" aria-label="搜索好友" placeholder="搜索昵称或账户名" value="${acEsc(soFilter)}" oninput="soFilter=this.value;soPaintDirectory()"></label>
    ${soStatus}<div id="so-directory">${soContactRows()}</div></main>`;
}
function soContactRows(){
  if(!soLoaded)return '<p class="soMuted">正在读取好友列表…</p>';
  const query=soFilter.trim().toLowerCase().replace(/^@/,'');
  const matches=soDirectory.friends.filter(f=>[pfDisplayName(f),f.name].some(value=>value.toLowerCase().includes(query)))
    .sort((a,b)=>pfDisplayName(a).localeCompare(pfDisplayName(b),'zh-CN')||a.name.localeCompare(b.name));
  const blocked=(soDirectory.blocked||[]).filter(f=>!query || (f.name+' '+pfDisplayName(f)).toLowerCase().includes(query));
  const blockList=blocked.length?'<h2>已屏蔽</h2>'+blocked.map(f=>'<button class="soPerson" data-id="'+acEsc(f.id)+'" onclick="soUnblock(this)">'+acEsc(pfDisplayName(f))+' · 取消屏蔽</button>').join(''):'';
  if(!matches.length && blockList)return blockList;
  if(!matches.length)return query?'<p class="soQuiet">没有找到匹配的好友</p>':soNoFriends();
  return '<div class="soContactCount">'+(query?'找到 ':'共 ')+matches.length+' 位好友</div>'+matches.map(f=>
    `<button type="button" class="soPerson soContact" data-peer="${acEsc(f.id)}" onclick="soOpenRow(this)">
      ${pfAvatar(f,'soAvatar')}<span class="soInfo"><strong>${acEsc(pfDisplayName(f))}</strong><small>@${acEsc(f.name)}</small></span>
      ${ic('message-square',18)}</button>`).join('')+blockList;
}
function soNoFriends(){
  return `<div class="soEmpty">${ic('user-round',30)}<h3>还没有好友</h3><p>用账户名找到朋友，聊聊刚读完的书。</p><button class="secondary" onclick="soStartSearch()">添加好友</button></div>`;
}
function soPaintDirectory(){
  const box=soNode('directory');
  if(!box || !['friends','friendList'].includes(current))return;
  box.innerHTML=current==='friendList'?soContactRows():soRows();
  pfHydrate(box);
}

function soRows(){
  if(!soLoaded)return '<p class="soMuted">正在读取好友列表…</p>';
  const {incoming,outgoing,friends}=soDirectory;
  const requests=incoming.map(u=>'<article class="soPerson">'+soIdentity(u,'申请加你为好友')+'<button class="soPlain" data-id="'+acEsc(u.requestId)+'" onclick="soReportRequest(this)">举报</button><button class="soPlain" data-id="'+acEsc(u.requestId)+'" onclick="soDecide(this, false)">拒绝</button><button class="soPill" data-id="'+acEsc(u.requestId)+'" onclick="soDecide(this, true)">同意</button></article>');
  for(const u of outgoing)requests.push('<article class="soPerson">'+soIdentity(u)+'<small>等待对方同意</small></article>');
  for(const u of soDirectory.expired||[])requests.push('<article class="soPerson">'+soIdentity(u)+'<small>已过期</small><button class="soPill" data-id="'+acEsc(u.id)+'" onclick="soReapply(this)">重新申请</button></article>');
  return (requests.length?'<section class="soRequests"><h2>好友申请 <small>7 天内有效</small></h2>'+requests.join('')+'</section>':'') + soConversationList(friends);
}
async function soLoadDirectory(generation){
  const serial=++soDirectorySerial;
  const next=await acApi('social/friends',undefined,acSession);
  if(generation!==soGeneration||serial!==soDirectorySerial)return;
  soDirectory=next;soLoaded=true;soBadge();
  soPaintDirectory();
  if(['friends','friendList'].includes(current))soNote('');
}
function soStartSearch(){
  soSearchSerial++;soQuery='';soResult=undefined;go('friendSearch');
}
function soSearchPage(){
  return topbar('添加好友','friends')+'<main class="soPage soSearch"><div class="soHeroIcon">'+ic('user-round',26)+'</div><form onsubmit="event.preventDefault();soFind(this)"><label for="so-query">对方的账户名</label><div class="soField">'+ic('search',20)+'<input id="so-query" name="account" required maxlength="24" value="'+acEsc(soQuery)+'" oninput="soEditQuery(this.value)" placeholder="输入完整账户名" autocapitalize="none" spellcheck="false" autocomplete="off" enterkeyhint="search"><button class="soPill">搜索</button></div></form><p class="soMuted">搜索完整账户名，核对头像和昵称后再发送申请。好友申请 7 天内有效。</p>'+soStatus+'<section id="so-result">'+soFound()+'</section></main>';
}
function soEditQuery(value){
  soSearchSerial++;soQuery=value;soResult=undefined;
  soNode('result').innerHTML='';soNote('');
}
function soFound(){
  if(soResult===undefined)return '';
  if(!soResult)return '<div class="soEmpty"><h3>没有找到这个账号</h3><p>请核对字母、数字和下划线，再试一次。</p></div>';
  const u=soResult;
  const controls={self:'<small>我自己</small>',outgoing:'<small>等待同意</small>',friend:'<button class="soPill" onclick="soOpen(soResult)">发消息</button>',incoming:'<button class="soPill" data-id="'+acEsc(u.requestId)+'" onclick="soDecide(this, true)">同意申请</button>',none:'<button class="soPill" data-id="'+acEsc(u.id)+'" onclick="soRequest(this)">'+(u.expired?'重新申请':'加好友')+'</button>'};
  return '<h2>搜索结果</h2><article class="soPerson">'+soIdentity(u)+(controls[u.relation]||'')+'</article>';
}
async function soFind(form){
  const query=form.elements.account.value.trim().toLowerCase(),generation=soGeneration,serial=++soSearchSerial;
  soQuery=query;soResult=undefined;soNode('result').innerHTML='';soNote('');
  if(!/^[a-z0-9_]{4,24}$/.test(query)){soNote('请输入 4–24 位字母、数字或下划线。');return;}
  soNote('正在查找…');
  try{
    const data=await acApi('social/search?account='+encodeURIComponent(query),undefined,acSession);
    if(generation!==soGeneration||serial!==soSearchSerial || current!=='friendSearch' ||
        form.elements.account.value.trim().toLowerCase()!==query)return;
    const box=soNode('result');soResult=data.user;box.innerHTML=soFound();pfHydrate(box);soNote('');
  }catch(e){if(generation===soGeneration && serial===soSearchSerial)soNote(soError(e));}
}
async function soRelationship(path,body,button){
  if(soRequestBusy)return;
  const generation=soGeneration,session=acSession,serial=soSearchSerial;
  soRequestBusy=true;button.disabled=true;
  try{
    await acApi(path,body,session);
    if(generation!==soGeneration)return;
    await soLoadDirectory(generation);
    if(generation===soGeneration && serial===soSearchSerial && current==='friendSearch')await soFind(soNode('query').form);
  }catch(e){
    if(generation!==soGeneration)return;
    if(e.status===409){
      if(current==='friends')await soLoadDirectory(generation).catch(()=>{});
      if(current==='friendSearch' && serial===soSearchSerial)await soFind(soNode('query').form);
    }
    if(generation===soGeneration)soNote(soError(e));
  }
  finally{if(session===acSession)soRequestBusy=false;button.disabled=false;}
}
function soRequest(button){
  if(!soResult || soResult.relation!=='none' || soResult.id!==button.dataset.id ||
      soNode('query').value.trim().toLowerCase()!==soQuery)return;
  return soRelationship('social/requests',{userId:soResult.id},button);
}
function soReapply(button){
  const id=button.dataset.id;
  if(!soDirectory.expired?.some(user=>user.id===id))return;
  return soRelationship('social/requests',{userId:id},button);
}
function soDecide(button,accept){return soRelationship('social/requests/'+encodeURIComponent(button.dataset.id)+(accept?'/accept':'/decline'),{},button);}
function soOpenRow(button){
  const peer=soDirectory.friends.find(f=>f.id===button.dataset.peer);if(peer)soOpen(peer);
}
function soPeerProfile({id,name,displayName,avatarVersion}){
  return {id,name,displayName:displayName||name,avatarVersion:avatarVersion||''};
}
function soOpen(peer){
  soChatBack=current==='friendList'?'friendList':'friends';
  soResetCovers();
  soPeerEpoch++;soShareChoice=null;soPeer=soPeerProfile(peer);soFeed=[];soOlder=false;soReadThrough=0;soReading=false;soLastFetched=null;
  go('friendChat');
}
window.soActiveConversation=()=>soPeer&&['friendChat','friendShare'].includes(current)?{...soPeer,text:soDraft().text}:null;
window.soRestoreConversation=peer=>{
  if(!peer?.id||!peer.name||!acSessionActive()||!acBase)return;
  const draft=soDraft(peer.id);
  if(typeof peer.text==='string' && !draft.text)draft.text=peer.text.slice(0,2000);
  soOpen(peer);
};
window.soRecoveredFile=(resource,peer)=>{
  if(!resource||!peer?.id||!acSessionActive())return;
  const draft=soDraft(peer.id);
  draft.file=resource;draft.retry=null;
  if(soPeer?.id===peer.id && current==='friendChat')soPaintDraft();
};
// Only search this conversation's loaded messages. Load another page on demand
// through the regular chat endpoint without ever sending the query.
function soSearchDialog() {
  return `<dialog id="so-find" aria-labelledby="so-find-title" onclose="soCheckRead()">
    <header><h2 id="so-find-title">查找聊天记录</h2>${soButton('listenClose','关闭查找',"soNode('find').close()")}</header>
    <label class="soField">${ic('search',18)}<input autofocus type="search" id="so-find-query" aria-label="搜索聊天记录" maxlength="100"
      placeholder="消息、书名、作者或文件名" autocomplete="off" oninput="soSearchFeed()"></label>
    <div class="soViewTabs" role="group" aria-label="消息类型">${[['all','全部'],['books','书籍'],['files','其他文件']].map(([scope,title]) =>
      `<button type="button" data-scope="${scope}" onclick="soSearchFeed('${scope}')">${title}</button>`).join('')}</div>
    <p id="so-find-count" class="soMuted" role="status"></p>
    <div id="so-found"></div>
    <button type="button" id="so-earlier" class="secondary" onclick="soSearchOlder(this)">载入更早的消息</button>
  </dialog>`;
}
function soFindChat() {
  const dialog=soNode('find');
  if (!dialog || dialog.open || current!=='friendChat') return;
  dialog.measured=false;
  soSearchFeed('all');
  dialog.showModal();
}
function soSearchFeed(scope,more=false) {
  const dialog=soNode('find'), box=soNode('found');
  if (!dialog || !box || current!=='friendChat') return;
  if (scope) dialog.scope=scope;
  for (const button of dialog.querySelectorAll('[data-scope]')) button.setAttribute('aria-pressed', String(dialog.scope===button.dataset.scope));
  const key=soNode('find-query').value.trim().toLowerCase();
  if (dialog.open && !dialog.measured && (key || dialog.scope!=='all')) {
    window.wkMeasure?.('chat_search');
    dialog.measured=true;
  }
  const matches = [];
  for (let i=soFeed.length-1;i>=0;i--) {
    const m=soFeed[i], f=m.resource;
    const book=!!f && /^(epub|txt)$/i.test(f.format);
    if ((dialog.scope==='books' && !book) || (dialog.scope==='files' && (!f || book))) continue;
    const parts=[m.text,f?.title,f?.author,f?.filename].filter(Boolean);
    const line=key ? parts.find(t=>t.toLowerCase().includes(key)) : f ? (f.title||f.filename||m.text) : m.text;
    if (!line) continue;
    const at=key ? line.toLowerCase().indexOf(key) : 0;
    const from=Math.max(0,at-20);
    const snippet=(from?'…':'')+line.slice(from,from+125)+(line.length>from+125?'…':'');
    matches.push({m,book,snippet});
  }
  if (!more) dialog.limit=50;
  soNode('find-count').textContent=`已载入 ${soFeed.length} 条消息，匹配 ${matches.length} 条`;
  box.innerHTML=matches.slice(0,dialog.limit).map(({m,book,snippet})=>
    `<button type="button" class="soSearchHit" onclick="soLocateMessage(${Number(m.id)})">
      <small>${m.senderId===acSession.id?'我':acEsc(pfDisplayName(soPeer))}　${acEsc(soDate(m.created))}</small>
      <span>${m.resource ? ic(book?'book-open':'file-text',16) : ''}${acEsc(snippet)}</span></button>`).join('')+
    (matches.length>dialog.limit?'<button type="button" class="soEarlier" onclick="soNode(\'find\').limit+=50;soSearchFeed(null,true)">查看更多结果</button>':'');
  soNode('earlier').hidden=!soOlder;
}
async function soSearchOlder(button) {
  const generation=soGeneration;
  await soLoadOlder(button);
  if (generation!==soGeneration || !button.isConnected) return;
  if (!soNode('notice').hidden) soNode('find-count').textContent=soNode('notice').textContent;
}
function soLocateMessage(id) {
  const dialog=soNode('find');
  if (current!=='friendChat' || !dialog?.open || !Number.isSafeInteger(id)) return;
  const target=soNode('stream').querySelector(`[data-message-id="${id}"]`);
  if(!target)return;
  dialog.close();
  target.scrollIntoView({block:'center',behavior:'instant'});
  target.tabIndex=-1;
  target.focus({preventScroll:true});
  target.classList.add('soLocated');
  setTimeout(()=>target.classList.remove('soLocated'),2400);
}
function soChat(){
  if(!soPeer)return soFriends();
  const title='<span id="so-chat-identity" class="soChatIdentity">'+soChatIdentity()+'</span>';
  return topbar(title,soChatBack,soButton('search','查找聊天记录','soFindChat()')+soButton('info','好友信息',"go('friendDetails')"))+`
    <main class="soChat">${soSearchDialog()}
      <div id="so-network" class="soNotice" role="status" hidden></div>
      <div class="soHistory" id="so-history" onscroll="soCheckRead()"><div id="so-stream">${soStream()}</div></div>
      ${soStatus}
      <form class="soComposer" onsubmit="event.preventDefault();soSend()">
        <div id="so-draft-file"></div>
        <div class="soComposeRow">
          <button type="button" class="soIcon" id="so-toggle" aria-label="添加附件" aria-controls="so-tray" aria-expanded="false" onclick="soTray()">${ic('plus',20)}</button>
          <textarea id="so-text" rows="1" maxlength="2000" aria-label="消息" placeholder="写消息…" onfocus="soTray(false)" oninput="soInput(this)">${acEsc(soDraft().text)}</textarea>
          <button id="so-send" type="submit" class="soPill">发送</button>
        </div>
        <div class="soTray" id="so-tray" hidden>
          <button type="button" onclick="go('friendShare')"><span>${ic('book-open',24)}</span>书架与作品</button>
          <button type="button" onclick="soPick()"><span>${ic('folder-open',24)}</span>手机文件</button>
        </div>
      </form>
      <dialog class="soLimit" id="so-limit" aria-labelledby="so-limit-title" aria-describedby="so-limit-info">
        <h2 id="so-limit-title">文件过大</h2><p id="so-limit-info">请选择不超过 32 MB 的文件。</p>
        <button type="button" class="primary" autofocus onclick="soNode('limit').close()">知道了</button>
      </dialog>
    </main>`;
}
function soTray(open=soNode('tray').hidden){
  const tray=soNode('tray'),toggle=soNode('toggle'),history=soNode('history');
  if(tray.hidden===!open)return;
  const atEnd=history.scrollHeight-history.scrollTop-history.clientHeight<70;
  tray.hidden=!open;
  toggle.setAttribute('aria-expanded',String(open));
  toggle.setAttribute('aria-label',open?'收起附件':'添加附件');
  if(atEnd)history.scrollTop=history.scrollHeight;
}
function soBack(){
  if(current!=='friendChat')return false;
  if(soNode('find')?.open){soNode('find').close();return true;}
  if(soNode('limit')?.open){soNode('limit').close();return true;}
  if(soNode('tray')?.hidden===false){soTray(false);return true;}
  return false;
}
function soFileLimit(){
  soNote('');
  const dialog=current==='friendChat' && soNode('limit');
  if(dialog?.showModal){if(!dialog.open)dialog.showModal();}
  else alert('文件过大，请选择不超过 32 MB 的文件。');
}

function soPaintDraft(){
  const target=soNode('draft-file');if(!target || current!=='friendChat')return;
  soSizeInput();
  const draft=soDraft(),file=draft.file,send=soNode('send');
  target.innerHTML=file?'<div class="soDraftFile">'+ic('file-text',17)+'<span>'+acEsc(file.title||file.filename)+'</span><button type="button" class="soPlain" onclick="soClearFile()" '+(draft.busy?'disabled':'')+'>移除</button></div>':'';
  send.disabled=draft.busy||(!draft.text.trim()&&!file);send.textContent=draft.busy?'处理中…':'发送';
}
function soClearFile(){const draft=soDraft();if(!draft.busy){draft.file=null;draft.retry=null;soNote('');soPaintDraft();}}
function soInput(el){soDraft().text=el.value;soPaintDraft();}
function soSizeInput(){
  const el=soNode('text');
  if(!el?.style)return;
  el.style.height='auto';
  el.style.height=Math.min(120,Math.max(44,el.scrollHeight+2))+'px';
}
function soSize(bytes){return bytes>=1048576?(bytes/1048576).toFixed(1)+' MB':Math.max(1,Math.ceil(bytes/1024))+' KB';}
function soOwnWork(message){return message.senderId===acSession.id && message.resource?.kind==='work';}
const soCovers=new Map();
let soCoverObserver;
function soResetCovers(){
  soCoverObserver?.disconnect();
  soCovers.clear();
}
async function soShowCover(node){
  const id=node.dataset.cover,session=acSession;
  if(!session || !node.isConnected)return;
  let task=soCovers.get(id);
  if(!task){
    task=acApi('resources/'+encodeURIComponent(id)+'/cover',undefined,session);
    if(soCovers.size>=10)soCovers.delete(soCovers.keys().next().value);
    soCovers.set(id,task);
  }
  try{
    const {image,color}=await task;
    if(session!==acSession || !node.isConnected || node.dataset.cover!==id)return;
    if(/^#[a-f0-9]{6}$/i.test(color))node.style.backgroundColor=color;
    if(typeof image!=='string'||!/^data:image\/(jpeg|png|webp);base64,/.test(image))return;
    const img=new Image();
    img.alt='';img.decoding='async';img.onload=()=>{if(node.isConnected && session===acSession)node.append(img);};
    img.src=image;
  }catch{
    if(soCovers.get(id)===task)soCovers.delete(id);
  }
}
function soHydrateCovers(){
  soCoverObserver?.disconnect();
  const nodes=soNode('stream')?.querySelectorAll?.('[data-cover]');
  if(!nodes?.length)return;
  if(typeof IntersectionObserver==='undefined'){nodes.forEach(soShowCover);return;}
  soCoverObserver ||= new IntersectionObserver(entries=>{
    for(const entry of entries)if(entry.isIntersecting){
      soCoverObserver.unobserve(entry.target);
      soShowCover(entry.target);
    }
  },{rootMargin:'100px'});
  nodes.forEach(node=>soCoverObserver.observe(node));
}
function soBookTitle(file){
  return (file.title||file.filename||'').replace(/\.(epub|txt)$/i,'').trim()||'未命名图书';
}
function soAttachment(m){
  const file=m.resource,format=String(file.format).toLowerCase();
  const book=format==='epub'||format==='txt';
  const canImport=book && !soOwnWork(m) && file.size<=(format==='txt'?16:48)*1024*1024;
  const size=acEsc(soSize(file.size));
  let info;
  if(book){
    const title=acEsc(soBookTitle(file));
    const cover=format==='epub'?' data-cover="'+acEsc(file.id)+'"':'';
    info=`<div class="soBookInfo">
      <div class="soJacket" aria-hidden="true"${cover}><span>${title}</span></div>
      <div class="soBookCopy"><strong>${title}</strong>${file.author?'<span>'+acEsc(file.author)+'</span>':''}
      <small>${format.toUpperCase()} · ${size}</small></div></div>`;
  }else{
    info='<div class="soResource">'+ic('file-text',22)+'<div><strong>'+acEsc(file.filename||file.title)+'</strong><small>'+size+'</small></div></div>';
  }
  const action=(mode,label)=>`<button type="button" data-message="${Number(m.id)}" onclick="soReceive(this,'${mode}')">${label}</button>`;
  return info+'<div class="soFileActions">'+(canImport?action('shelf','加入书架'):'')+action('save','保存文件')+'</div>';
}
function soMessage(m){
  const mine=m.senderId===acSession.id,user=mine?pfSelf():soPeer;
  const label=mine?'我':pfDisplayName(user);
  const book=m.resource && /^(epub|txt)$/i.test(m.resource.format);
  return `<article data-message-id="${Number(m.id)}" class="soMessage${mine?' soMine':''}" aria-label="${acEsc(label)}">
    ${pfAvatar(user,'soAvatar')}
    <div class="soBubble${book?' soBookCard':m.resource?' soFileCard':''}">${m.text?'<p>'+acEsc(m.text)+'</p>':''}${m.resource?soAttachment(m):''}</div>
  </article>`;
}
function soStream(){
  const earlier=soOlder?'<button class="soEarlier" onclick="soLoadOlder(this)">查看更早的消息</button>':'';
  return earlier+(soFeed.map((m,i)=>{
    const gap=i===0 || Date.parse(m.created)-Date.parse(soFeed[i-1].created)>=15*60*1000;
    const stamp=gap?'<time class="soStamp">'+acEsc(soDate(m.created))+'</time>':'';
    return stamp+soMessage(m);
  }).join('') || '<p class="soQuiet">你们可以在这里聊天、分享书籍。</p>');
}
function soMerge(messages,how){
  if(!messages.length && !['initial','older','profile'].includes(how))return;
  const el=soNode('history'),oldHeight=el?.scrollHeight||0,top=el?.scrollTop||0;
  const pinned=!el||oldHeight-top-el.clientHeight<70;
  const byId=new Map(soFeed.map(m=>[m.id,m]));
  for(const m of messages)byId.set(m.id,m);
  soFeed=[...byId.values()].sort((a,b)=>a.id-b.id);
  const stream=soNode('stream');
  if(!stream || current!=='friendChat')return;
  stream.innerHTML=soStream();
  pfHydrate();soHydrateCovers();
  if(soNode('find')?.open)soSearchFeed(null,true);
  if(how==='older')el.scrollTop=top+el.scrollHeight-oldHeight;
  else if(pinned||how==='initial'||how==='sent')el.scrollTop=el.scrollHeight;
  soCheckRead();
}
async function soCheckRead(){
  const el=soNode('history'),last=soFeed.at(-1);
  if(current!=='friendChat'||document.hidden||soNode('find')?.open||soReading||!last||last.id!==soLastFetched||last.id<=soReadThrough || !el || el.scrollHeight-el.clientHeight-el.scrollTop>70)return;
  const epoch=soPeerEpoch;
  soReading=true;
  try{
    await acApi(soPath()+'/read',{through:last.id},acSession);
    if(epoch===soPeerEpoch)soReadThrough=last.id;
  }catch{}finally{if(epoch===soPeerEpoch)soReading=false;}
}
async function soMessages(generation){
  const latest=soLastFetched;
  const result=await acApi(soPath()+'/messages'+(latest!==null?'?after='+latest:''),undefined,acSession);
  if(generation!==soGeneration)return;
  if(latest===null)soOlder=result.hasMore;
  soLastFetched=result.messages.at(-1)?.id||latest||0;
  let mode=latest!==null?'new':'initial';
  if(result.peer?.id===soPeer.id){
    const profile=soPeerProfile(result.peer);
    if(profile.displayName!==soPeer.displayName || profile.avatarVersion!==soPeer.avatarVersion){
      soPeer=profile;
      const header=soNode('chat-identity');
      if(header){header.innerHTML=soChatIdentity();pfHydrate(header);}
      if(mode==='new')mode='profile';
    }
  }
  soMerge(result.messages,mode);
  soNote('','network');soCheckRead();
  return latest!==null && result.hasMore;
}
async function soLoadOlder(button){
  if(!soFeed.length||button.disabled)return;
  button.disabled=true;
  const generation=soGeneration;
  try{
    const result=await acApi(soPath()+'/messages?before='+soFeed[0].id,undefined,acSession);
    if(generation!==soGeneration)return;
    soOlder=result.hasMore;soMerge(result.messages,'older');
  }catch(e){if(generation===soGeneration)soNote(soError(e));}
  finally{button.disabled=false;}
}
async function soUnblock(button){
  button.disabled=true;
  try{await acApi('social/friends/'+encodeURIComponent(button.dataset.id)+'/unblock',{},acSession);await soLoadDirectory(soGeneration);}
  catch(error){soNote(soError(error));}
  finally{button.disabled=false;}
}
function soReportPage(){
  const messages=soFeed.filter(m=>m.senderId!==acSession.id);
  return topbar('举报消息','friendDetails')+'<main class="soPage soReports"><h2>选择要举报的消息</h2><p class="soMuted">以下是已载入的对方消息。需要更早的记录时，可在对话中先点「查看更早的消息」。</p>'+soStatus+
    (messages.map(m=>'<button class="soPerson" data-id="'+Number(m.id)+'" onclick="soReport(this)"><time>'+acEsc(soDate(m.created))+'</time>'+acEsc((m.text||m.resource?.filename||'附件').slice(0,100))+'</button>').join('')||'<p>没有可选消息。</p>')+'</main>';
}
async function soReport(button){
  const selected=soFeed.find(m=>Number(m.id)===Number(button.dataset.id));
  if(!selected)return;
  const reason=prompt('举报这条消息？\n'+(selected.text||selected.resource?.filename||'附件').slice(0,160)+'\n请填写原因（最多 300 字）。');
  if(!reason?.trim())return;
  button.disabled=true;
  try{await acApi('report',{message:Number(button.dataset.id),reason:reason.trim()},acSession);if(button.isConnected)soNote('已提交，可在消息中心查看处理结果。');}
  catch(error){if(button.isConnected)soNote(soError(error));}
  finally{button.disabled=false;}
}
async function soBlock(){
  const peer=soPeer,epoch=soPeerEpoch;
  if(!confirm('屏蔽 '+pfDisplayName(peer)+' 并解除好友关系？'))return;
  try{
    await acApi('social/friends/'+encodeURIComponent(peer.id)+'/block',{},acSession);
    if(epoch===soPeerEpoch)soClosePeer();
  }catch(error){if(epoch===soPeerEpoch)soNote(soError(error));}
}
function soDetails(){
  if(!soPeer)return soFriends();
  return topbar('好友信息','friendChat')+'<main class="soPage soDetails"><article class="soPerson">'+soIdentity(soPeer)+'</article><p class="soMuted">解除后将关闭这段对话和聊天中的文件下载，再次添加会开启一段新对话。</p>'+soStatus+'<button type="button" class="secondary" onclick="go(\'friendReport\')">举报消息</button> <button type="button" class="secondary" onclick="soBlock()">屏蔽此人</button> <button type="button" class="secondary" id="so-unfriend" onclick="soConfirmRemoval()">解除好友关系</button><div id="so-confirm" hidden><p>确认与 '+soRecipient(soPeer)+' 解除好友关系？</p><button class="secondary" onclick="go(\'friendChat\')">取消</button> <button class="primary" onclick="soRemove(this)">确认解除</button></div></main>';
}
function soConfirmRemoval(){soNode('unfriend').hidden=true;soNode('confirm').hidden=false;}
function soClosePeer(){
  soResetCovers();
  const id=soPeer.id;
  soDirectory.friends=soDirectory.friends.filter(friend=>friend.id!==id);
  soPeerEpoch++;soPeer=null;soFeed=[];soDrafts.delete(id);go('friends');
}
async function soRemove(button){
  const epoch=soPeerEpoch;
  button.disabled=true;
  try{
    await acApi('social/friends/'+encodeURIComponent(soPeer.id)+'/remove',{},acSession);
    if(epoch===soPeerEpoch){if(current==='friendDetails'||current==='friendChat')soClosePeer();else soDrafts.delete(soPeer.id);}
  }catch(e){if(epoch===soPeerEpoch)soNote(soError(e));}
  finally{button.disabled=false;}
}
function soShares(){
  const choices=window.arShareChoices?.()||[];
  const filter=choices.length > 1 ? `<label class="soField">${ic('search',18)}<input type="search" aria-label="搜索要分享的书" placeholder="搜索书名或作者" oninput="soFilterShares(this.value)"></label><p class="soMuted" id="so-share-count" role="status"></p>` : '';
  const sections=[['import','导入的书'],['work','我的作品']].map(([kind,title])=>{
    const books=choices.filter(b=>b.kind===kind);
    return books.length?'<section><h2>'+title+'</h2>'+books.map(b=>'<button class="soPerson soFriend" data-key="'+acEsc(b.key)+'" data-kind="'+kind+'" onclick="soChoose(this)"><span class="soAvatar">'+ic(kind==='import'?'book-open':'notebook-pen',20)+'</span><span class="soInfo"><strong>'+acEsc(b.title)+'</strong><small>'+acEsc(b.author||'')+'</small></span>'+ic('chevron-right',16)+'</button>').join('')+'</section>':'';
  });
  return topbar('选择要分享的书','friendChat')+'<main class="soPage soShare">'+filter+soStatus+(sections.join('')||'<div class="soEmpty"><h3>还没有可以分享的书</h3><p>导入图书或在写作页创建作品后，就可以在这里选择。</p></div>')+'</main>';
}
function soFilterShares(query){
  const key=query.trim().toLowerCase();
  let count=0;
  for (const section of document.querySelectorAll('.soShare section')){
    let shown=0;
    for(const button of section.querySelectorAll('[data-key]')){
      button.hidden=!button.querySelector('.soInfo').textContent.toLowerCase().includes(key);
      if(!button.hidden)shown++;
    }
    section.hidden=!shown;
    count+=shown;
  }
  soNode('share-count').textContent=key?(count?'找到 '+count+' 本书':'没有匹配的书'):'';
}
async function soAttach(makeResource,fromShare){
  const draft=soDraft(),epoch=soPeerEpoch,route=current;
  if(draft.busy)return;
  draft.busy=true;soPaintDraft();soNote(fromShare?'正在准备书籍…':'正在选择文件…');
  try{
    const resource=await makeResource();
    if(epoch!==soPeerEpoch)return;
    if(resource){draft.file=resource;draft.retry=null;}
    if(current===route){
      if(resource && fromShare)go('friendChat');
      else soNote('');
    }
  }catch(e){
    if(epoch!==soPeerEpoch || current!==route)return;
    if(!fromShare && e.code==='SHARED_FILE_TOO_LARGE')soFileLimit();
    else soNote(soError(e));
  }
  finally{draft.busy=false;if(epoch===soPeerEpoch)soPaintDraft();}
}
function soChoose(button){
  soShareChoice=arShareChoices().find(b=>b.key===button.dataset.key && b.kind===button.dataset.kind);
  if(soShareChoice)go('friendShareConfirm');
}
function soShareConfirm(){
  if(!soShareChoice||!soPeer)return soShares();
  return topbar('分享这本书','friendShare')+'<main class="soPage soShareConfirm"><section><div class="soHeroIcon">'+ic('book-open',26)+'</div><h2>'+acEsc(soShareChoice.title)+'</h2><p class="soMuted">收件人 · '+soRecipient(soPeer)+'</p><p>确认后，本书的书名、作者和完整内容将保存到运营书库，运营人员可查看和下载。此操作也适用于已关闭书库同步的账号。</p><p>回到对话点「发送」后，好友才会收到这本书。</p>'+soStatus+'<button type="button" class="primary" onclick="soConfirmBook(this)">确认上传并添加</button> <button type="button" class="secondary" onclick="go(\'friendShare\')">返回选书</button></section></main>';
}
async function soConfirmBook(button){
  if(!soShareChoice||button.disabled)return;
  const {kind,key}=soShareChoice;
  button.disabled=true;
  try{await soAttach(()=>arShareBook(kind,key),true);}
  finally{button.disabled=false;}
}
function soPick(){soTray(false);return soAttach(()=>arPickFile(),false);}
async function soReceive(button,mode){
  const message=soFeed.find(m=>m.id===Number(button.dataset.message)),file=message?.resource;
  if(!file || button.disabled || (mode==='shelf' && soOwnWork(message)))return;
  button.disabled=true;
  const generation=soGeneration;soNote('正在读取文件…');
  try{
    const ok=await arReceive(file,mode,message.senderId===acSession.id?undefined:message.id);
    if(generation===soGeneration)soNote(ok && mode==='save'?'已保存到选定位置。':'');
  }catch(e){if(generation===soGeneration)soNote(soError(e));}
  finally{button.disabled=false;}
}
async function soSend(){
  const draft=soDraft(),text=draft.text.trim(),resourceId=draft.file?.id||null,epoch=soPeerEpoch;
  if(draft.busy||(!text&&!resourceId))return;
  if(!draft.retry||draft.retry.text!==text||draft.retry.resourceId!==resourceId){
    const uuid=crypto.randomUUID ? crypto.randomUUID() : acRandom(16).replace(/^(........)(....)(....)(....)(............)$/,'$1-$2-$3-$4-$5');
    draft.retry={text,resourceId,clientId:uuid};
  }
  const outbound=draft.retry;
  draft.busy=true;soPaintDraft();soNote('');
  try{
    const {message}=await acApi(soPath()+'/messages',outbound,acSession);
    if(draft.text.trim()===text)draft.text='';
    draft.file=null;draft.retry=null;
    if(epoch!==soPeerEpoch||current!=='friendChat')return;
    soNode('text').value=draft.text;soMerge([message],'sent');
  }catch(e){
    if(epoch===soPeerEpoch && current==='friendChat'){
      const next=e.status===404 && resourceId
        ? '请移除附件，再点「＋」重新选择。已输入的文字会保留。'
        : '可再次点击发送。';
      soNote(soError(e)+' '+next);
    }
  }
  finally{draft.busy=false;if(epoch===soPeerEpoch)soPaintDraft();}
}
async function soPoll(generation){
  if(generation!==soGeneration||document.hidden||!acBase||!acSessionActive())return;
  let delay=current==='friendChat'?4000:15000;
  try{
    if(current==='friendChat'){
      if(await soMessages(generation))delay=100;
    }else if(['home','studio','me','friends','friendList'].includes(current))await soLoadDirectory(generation);
    else return;
  }catch(e){
    if(generation===soGeneration){
      if(current==='friendChat' && e.status===403){soClosePeer();soNote(soError(e));}
      else if(current==='friendChat')soNote(soError(e)+' 稍后自动刷新。','network');
      else if(['friends','friendList'].includes(current)){
        soNote(soError(e)+' 稍后自动刷新。');
        if(!soLoaded)soNode('directory').innerHTML='<button class="secondary" onclick="go(current)">重新加载</button>';
      }
    }
  }finally{
    if(generation===soGeneration && !document.hidden)soTimer=setTimeout(()=>soPoll(generation),delay);
  }
}
window.soAfterRender=function(id){
  const generation=++soGeneration;clearTimeout(soTimer);soBadge();
  if(!acSessionActive()||!acBase||document.hidden)return;
  if(id==='friendChat'){
    soPaintDraft();soHydrateCovers();
    const history=soNode('history');
    if (history && !history.opened) {
      history.opened=true;
      history.scrollTop=history.scrollHeight;
    }
  }
  else soCoverObserver?.disconnect();
  if(['home','me','studio','friends','friendList','friendChat'].includes(id))soTimer=setTimeout(()=>soPoll(generation),id==='friends'||id==='friendList'||id==='friendChat'?0:700);
};
document.addEventListener('visibilitychange',()=>{if(document.hidden)clearTimeout(soTimer);else if(['home','studio','me','friends','friendList','friendChat'].includes(current))window.soAfterRender(current);});
window.addEventListener('online',()=>{if(['home','studio','me','friends','friendList','friendChat'].includes(current))window.soAfterRender(current);});
Object.assign(pages,{friends:soFriends,friendList:soContacts,friendDetails:soDetails,friendReport:soReportPage,friendSearch:soSearchPage,friendChat:soChat,friendShare:soShares,friendShareConfirm:soShareConfirm});

async function soReportRequest(button){
  const request=soDirectory.incoming.find(r=>r.requestId===button.dataset.id);
  if(!request)return;
  const reason=prompt('举报来自「'+pfDisplayName(request)+'」的好友申请？仅提交此申请及账号信息。请填写原因（最多 300 字）。');
  if(!reason?.trim())return;
  button.disabled=true;
  try{await acApi('report/request',{request:request.requestId,reason:reason.trim()},acSession);if(button.isConnected)soNote('已提交，可在消息中心查看结果。');}
  catch(e){if(button.isConnected)soNote(soError(e));}
  finally{button.disabled=false;}
}
