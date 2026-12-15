'use strict';

const pfKey='reader-profile-v1';
const pfVersion=/^[a-f0-9]{64}$/;
let pfOwner='',pfRecord=null,pfDraft=null,pfRevision=0,pfLoading=null;
let pfObserver=null;
const pfPhotos=new Map(),pfRequests=new Map();

function pfDisplayName(user){return user?.displayName?.trim() || user?.name || '';}
function pfValidPhoto(photo){
  return typeof photo==='string' && photo.length<=87407 && /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(photo);
}
function pfSwitchUser(){
  pfOwner=acLocalKey(pfKey);pfDraft=null;pfRevision++;pfLoading=null;
  pfPhotos.clear();for(const request of pfRequests.values())request.controller.abort();
  pfRequests.clear();pfObserver?.disconnect();
  const name=acCurrent();
  pfRecord={id:acSession?.id||'',name,displayName:name,avatarVersion:'',photo:''};
  if(!name)return;
  try{
    const saved=acRead(pfOwner,null);
    if(saved?.name===name && saved.id===pfRecord.id){
      pfRecord.displayName=pfDisplayName(saved);
      pfRecord.avatarVersion=saved.avatarVersion||'';
      if(pfValidPhoto(saved.photo))pfRecord.photo=saved.photo;
    }
  }catch{/* The signed-in profile can be fetched again. */}
}
function pfSelf(){
  if(!pfRecord || pfOwner!==acLocalKey(pfKey))pfSwitchUser();
  return pfRecord;
}
function pfAccept(data,photo){
  if(!data || data.id!==acSession.id || data.name!==acCurrent() || typeof data.displayName!=='string' ||
    (data.avatarVersion!=='' && !pfVersion.test(data.avatarVersion)))throw Error('无法读取账号资料，请重试。');
  const old=pfSelf();
  pfRecord={id:data.id,name:data.name,displayName:pfDisplayName(data),avatarVersion:data.avatarVersion,
    photo:data.avatarVersion?(photo || (old.avatarVersion===data.avatarVersion?old.photo:'')):''};
  try{acStore(pfOwner,pfRecord);}catch{/* The server has the authoritative copy. */}
}
function pfAvatar(user,className){
  const self=pfSelf(),own=user===self || (self.id && self.id===user.id);
  const version=user.avatarVersion||'', key=user.id+'|'+version;
  const photo=(own && self.avatarVersion===version && self.photo) || pfPhotos.get(key);
  const remote=acBase && user.id && pfVersion.test(version) && !photo;
  const attr=remote?' data-pf-id="'+acEsc(user.id)+'" data-pf-version="'+version+'"':'';
  const fallback=own?'<img class="pf-default" alt="" src="paper/sea.jpg">':acEsc(Array.from(pfDisplayName(user))[0]?.toUpperCase() || '·');
  return '<span class="pf-avatar '+acEsc(className)+'" aria-hidden="true"'+attr+'>'+
    (photo?'<img src="'+acEsc(photo)+'" alt="">':fallback)+'</span>';
}
async function pfFetchPhoto(id,version){
  const key=id+'|'+version,session=acSession;
  if(pfPhotos.has(key))return pfPhotos.get(key);
  if(pfRequests.has(key))return pfRequests.get(key).promise;
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
  const promise=(async()=>{
    const res=await fetch(acBase+'/api/profiles/'+encodeURIComponent(id)+'/avatar?v='+version,{
      headers:{Authorization:'Bearer '+session.token},credentials:'omit',redirect:'error',cache:'no-store',signal:controller.signal});
    if(!res.ok || res.headers.get('content-type')?.split(';')[0]!=='image/jpeg')return '';
    const blob=await res.blob();
    if(blob.size>65536 || !blob.size || session!==acSession)return '';
    const photo=await new Promise((resolve,reject)=>{
      const file=new FileReader();file.onload=()=>resolve(file.result);file.onerror=reject;file.readAsDataURL(blob);
    });
    if(session!==acSession || !pfValidPhoto(photo))return '';
    if(pfPhotos.size>=48)pfPhotos.delete(pfPhotos.keys().next().value);
    pfPhotos.set(key,photo);
    if(id===pfSelf().id && version===pfRecord.avatarVersion)pfAccept(pfRecord,photo);
    return photo;
  })().catch(()=>'').finally(()=>{
    clearTimeout(timer);
    if(pfRequests.get(key)?.controller===controller)pfRequests.delete(key);
  });
  pfRequests.set(key,{controller,promise});return promise;
}
async function pfShowPhoto(node){
  const {pfId,pfVersion:version}=node.dataset,session=acSession;
  if(!session || !pfId)return;
  const photo=await pfFetchPhoto(pfId,version);
  if(photo && session===acSession && node.isConnected && node.dataset.pfVersion===version){
    const img=document.createElement('img');img.alt='';img.src=photo;
    node.replaceChildren(img);delete node.dataset.pfId;delete node.dataset.pfVersion;
  }
}
function pfHydrate(){
  pfObserver?.disconnect();
  if(!acCanFlush())return;
  const nodes=document.querySelectorAll?.('[data-pf-id]');
  if(!nodes?.length)return;
  if(typeof IntersectionObserver==='undefined'){nodes.forEach(pfShowPhoto);return;}
  pfObserver ||= new IntersectionObserver(entries=>{
    for(const entry of entries)if(entry.isIntersecting){pfObserver.unobserve(entry.target);pfShowPhoto(entry.target);}
  },{rootMargin:'80px'});
  nodes.forEach(node=>pfObserver.observe(node));
}
function pfRefresh(){
  if(!acCanFlush() || pfLoading)return;
  const session=acSession,revision=pfRevision;
  const request=acApi('profile',undefined,session).then(data=>{
    if(session!==acSession || revision!==pfRevision)return;
    const previousAvatar=pfSelf().avatarVersion;
    pfAccept(data);
    if(current==='friendChat' && previousAvatar!==pfRecord.avatarVersion){
      soMerge([],'profile');
    }else if(current==='editProfile' && pfDraft){
      if(!pfDraft.typed){
        pfDraft.name=pfRecord.displayName;
        const field=document.getElementById('pf-name');if(field)field.value=pfDraft.name;
      }
      pfPaintPhoto();
    }else if(current==='me' || current==='account'){
      const name=document.querySelector('[data-pf-name]'),slot=document.querySelector('[data-pf-portrait]');
      if(name)name.textContent=pfRecord.displayName;
      if(slot)slot.innerHTML=pfAvatar(pfRecord,current==='me'?'ac-reader-portrait':'ac-avatar');
      pfHydrate();
    }
  }).catch(()=>{}).finally(()=>{if(pfLoading===request)pfLoading=null;});
  pfLoading=request;
}
function pfOpenEdit(origin){
  const user=pfSelf();
  pfDraft={owner:pfOwner,origin,name:user.displayName,typed:false,picking:false,saving:false,notice:''};
  go('editProfile');
}
function pfThumb(){
  return pfDraft.photo?'<span class="pf-avatar pf-edit-avatar"><img alt="" src="'+acEsc(pfDraft.photo)+'"></span>':
    pfAvatar(pfSelf(),'pf-edit-avatar');
}
function pfPaintPhoto(){
  const thumb=document.getElementById('pf-thumb');
  if(thumb && pfDraft){thumb.innerHTML=pfThumb();pfHydrate();}
}
pages.editProfile=function(){
  const draft=pfDraft;
  if(!draft || draft.owner!==acLocalKey(pfKey))return topbar('编辑资料','me');
  return topbar('编辑资料',draft.origin)+'<main class="pagebody pf-editor"><form onsubmit="event.preventDefault();pfSave(this)">'+
    '<fieldset id="pf-fields" '+(draft.saving?'disabled':'')+'><button type="button" class="pf-pick" onclick="pfPick()">'+
    '<span id="pf-thumb">'+pfThumb()+'</span><span><b>更换头像</b><small>从手机相册选择</small></span>'+ic('chevron-right',18)+'</button>'+
    '<label class="ac-field" for="pf-name">展示名称</label><div class="ac-fieldbox"><input id="pf-name" name="displayName" autocomplete="nickname" maxlength="96" required value="'+acEsc(draft.name)+'" oninput="pfDraft.name=this.value;pfDraft.typed=true" aria-describedby="pf-name-hint"></div>'+
    '<small id="pf-name-hint" class="pf-help">好友看到的名称，最多 24 个字符。</small>'+
    '<dl class="ac-dl"><div><dt>账户名</dt><dd>'+acEsc(acCurrent())+'</dd></div></dl>'+
    '<small class="pf-help">用于登录和添加好友。</small><p id="pf-notice" role="status" class="pf-notice">'+acEsc(draft.notice)+'</p>'+
    '<button type="submit" class="primary ac-full">保存资料</button></fieldset></form></main>';
};
function pfNotice(message){
  if(pfDraft)pfDraft.notice=message;
  const node=document.getElementById('pf-notice');if(node)node.textContent=message;
}
function pfPick(){
  if(!pfDraft || pfDraft.saving || pfDraft.picking)return;
  pfDraft.picking=true;pfNotice('');
  try{Android.pickAvatar();}catch{pfDraft.picking=false;pfNotice('无法打开相册，请重试。');}
}
window.avatarPicked=function(photo,error){
  if(!pfDraft?.picking || current!=='editProfile' || pfDraft.owner!==acLocalKey(pfKey))return;
  pfDraft.picking=false;
  if(error){pfNotice(String(error));return;}
  if(!photo)return;
  if(!pfValidPhoto(photo)){pfNotice('头像读取失败，请重新选择图片。');return;}
  pfDraft.photo=photo;pfPaintPhoto();
};
function pfCapturePicker(){return pfDraft?.picking?{profile:{...pfDraft}}:null;}
function pfResumePicker(context){
  const d=context?.profile;
  if(!d || !acSessionActive() || d.owner!==acLocalKey(pfKey) || !['account','me'].includes(d.origin))return false;
  pfSelf();
  pfDraft={owner:pfOwner,origin:d.origin,typed:!!d.typed,name:String(d.name||''),photo:pfValidPhoto(d.photo)?d.photo:undefined,
    picking:true,saving:false,notice:''};
  go('editProfile');return true;
}
async function pfSave(form){
  const d=pfDraft,session=acSession,user=pfSelf();
  if(!d || d.owner!==pfOwner || d.saving || d.picking || !acSessionActive())return;
  const name=form.elements.displayName.value.trim().normalize('NFC');
  if(!/[^\s\p{Default_Ignorable_Code_Point}]/u.test(name) || Array.from(name).length>24 ||
    /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(name)){
    pfNotice('请输入 1–24 个字符的展示名称，并移除控制字符。');return;
  }
  const changes={};
  if(d.typed && name!==user.displayName)changes.displayName=name;
  if(d.photo)changes.avatar=d.photo;
  if(!Object.keys(changes).length){go(d.origin);return;}
  const fields=document.getElementById('pf-fields');
  const revision=++pfRevision;
  d.saving=true;fields.disabled=true;pfNotice('正在保存…');
  try{
    if(acBase){
      if(!acCanFlush())throw Error('当前无法连接账号服务。联网后可再次保存。');
      const saved=await acApi('profile',changes,session);
      if(session!==acSession || revision!==pfRevision)return;
      pfRevision++; // Ignore any reads started while this save was in flight.
      pfAccept(saved,changes.avatar);
    }else{
      const saved={...user,displayName:changes.displayName||user.displayName,photo:changes.avatar||user.photo};
      acStore(pfOwner,saved);pfRecord=saved;
    }
    if(d===pfDraft && current==='editProfile')go(d.origin);
  }catch(error){
    if(d===pfDraft)pfNotice(error.status===404?'当前服务暂不支持修改资料，请更新服务端后重试。':error.message);
  }finally{d.saving=false;fields.disabled=false;}
}
function pfAfterRender(id,previous){
  if(previous==='editProfile' && id!==previous)pfDraft=null;
  if(['me','account','editProfile','friendChat'].includes(id) && previous!==id)pfRefresh();
  pfHydrate();
}
window.addEventListener('online',()=>{
  if(['me','account','editProfile'].includes(current))pfRefresh();
  pfHydrate();
});
