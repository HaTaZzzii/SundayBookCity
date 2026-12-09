// The index tracks acknowledgements only. Original files and credentials stay in private native storage.
let arOwner='', arState=null, arTimer=0, arRunning='', arDelay=0, arMessage='', arPicker=null;
const arJobs=new Map(), arUploads=new Map();
function arOnline(){return Boolean(acBase && acSessionActive() && acSession.id);}
function arSwitchUser(){
  window.drSwitch?.();
  window.arResetShelf?.();
  clearTimeout(arTimer); arTimer=0;arDelay=0;arRunning='';arPicker=null;arMessage='';
  for(const job of arJobs.values()) job.reject(Error('账号已切换。'));
  arJobs.clear();arUploads.clear();
  arOwner=arOnline()?acSession.id:'';
  try{arState=arOwner?acRead(acLocalKey('archives-v1'),{}):{};}
  catch(_){arState={enabled:false};arMessage='无法读取同步设置，请重新确认。';}
  if(!arState || typeof arState!=='object') arState={};
  arState.enabled = arState.enabled ?? Boolean(arOwner);
  arState.sent ||= {};
  if(arState.enabled)arSchedule(1000);
}
function arAccount(){
  if(!arOnline()) throw Error('请使用联网账号登录。');
  if(arOwner!==acSession.id || !arState)arSwitchUser();
  return arOwner;
}
function arWrite(){acStore(acLocalKey('archives-v1'),arState);}
function arJob(job,run){
  const owner=arAccount();
  return new Promise((resolve,reject)=>{
    arJobs.set(job,{resolve,reject,owner});
    try{run(owner);}catch(error){arJobs.delete(job);reject(error);}
  });
}
window.arResult=function(job,value,error){
  const request=arJobs.get(job);
  if(!request)return;
  arJobs.delete(job);
  if(!arOnline() || request.owner!==acSession.id)request.reject(Error('账号已切换。'));
  else if(error==='SHARED_FILE_TOO_LARGE')request.reject(Object.assign(Error('文件过大，请选择不超过 32 MB 的文件。'),{code:error}));
  else if(error) request.reject(Error(error));
  else request.resolve(value);
};
function arNative(action,info,job=acRandom(16)){
  return arJob(job,owner=>Android.archiveRun(job,owner,action,JSON.stringify(info)));
}
function arChoose(mode,name,job){
  if(arPicker)throw Error('请先完成当前文件操作。');
  arPicker={mode,job,owner:arAccount(),peer:window.soActiveConversation?.() || null};
  const active=arPicker;
  return arJob(job,owner=>Android.archiveChoose(job,owner,mode==='save',name))
    .finally(()=>{if(arPicker===active)arPicker=null;});
}
function arCapturePicker(){return arPicker?{archive:arPicker}:null;}
function arResumePicker(record){
  const context=record?.archive;
  if(!context || !arOnline() || arAccount()!==context.owner || !/^[a-f0-9]{32}$/.test(context.job) ||
    !['pick','save'].includes(context.mode))return false;
  if(context.peer)window.soRestoreConversation?.(context.peer);
  arPicker=context;
  arJob(context.job,()=>{}).then(async info=>{
    if(!info)return;
    if(context.mode==='pick'){
      const resource=await arSendFile(info,context.job);
      if(arOnline() && arOwner===context.owner)window.soRecoveredFile?.(resource,context.peer);
    }else alert('文件已保存到所选位置。');
  }).catch(e=>{if(arOwner===context.owner)alert(e.message);}).finally(()=>{if(arPicker===context)arPicker=null;});
  return true;
}
function arBooks(){
  const imports=rdState().books.map(book=>({kind:'import',key:book.id,book,revision:book.archiveRevision||book.added||1}));
  const works=(wrEnsureAccount()?wrState.books:[]).map(book=>({kind:'work',key:book.id,book,revision:book.edited||1}));
  return [...imports,...works];
}
function arShareChoices(){
  arAccount();
  return arBooks().map(({kind,key,book})=>({key,kind,title:book.title,author:book.author}));
}
function arAcknowledged(entry){
  const ack=arState.sent[entry.kind+'-'+entry.key];
  return ack?.revision===entry.revision ? ack.resource :
    entry.book.cloudArchive?.revision===entry.revision ? entry.book.cloudArchive : null;
}
function arUpload(entry,pin=false){
  const owner=arAccount();
  const {kind,key,revision,book}=entry, slot=kind+'-'+key;
  const saved=arAcknowledged(entry);
  if(!pin && saved?.id)return Promise.resolve(saved);
  const uploadId=owner+'-'+slot+'-'+revision+(pin?'-share':'');
  if(arUploads.has(uploadId))return arUploads.get(uploadId);
  const info={kind,key,title:book.title,author:book.author,revision};
  if(kind==='import' && book.cloudKey){
    info.key=book.cloudKey;
    info.localId=key;
    info.textCopy=!book.hasOriginal;
  }
  if(pin)info.pin='1';
  if(kind==='work')Object.assign(info,{book,format:'epub',filename:book.title+'.epub',preview:book.chapters[0]?.body.slice(0,160)||''});
  const upload=arNative('upload',info).then(resource=>{
    if(owner!==arOwner || !arOnline())throw Error('账号已切换。');
    if(!resource?.id)throw Error('服务未返回书籍编号，请重试。');
    if(!arState.sent[slot] || arState.sent[slot].revision<=revision){
      arState.sent[slot]={revision,resource};arWrite();
    }
    return resource;
  }).finally(()=>{if(arUploads.get(uploadId)===upload)arUploads.delete(uploadId);});
  arUploads.set(uploadId,upload);
  return upload;
}
async function arShareBook(kind,key){
  arAccount();
  const book=arBooks().find(b=>b.kind===kind && b.key===key);
  if(!book)throw Error('这本书已移出本机书库。');
  const session=acSession;
  // Freeze the chosen revision before the first await; subsequent typing may change the same object.
  const entry={...book,book:{...book.book}};
  if(kind==='work')entry.book.chapters=book.book.chapters.map(c=>({...c}));
  const cached=arAcknowledged(entry);
  if(cached?.id){
    try{
      const result=await acApi('resources/'+encodeURIComponent(cached.id)+'/prepare-share',{},session);
      if(session!==acSession)throw Error('账号已切换。');
      if(!result.resource?.id)throw Error('未能保留附件，请重新选择。');
      return result.resource;
    }catch(error){
      if(session!==acSession)throw Error('账号已切换。');
      if(error.status!==404)throw error;
    }
  }
  return arUpload(entry,true);
}
function arSendFile(info,job){
  const filename=info.filename||'附件';
  const ext=filename.split('.').pop().toLowerCase();
  return arNative('upload',{kind:'file',key:job,title:filename,author:'',filename,
    revision:Date.now(),format:['txt','epub'].includes(ext)?ext:'file'},job);
}
async function arPickFile(){
  const job=acRandom(16),picked=await arChoose('pick','',job);
  return picked?arSendFile(picked,job):null;
}
async function arReceive(resource,mode,messageId){
  const owner=arAccount(), job=acRandom(16), peer=window.soActiveConversation?.()?.id, page=current;
  if(!resource?.id || !['save','shelf'].includes(mode))throw Error('请选择附件。');
  const info=await arNative('download',{id:resource.id,mode,filename:resource.filename,format:resource.format,size:resource.size},job);
  if(owner!==arOwner || !arOnline())throw Error('账号已切换。');
  if(page!==current || peer!==window.soActiveConversation?.()?.id){
    if(mode==='shelf')Android.discardBook(info.id);
    throw Error('页面已切换，请重新打开附件。');
  }
  if(mode==='save')return Boolean(await arChoose('save',resource.filename,job));
  rdStartImport();rdPicking=true;rdPickOwner=acLocalKey('saf-owner');bookPicked(info,messageId);return true;
}
function arPending(){
  return arBooks().filter(b=>b.kind==='import' && !arAcknowledged(b)?.id);
}
function arCanSync(){
  return arOnline() && arOwner===acSession.id && arState?.enabled && !document.hidden &&
    (navigator.onLine!==false || acBase.startsWith('http://127.0.0.1:'));
}
function arSchedule(ms){
  if(!arCanSync() || arTimer || arRunning)return;
  arTimer=setTimeout(()=>{arTimer=0;arFlush();},ms);
}
function arChanged(){
  // Repeated typing is coalesced into one checkpoint after the writer pauses.
  if(!arCanSync())return;
  clearTimeout(arTimer);arTimer=0;
  arSchedule(2500);
}
async function arFlush(){
  if(!arCanSync() || arRunning)return;
  const owner=arOwner;
  arRunning=owner;arMessage='';arStatus();
  let failed=0;
  try{
    for(const entry of arPending()){
      if(!arCanSync() || arOwner!==owner)break;
      try{
        // Read the latest saved version before uploading as editing can continue during sync.
        const next=arBooks().find(b=>b.key===entry.key && b.kind===entry.kind);
        if(next)await arUpload(next);
      }catch(error){failed++;if(arOwner===owner)arMessage=error.message;}
    }
  }catch(error){failed++;if(arOwner===owner)arMessage=error.message;}
  finally{
    if(arOwner===owner){
      arRunning='';arDelay=failed?Math.min(arDelay?arDelay*2:15000,300000):0;
      arStatus();
      if(arCanSync() && arPending().length)arSchedule(arDelay||2500);
    }
  }
}
function arControl(enabled){
  try{
    arAccount();
    const previous={...arState};
    arState.enabled=enabled;
    try{arWrite();}catch(error){arState=previous;throw error;}
    arMessage='';clearTimeout(arTimer);arTimer=0;arDelay=0;
    if(enabled)arSchedule(0);
    go('archiveSettings');
  }catch(error){alert(error.message);}
}
function arRetry(){clearTimeout(arTimer);arTimer=0;arDelay=0;arFlush();}
function arSettings(){
  if(!arOnline())return topbar('书库同步','cloudShelf')+'<main class="pagebody"><p>使用联网账号登录后，可以同步本机书库。</p></main>';
  arAccount();
  const enabled=arState.enabled===true;
  return topbar('书库同步','cloudShelf')+'<main class="pagebody ac-detail"><div class="ac-group"><h2>书库同步</h2><p>书库同步默认开启。开启时，当前账号已有和新导入的图书会收录到系统书库，运营人员可查看、下载，并推送给指定读者。联网账号的创作作品会自动保存到云端，换设备登录也能继续编辑。</p><p>旧版仅保留正文的藏书会先同步为 TXT。重新选择当时的原文件可补齐原件。关闭同步或移出本机图书时，云端已存版本会保留。</p></div><p id="ar-status" class="ac-note" role="status"></p>'+
    (enabled?'<button class="primary" onclick="arRetry()">立即同步</button><button class="secondary" onclick="arControl(false)">关闭自动同步</button>':'<button class="primary" onclick="arControl(true)">开启自动同步</button>')+'</main>';
}
function arStatus(){
  if(current!=='archiveSettings' || !arOnline())return;
  const node=document.getElementById('ar-status');if(!node)return;
  const books=arBooks().filter(b=>b.kind==='import'),pending=arPending().length;
  node.textContent=(arState.enabled?(arRunning?'同步中':'已开启'):'已关闭')+' · 当前书库已同步 '+(books.length-pending)+' / '+books.length+' 本。'+
    (arState.enabled && !arCanSync()?'恢复网络后继续。':'')+(arMessage?'上次同步提示：'+arMessage:'');
}
function arAfterRender(id){
  window.drRender?.(id);
  if(!arOnline())return;
  arAccount();
  window.arPushOnPage?.();
  if(id==='archiveSettings')arStatus();
  if(id==='cloudShelf')arLoadShelf();
  if(arState.enabled && !arDelay)arSchedule(1200);
}
window.addEventListener('online',()=>{clearTimeout(arTimer);arTimer=0;arDelay=0;arSchedule(200);});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)arSchedule(500);});
pages.archiveSettings=arSettings;
