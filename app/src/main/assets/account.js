'use strict';

const acBase = Android.apiBase().replace(/\/+$/, '');
const acSessionKey = 'auth.session.' + (acBase ? 'remote' : 'device');
const acUserKey = 'auth.device.accounts';
function acRead(key, fallback) {
  const value = Android.loadData(key);
  return value ? JSON.parse(value) : fallback;
}
function acStore(key, value) {
  if (!Android.saveData(key, JSON.stringify(value))) throw new Error('本机存储空间不足，未能保存。');
}
let acSession = acRead(acSessionKey, null);
if (acSession && (acSession.base !== acBase || (acBase && acSession.expires <= Date.now()))) acSession = null;
let acLoginName = acSession?.name || '', acRecovery = '', acHint = '', acFeedbackStatus = '';
// A register request may finish after the user navigates away. Show its code
// on the next successful sign-in to the same server account in this run.
const acPendingRecovery = new Map();
let acRecoverBack = 'login', acLogoutBack = 'me';

function acSessionActive() {
  return Boolean(acSession && (!acBase || acSession.expires > Date.now()));
}
function acCurrent() { return acSessionActive() ? acSession.name : ''; }
function acLocalKey(key) {
  return key + ':' + (acSessionActive() ? (acBase ? 'remote.' + acSession.id : 'device.' + acSession.name) : 'signedout');
}
function acRefreshLibrary() {
  acMarksView={back:'home',query:'',limit:32};
  window.wkClosePicker?.(null,false);
  if (typeof rdSwitchUser === 'function') rdSwitchUser();
  if (typeof wrSwitchUser === 'function') wrSwitchUser();
  window.wkResetBackup?.();
  window.pfSwitchUser?.();
  window.soSwitchUser?.();
  window.arSwitchUser?.();
}
function acSwitch(next) {
  acStore(acSessionKey, next);
  acSession = next;
  acRefreshLibrary();
  if (next && acBase) acScheduleFlush(0);
}
function acEsc(text) {
  return String(text ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function acLabel() { return window.pfSelf?.().displayName || acCurrent(); }
function acNode(field) { return document.getElementById('ac-' + field); }
function acMessage(message) {
  const node = acNode('message');
  if (node) { node.textContent = message; node.hidden = !message; }
}
function acRandom(bytes) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), n => n.toString(16).padStart(2, '0')).join('');
}
async function acProof(value, salt) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(value), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({name:'PBKDF2',salt:encoder.encode(salt),iterations:210000,hash:'SHA-256'}, key, 256);
  return Array.from(new Uint8Array(bits), n => n.toString(16).padStart(2,'0')).join('');
}
function acGo(id) { acHint = ''; go(id); }
function acOpenRecover(origin) { acRecoverBack = origin; acGo('recover'); }
function acOpenLogout(origin) { acLogoutBack = origin; acGo('logout'); }

const acErasureKey=acSessionKey+'.erasure';
function acCompleteErasure(record) {
  const {id,name,localSalt}=record;
  const scope=acBase?'remote.'+id:'device.'+name;
  const users=acBase?null:acRead(acUserKey,{});
  if(users?.[name] && users[name].salt!==localSalt) throw Error('账号状态已改变，请重新登录。');
  const currentOwner=acSession && (acBase ? acSession.id===id : acSession.name===name);
  if(currentOwner){acStore(acSessionKey,null);acSession=null;}
  try {
    if(!Android.eraseAccountData(scope)) throw Error('本机资料尚未清理完成，请重新打开应用。');
    if(users && Object.hasOwn(users,name)) {delete users[name];acStore(acUserKey,users);}
  } finally {
    if(currentOwner)acRefreshLibrary();
  }
  acPendingRecovery.delete(id);
  acOpenedAccounts.delete(id);
  acStore(acErasureKey,null);
}
function acResumeErasure(){
  const saved=acRead(acErasureKey,null);
  if(saved) acCompleteErasure(saved);
}
function acEraseSession(session,localSalt) {
  const record={id:session.id,name:session.name,localSalt};
  acStore(acErasureKey,record);
  const wasCurrent=acSession===session;
  try { acCompleteErasure(record); }
  catch (error) {
    if(wasCurrent && !acSession){acHint=error.message;go('login');}
    throw error;
  }
  if(wasCurrent){acRecovery='';acLoginName='';acHint='账号已注销。';go('login');}
}
function acDeleteAccount(form) {
  return acSubmit(form,async()=>{
    const session=acSession, password=form.elements.password.value;
    if(!session || !acSessionActive()) throw Error('请重新登录后注销账号。');
    if(!form.elements.acknowledge.checked) throw Error('请先确认已了解注销后的影响。');
    if(acBase) {
      await acApi('account/delete',{name:session.name,password},session);
      acEraseSession(session);
    } else {
      const row=acRead(acUserKey,{})[session.name];
      const secret=row && await acProof(password,row.salt);
      if(!form.isConnected || session!==acSession)return;
      if(!row || secret!==acRead(acUserKey,{})[session.name]?.password) throw Error('当前密码不正确。');
      acEraseSession(session,row.salt);
    }
  });
}

async function acApi(path, body, session = null, {signal,timeoutMs} = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (session) headers.Authorization = 'Bearer ' + session.token;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal?.aborted) cancel();
  else signal?.addEventListener('abort',cancel,{once:true});
  const timeout = setTimeout(cancel, timeoutMs ?? (path.startsWith('drafts/') ? 120000 : 10000));
  try {
    const response = await fetch(acBase + '/api/' + path, {
      method:body === undefined ? 'GET':'POST', headers, body:JSON.stringify(body), signal:controller.signal, cache:'no-store', credentials:'omit', redirect:'error'
    });
    const result = await response.json();
    if(session===acSession && session && path.startsWith('reading-state') && response.ok)window.wkSyncOk?.();
    if (!response.ok) {
      if(session===acSession && session)window.wkRecordFault?.(path,response.status);
      if (session && response.status===410 && result.error==='账号已注销。') {
        acEraseSession(session);
        throw Object.assign(new Error(result.error),{status:410});
      }
      if (session && session === acSession && (response.status===401 || (response.status===403 && result.error==='账号已停用。'))) {
        // Preserve this account's save result before the rejected session gets cleared.
        if (body?.base!==undefined && path.startsWith('drafts/')) acDraftAttempt('session',path.slice('drafts/'.length));
        acSwitch(null); acHint = result.error || '登录状态已失效。'; go('login');
      }
      throw Object.assign(new Error(result.error || '请求未完成。'), {status:response.status});
    }
    return result;
  } catch (error) {
    if (signal?.aborted) throw new DOMException('请求已取消。','AbortError');
    if (timeoutMs && controller.signal.aborted) throw new Error('本次生成等待超时，请稍后再试。');
    if (!error.status) throw new Error('暂时无法连接账号服务，请检查网络后重试。');
    throw error;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort',cancel);
  }
}
function acOnlineSession(data) {
  return {base:acBase, id:data.id, name:data.name, token:data.token, expires:data.expires};
}
async function acSubmit(form, run) {
  const button = form.querySelector('[type=submit]');
  if (button.disabled) return;
  button.disabled = true;
  try { await run(); }
  catch (error) { if (form.isConnected) acMessage(error.message); }
  finally { button.disabled = false; }
}
function acSignIn(form) {
  return acSubmit(form, async () => {
    acResumeErasure();
    const name = form.elements.user.value.trim().toLowerCase(), password = form.elements.password.value;
    let next;
    if (acBase) {
      const data = await acApi('login', {name,password});
      next = acOnlineSession(data);
      if (!form.isConnected) { acApi('logout',{},next).catch(() => {}); return; }
    } else {
      const row = acRead(acUserKey, {})[name];
      const proof = row?.salt && await acProof(password,row.salt);
      if (!form.isConnected) return;
      if (!proof || proof !== acRead(acUserKey,{})[name]?.password) throw new Error('账号或密码有误，请重新输入。');
      next = {base:'',name};
    }
    acSwitch(next); acLoginName = name;
    acRecovery = acPendingRecovery.get(next.id) || '';
    acPendingRecovery.delete(next.id);
    acGo(acRecovery ? 'recoveryCode' : 'home'); acFlush();
  });
}
function acSignUp(form) {
  return acSubmit(form, async () => {
    acResumeErasure();
    const name = form.elements.user.value.trim().toLowerCase(), password = form.elements.password.value;
    if (!/^[a-z0-9_]{4,24}$/.test(name) || ['constructor','prototype','__proto__'].includes(name)) throw new Error('请用 4–24 位字母、数字或下划线设置账号。');
    if (password.length < 8 || password.length > 96) throw new Error('请设置 8–96 位密码。');
    if (password !== form.elements.confirmation.value) throw new Error('两次输入的密码不同。');
    let next;
    if (acBase) {
      const data = await acApi('register',{name,password});
      next = acOnlineSession(data);
      if (!form.isConnected) {
        acPendingRecovery.set(next.id,data.recovery);
        acApi('logout',{},next).catch(() => {}); return;
      }
      acRecovery = data.recovery;
    } else {
      const salt = acRandom(16), code = acRandom(8).toUpperCase().match(/.{4}/g).join('-');
      const [secret,recovery] = await Promise.all([acProof(password,salt),acProof(code,salt)]);
      if (!form.isConnected) return;
      const users = acRead(acUserKey, {});
      if (Object.prototype.hasOwnProperty.call(users,name)) throw new Error('这个账号已经存在，请换一个账号名。');
      users[name] = {salt,password:secret,recovery};
      acStore(acUserKey,users); acRecovery = code; next = {base:'',name};
    }
    acLoginName = name;
    try { acSwitch(next); } finally { acGo('recoveryCode'); }
  });
}
function acReset(form) {
  return acSubmit(form, async () => {
    acResumeErasure();
    const name = form.elements.user.value.trim().toLowerCase(), recovery = form.elements.recovery.value.trim().toUpperCase();
    const password = form.elements.password.value;
    if (password.length < 8 || password.length > 96) throw new Error('请设置 8–96 位新密码。');
    if (acBase) await acApi('recover',{name,recovery,password});
    else {
      const row = acRead(acUserKey,{})[name];
      if (!row?.salt || await acProof(recovery,row.salt) !== row.recovery) throw new Error('请核对账号和恢复码。');
      const secret = await acProof(password,row.salt);
      if (!form.isConnected) return;
      const users = acRead(acUserKey,{}), latest = users[name];
      if (latest?.salt !== row.salt || latest.recovery !== row.recovery || latest.password !== row.password) throw new Error('账号信息已更新，请重新提交。');
      latest.password = secret; acStore(acUserKey,users);
    }
    if (!form.isConnected) return;
    acLoginName = name; acSwitch(null); acHint = '密码已更新，请用新密码登录。'; go('login');
  });
}
async function acLogout(button) {
  if(button?.disabled)return;
  const old = acSession, page=current;
  if(button){button.disabled=true;button.textContent='正在核对…';}
  try {
    if(window.drBeforeLogout && !(await drBeforeLogout()))return;
    if(acSession!==old || current!==page)return;
    acLoginName = acCurrent(); acRecovery = ''; acSwitch(null);
    acGo('login');
    if (acBase && old) acApi('logout',{},old).catch(() => {});
  } catch (e) { acHint = e.message; }
  finally { if(button?.isConnected){button.disabled=false;button.textContent='确认退出';} }
}
const acUsageActions = new Set([
  'app_open','shelf_search','shelf_filter','shelf_sort','book_remove','import_start','encoding_change',
  'read_open','page_turn','toc_jump','book_search','bookmark_add','bookmark_remove','bookmark_jump',
  'theme_change','font_change','spacing_change','work_create','chapter_add','chapter_edit','chapter_reorder',
  'work_trash','chapter_trash','work_restore','chapter_restore','work_preview','export_start',
  'backup_save','backup_restore','storage_open'
]);
const acOpenedAccounts = new Set();
const acFlushing = new Map(), acRetry = new Map();
const acUsageMaxAge = 31 * 86400000, acUsageLimit = 2000;
let acFlushTimer, acFlushDue = 0;
function acCanFlush() {
  // adb reverse reaches the local operations service over USB even with Wi-Fi off.
  const reachable = window.navigator?.onLine !== false || acBase === 'http://127.0.0.1:8787';
  return acBase && acSessionActive() && !document.hidden && reachable;
}
function acScheduleFlush(delay) {
  if (!acCanFlush()) return;
  const due = Date.now() + delay;
  if (acFlushDue && acFlushDue <= due) return;
  clearTimeout(acFlushTimer);
  acFlushDue = due;
  acFlushTimer = setTimeout(() => {
    acFlushDue = 0;
    acFlush().catch(() => {});
  }, delay);
}
function acUsage(action) {
  if (!acBase || !acSessionActive() || !acUsageActions.has(action)) return false;
  try {
    const key = acLocalKey('auth.outbox'), entries = acRead(key,[]);
    entries.push({path:'usage', body:{event:acRandom(16), action, at:new Date().toISOString()}});
    acStore(key, acTrimUsage(entries));
    acScheduleFlush(100);
    return true;
  } catch { return false; }
}
function acQueueFlow(result) {
  if (!acBase || !acSessionActive()) return;
  try {
    const key = acLocalKey('auth.outbox'), entries = acRead(key,[]);
    entries.push({path:'flows',body:{event:acRandom(16),at:new Date().toISOString(),...result}});
    acStore(key,acTrimUsage(entries));
    acScheduleFlush(100);
  } catch { /* A measurement must never interrupt the underlying save or import. */ }
}
function acDraftAttempt(code,work) {
  if (typeof work==='string' && /^wr-[a-zA-Z0-9-]{1,120}$/.test(work))
    acQueueFlow({kind:'draft',code,work});
}
function acShareShelved(message) {
  if (Number.isSafeInteger(message) && message>0) acQueueFlow({kind:'shelf',message});
}
function acVisit(id, previous) {
  if (!acBase || !acSessionActive()) return;
  if ((!publicPages.has(id) || id === 'recoveryCode') && !acOpenedAccounts.has(acSession.id) && acUsage('app_open')) {
    acOpenedAccounts.add(acSession.id);
    window.wkMeasure?.('client_open');
  }
  if (id === 'storage' && id !== previous) acUsage('storage_open');
}
function acValidUsage(body) {
  const at = Date.parse(body?.at);
  return body && /^[a-f0-9]{32}$/.test(body.event) && acUsageActions.has(body.action)
    && Number.isFinite(at) && Date.now() - at <= acUsageMaxAge;
}
// Limit only the usage backlog, even when the device stays offline for weeks.
function acTrimUsage(entries) {
  const kept = [];
  let count = 0, flows = 0, engagement = 0;
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (!entry) continue;
    if (entry.path === 'usage') {
      if (count >= acUsageLimit || !acValidUsage(entry.body)) continue;
      count++;
    } else if (entry.path === 'engagement') {
      if (++engagement > acUsageLimit || !(Date.parse(entry.body?.at) >= Date.now()-acUsageMaxAge)) continue;
    } else if (entry.path === 'flows') {
      if (flows >= acUsageLimit || !(Date.parse(entry.body?.at) >= Date.now()-acUsageMaxAge)) continue;
      flows++;
    }
    kept.push(entry);
  }
  return kept.reverse();
}
async function acDrain(key, session) {
  while (acCanFlush() && session === acSession) {
    const entries = acRead(key,[]);
    const pending = acTrimUsage(entries);
    if (pending.length !== entries.length) acStore(key,pending);
    const now = Date.now();
    let wait = Infinity, entry;
    for (const path of ['feedback','metrics','flows','usage','engagement']) {
      const head = pending.find(e => e.path === path);
      if (!head) continue;
      const delay = (acRetry.get(key + '/' + path)?.after || 0) - now;
      if (delay <= 0) { entry = head; break; }
      wait = Math.min(wait, delay);
    }
    if (!entry) {
      if (Number.isFinite(wait)) acScheduleFlush(wait);
      break;
    }
    const channel = key + '/' + entry.path;
    try {
      const {event, action, at} = entry.body;
      await acApi(entry.path,entry.path === 'usage' ? {event, action, at} : entry.body,session);
    } catch (error) {
      if (error.status === 401 || error.status === 403) break;
      const permanent = [400,404,409,413,422].includes(error.status);
      if (!['usage','flows','engagement'].includes(entry.path) || !permanent) {
        const delay = error.status === 429 ? 60000 : Math.min(60000,(acRetry.get(channel)?.delay || 1000)*2);
        acRetry.set(channel,{delay, after:Date.now()+delay});
        continue;
      }
    }
    if (['usage','flows','engagement'].includes(entry.path)) acRetry.set(channel,{after:Date.now()+400});
    else acRetry.delete(channel);
    // Another operation or a new session can append to this account's queue during the request.
    acStore(key, acRead(key,[]).filter(e => e.path !== entry.path || e.body?.event !== entry.body.event));
  }
}
async function acFlush() {
  if (!acCanFlush()) return;
  const key = acLocalKey('auth.outbox'), session = acSession;
  if (acFlushing.has(key)) return acFlushing.get(key);
  const flush = acDrain(key,session);
  acFlushing.set(key,flush);
  try { await flush; } finally {
    acFlushing.delete(key);
    if (session !== acSession && acSessionActive() && key === acLocalKey('auth.outbox')) acScheduleFlush(0);
  }
}
const acFeedbackTypes = ['使用问题','账号','导入','取回','书稿丢失','AI','听书','好友','功能建议','限制申诉','其他'];
function acPickCategory(button) {
  const choices = acFeedbackTypes.map(label=>({label,value:label}));
  wkOpenPicker(button,'反馈类型',choices,button.value,value=>{
    button.value = value;
    button.querySelector('span').textContent = value;
  });
}

function acSendFeedback(form) {
  return acSubmit(form, async () => {
    const content = form.elements.feedback.value.trim(), category = form.elements.category.value;
    if (!content || content.length > 500) throw new Error('请填写 1–500 字的反馈内容。');
    const key = acLocalKey(acBase ? 'auth.outbox' : 'auth.feedback'), entries = acRead(key,[]);
    const event = acRandom(16);
    if (acBase) {
      const body={event,category,content};
      if(form.elements.diag?.checked)body.diagnostic=JSON.parse(form.elements.diag.dataset.snapshot);
      entries.push({path:'feedback',body});
    }
    else entries.push({event,category,content,created:Date.now()});
    acStore(key,entries);
    const session = acSession;
    await acFlush();
    if (!form.isConnected || session !== acSession) return;
    acFeedbackStatus = !acBase ? '反馈已保存在此设备的当前账号下。' : acRead(key,[]).some(x => x.body.event === event) ? '反馈已暂存，联网后会自动提交。' : '反馈已提交，运营人员可以查看并处理。';
    acGo('feedbackDone');
  });
}
function acMetric(kind, code) {
  if (!acBase || !acSessionActive() || !['import','export'].includes(kind)) return;
  const known = ['ok','invalid_epub','empty_txt','unsupported','storage','io','invalid','encoding','limit','other'];
  const key = acLocalKey('auth.outbox'), entries = acRead(key,[]);
  entries.push({path:'metrics',body:{event:acRandom(16),kind,code:known.includes(code)?code:'other'}});
  try { acStore(key,entries); acFlush().catch(() => {}); } catch {}
}
function acCheckSession() {
  if (!acCanFlush()) return;
  acApi('session',undefined,acSession).catch(() => {});
  acScheduleFlush(0);
}
document.addEventListener('DOMContentLoaded', () => {
  try {acResumeErasure();} catch(e) {acHint=e.message;}
  acRefreshLibrary(); acCheckSession();
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) acCheckSession(); });
window.addEventListener('online',acCheckSession);
function acShelfCount() { return typeof rdEntries === 'function' ? rdEntries().length : 0; }
function acReveal(button){
  const input=button.parentNode.querySelector('input');
  const show=input.type==='password';
  input.type=show?'text':'password';
  button.innerHTML=ic(show?'eye-off':'eye',18);
  button.setAttribute('aria-label',show?'隐藏密码':'显示密码');
}
function acField(name,label,opts={}){
  let type=opts.password?'password':'text';
  return '<label class="ac-field" for="ac-'+name+'">'+label+'</label><div class="ac-fieldbox">'+(opts.icon?ic(opts.icon,20):'')+'<input autocapitalize="none" autocorrect="off" type="'+type+'" id="ac-'+name+'" name="'+name+'" value="'+acEsc(opts.value||'')+'" placeholder="'+acEsc(opts.placeholder||'')+'" autocomplete="'+(opts.complete||'off')+'" '+(opts.min?'minlength="'+opts.min+'" ':'')+'maxlength="'+(opts.max||96)+'" spellcheck="false" required>'+(opts.password?'<button type="button" class="ac-reveal" aria-label="显示密码" onclick="acReveal(this)">'+ic('eye',18)+'</button>':'')+'</div>';
}
function acAlert(){return '<p id="ac-message" class="ac-alert" role="status" '+(acHint?'':'hidden')+'>'+acEsc(acHint)+'</p>';}
function acBrand(cls){return '<img class="'+cls+'" src="'+logo+'" alt="">';}
function acTrash(origin){
  if(typeof wrOpenTrash === 'function') wrOpenTrash(origin); else acGo('trash');
}
function acRow(icon,title,target,detail='',origin=''){
  const action = target==='trash' ? "acTrash('"+(origin||'me')+"')" :
    target==='recover' ? "acOpenRecover('"+(origin||'login')+"')" :
    target==='logout' ? "acOpenLogout('"+(origin||'me')+"')" : "acGo('"+target+"')";
  return acMenuRow(icon,title,action,detail);
}
function acMenuRow(icon,title,action,detail=''){
  return '<button class="ac-row" onclick="'+action+'"><span class="ac-rowicon">'+ic(icon,20)+'</span><span>'+acEsc(title)+'</span><small>'+acEsc(detail)+'</small>'+ic('chevron-right',16)+'</button>';
}
function acSignInPage(){
  return `<main class="ac-login">
    <div class="ac-entry">
      <header>${acBrand('ac-sign-mark')}<h1>周末读书</h1>
        <p>${acBase?'把今天，留给下一页。':'使用本机账号登录'}</p>
      </header>
      <form onsubmit="event.preventDefault();acSignIn(this)">
        ${acField('user','账户名',{value:acLoginName,complete:'username',max:24,icon:'user-round',placeholder:'请输入账户名'})}
        ${acField('password','密码',{password:true,complete:'current-password',icon:'lock',placeholder:'请输入密码'})}
        ${acAlert()}
        <button type="submit" class="primary ac-full">登录</button>
      </form>
      <div class="ac-entry-links">
        <button type="button" onclick="acGo('register')">注册账号</button>
        <button type="button" onclick="acOpenRecover('login')">找回密码</button>
      </div>
    </div>
    <div class="ac-shore" aria-hidden="true"></div>
  </main>`;
}

function acTitle(title,subtitle){return '<div class="ac-title"><h1>'+title+'</h1>'+(subtitle?'<p>'+subtitle+'</p>':'')+'</div>';}
// Only list books and chapters that can actually be opened on this device.
// Resolve against the current library again on tap. Sync may reorder bookmarks.
let acMarksView={back:'home',query:'',limit:32};
function acOpenMarks(back='me'){
  acMarksView={back:back==='home'?'home':'me',query:'',limit:32};
  go('allMarks');
}
function acBookMarks(){
  if(typeof rdState!=='function')return [];
  const state=rdState();
  const books=new Map(state.books.map(b=>[b.id,b]));
  const works=wrEnsureAccount()?new Map(wrState.books.map(b=>['wr__'+b.id,b])):new Map();
  const rows=[];
  for(const [id,marks] of Object.entries(state.marks||{})){
    if(!Array.isArray(marks)||!marks.length)continue;
    const work=works.get(id), book=work||books.get(id)||window.wkShortBook?.(id);
    if(!book)continue;
    const chapters=work?new Map(book.chapters.map(c=>[c.id,c])):null;
    for(const mark of marks){
      if(!mark)continue;
      const chapter=work?chapters.get(mark.chapter):rdSection(book,mark.page);
      if(chapter)rows.push({id,title:book.title,chapter:chapter.title,mark});
    }
  }
  return rows;
}
function acMarkRows(){
  const q=acMarksView.query.trim().toLocaleLowerCase();
  const rows=acBookMarks().filter(row=>!q||[row.title,row.chapter,row.mark.excerpt]
    .some(value=>String(value||'').toLocaleLowerCase().includes(q)));
  if(rdReadFault)return '<p class="ac-alert" role="alert">无法读取书签，请重新打开应用。</p>';
  if(!rows.length)return `<div class="ac-no-marks">${ic('bookmark',28)}
    <h2>${q?'没有匹配的书签':'还没有书签'}</h2>
    <p>${q?'试试不同的书名或关键词。':'阅读时，轻点右上角的书签图标，留住想重读的那一页。'}</p>
    ${q?'':'<button class="secondary" onclick="go(\'home\')">去书架</button>'}</div>`;
  return `<p class="ac-mark-count" role="status">共 ${rows.length} 枚书签</p>`+
    rows.slice(0,acMarksView.limit).map(({id,title,chapter,mark})=>
      `<button class="ac-mark" data-book="${acEsc(id)}" data-key="${acEsc(rsMarkKey(mark))}" onclick="acJumpMark(this)">
        ${ic('bookmark',18)}<span><b>${acEsc(title)}</b><small>${acEsc(chapter)}</small>
        ${mark.excerpt?'<span>'+acEsc(mark.excerpt)+'</span>':''}</span>${ic('chevron-right',16)}</button>`
    ).join('')+
    (rows.length>acMarksView.limit?'<button class="secondary ac-full" onclick="acFilterMarks()">查看更多</button>':'');
}
function acFilterMarks(query){
  if(query===undefined)acMarksView.limit+=32;
  else{acMarksView.query=query;acMarksView.limit=32;}
  document.getElementById('ac-mark-rows').innerHTML=acMarkRows();
}
function acJumpMark(button){
  const {book:id,key}=button.dataset;
  const marks=rdState().marks[id]||[],index=marks.findIndex(m=>rsMarkKey(m)===key);
  if(index<0)return go('allMarks');
  if(id.startsWith('wr__')){
    if(!wrEnsureAccount()||!wrSelectBook(id.slice(4))||
      !wrBook().chapters.some(c=>c.id===marks[index].chapter))return go('allMarks');
    wrPreviewBack='home';wrShelfBack='allMarks';rdWorkScreen={book:id};rdToolsShown=false;
    rdOpenWorkMark(index);
    return;
  }
  if(!rdBook(id))return go('allMarks');
  rdReaderBack='allMarks';rdToolsShown=false;rdState().selected=id;
  rdJumpMark(index);
}
pages.allMarks=()=>topbar('我的书签',acMarksView.back)+`<main class="pagebody ac-mark-body">
  <label class="ac-fieldbox">${ic('search',18)}<input type="search" placeholder="搜索书名、章节或原文"
    aria-label="搜索书签" value="${acEsc(acMarksView.query)}" oninput="acFilterMarks(this.value)"></label>
  <div id="ac-mark-rows">${acMarkRows()}</div></main>`;
function acSetReadGoal(){
  wkLogBack='me';wkLogDate=wkDate();go('goals');
}
function acMePage() {
  const workCount=wrEnsureAccount()?wrState.books.length:null;
  const {goal,days={}}=window.wkDays?.()||{};
  const minutes=Math.floor(Object.values(days).reduce((total,row)=>total+row.seconds,0)/60);
  const notes=window.rdNoteCount?.()||0,lists=window.wkAllLists?.().length||0;
  const theme={paper:'纸白',mist:'薄荷',dark:'夜间'}[window.rdState?.().theme]||'';
  return `<main class="pagebody ac-me">
    <header><h1>我的书房</h1>${acBase?
      `<button class="ac-bell" aria-label="消息中心" onclick="acGo('inbox')">${ic('bell',21)}</button>`:
      `<button class="ac-bell" aria-label="使用指南" onclick="acGo('guide')">${ic('book',20)}</button>`}</header>
    <button type="button" class="ac-reader-card" onclick="pfOpenEdit('me')">
      <span data-pf-portrait>${pfAvatar(pfSelf(),'ac-reader-portrait')}</span>
      <span class="ac-reader-identity">
        <strong data-pf-name>${acEsc(acLabel())}</strong>
        <small>${acBase?'账户名 · '+acEsc(acCurrent()):'周末读书 · 本地书房'}</small>
      </span>
      <span class="ac-reader-link">编辑资料 ${ic('chevron-right',15)}</span>
    </button>
    <div class="ac-library-counts">
      <button onclick="acGo('home')"><strong>${rdReadFault?'—':acShelfCount()}</strong>藏书</button>
      <button onclick="acOpenMarks('me')"><strong>${rdReadFault?'—':acBookMarks().length}</strong>书签</button>
      <button onclick="rdNotebook('me')"><strong>${notes}</strong>摘录</button>
      <button onclick="acGo('studio')"><strong>${workCount??'—'}</strong>作品</button>
    </div>
    <section class="ac-services">
      <h2>我的收藏</h2>
      ${acMenuRow('layers-3','阅读书单',"wkLists('me')",lists?lists+' 个':'')}
      ${typeof wkOpenSavedCalls==='function'?acMenuRow('bookmark','收藏的征稿','wkOpenSavedCalls()'):''}
      ${typeof wkOpenAdvisor==='function'?acMenuRow('sparkles','周末先生','wkOpenAdvisor()'):''}
    </section>
    <section class="ac-services">
      <h2>偏好设置</h2>
      ${acMenuRow('chart-column','阅读目标','acSetReadGoal()',goal?goal+' 分钟':'')}
      ${typeof wkWritingGoal==='function'?acMenuRow('feather','写作目标','wkWritingGoal()',wkWritingTarget().toLocaleString()+' 字'):''}
      ${acRow('type','阅读排版','readSettings',theme)}
      ${acRow('book','使用指南','guide')}
    </section>
    <section class="ac-services">
      <h2>阅读与存储</h2>
      ${acMenuRow('calendar-days','阅读日历',"wkLog('me')",'连续 '+(window.wkStreak?.(days)||0)+' 天 · 累计 '+minutes.toLocaleString()+' 分钟')}
      ${acRow('hard-drive','本机存储','storage')}
      ${acRow('file-output','阅读资料备份','readingBackup')}
      ${acRow('archive','作品备份','wrBackup')}
    </section>
    <section class="ac-services">
      <h2>账号与服务</h2>
      ${acRow('user-round','账号信息','account')}
      ${acBase?acRow('bell','消息中心','inbox'):''}
      ${acRow('message-square','意见反馈','feedback')}
      ${acBase?acRow('download','检查更新','release',Android.versionName?.()||''):''}
      ${acRow('trash-2','注销账号','deleteAccount')}
      ${acRow('log-out','退出登录','logout')}
    </section>
  </main>${tabs('me')}`;
}
pages.guide=()=>topbar('使用指南','me')+`<main class="pagebody ac-detail">
  <div class="ac-title"><h1>从书架开始</h1><p>周末读书 ${acEsc(Android.versionName?.()||'')}</p></div>
  ${[
    ['如何把摘录和书单带到新手机？','在「我的 → 阅读资料备份」导出文件，再在新设备选择文件，核对数量后合并。备份里没有图书正文，需要另外导入或从云端取回原书。'],
    ['第一本书从哪里来？','轻点书架右上角的「导入图书」，选择无加密的文字版 EPUB 或 TXT。也可以在「选读」里打开内置短篇。书名旁的更多按钮可以设置读完状态、加入书单。'],
    ['怎样记下喜欢的句子？','在正文中长按选中文字，或轻点页面后从「摘录」选择本页句子。你可以选颜色、写批注，从书架的「摘录」找回原文。'],
    ['睡前如何听书？','从书架的耳机按钮或阅读页进入听书，选择播讲人和倍速后播放。可以设置定时停止，切到后台也会暂停。本机朗读需要已安装中文语音包。'],
    ['如何找回误删的章节？','打开「写作」里的回收站，找到对应作品或章节后恢复。重要书稿建议定期从「作品备份」导出，另存一份。'],
    ['哪些资料保存在本机？',acBase?'书单、读完状态、阅读日历与摘录仅保存在本机。账号资料、作品、阅读进度和书签可联网同步。导入书默认归档至系统书库，运营人员可查看和下载。在「书架 → 云端 → 同步设置」可以暂停后续上传。已归档的文件仍会保留。':'当前是本机账号，书架、作品、目标和笔记仅保存在这台设备。清除应用数据前请导出作品。'],
    ...(acBase?[['使用 AI 与云端朗读会发送什么？','使用 AI 会将本次任务所需的文本和提示发送到模型服务。云端朗读会按句发送正文。请先确认内容适合发送；本机朗读不需要发送正文。']]:[])
  ].map(([q,a])=>`<details class="ac-notice"><summary>${q}</summary><p>${a}</p></details>`).join('')}
  <button class="secondary rdWide" onclick="acGo('feedback')">遇到其他问题，提交反馈</button></main>`;

async function acCheckRelease(){
  const box=document.getElementById('reader-release');
  try{
    const latest=await acApi('app/version',undefined,acSession);
    if(!box.isConnected)return;
    const available=latest.code>Android.versionCode() && latest.size>0;
    box.innerHTML=acTitle(available?'发现新版本 '+acEsc(latest.version):'已是最新版本','')+
      '<p>当前版本 '+acEsc(Android.versionName?.()||Android.versionCode())+' ／ 最新版本 '+acEsc(latest.version)+'</p><p>'+acEsc(latest.changes)+'</p>'+(available?'<button type="button" class="primary" onclick="Android.downloadUpdate()">下载更新</button>':'');
  }catch(e){if(box.isConnected)box.textContent=e.message;}
}
async function acLoadInbox(){
  const box=document.getElementById('reader-inbox'), session=acSession;
  if(!box || !session)return;
  try{
    const {items}=await acApi('inbox?version='+Android.versionCode(),undefined,session);
    if(!box.isConnected || session!==acSession)return;
    box.innerHTML=items.map(n=>'<details class="ac-notice" data-id="'+Number(n.id)+'" ontoggle="wkReadNotice(this)"><summary>'+acEsc(n.title)+' <small>'+(n.read?'已读':'未读')+'</small></summary><small>'+acEsc(new Date(n.created).toLocaleString('zh-CN'))+'</small><p>'+acEsc(n.body)+'</p></details>').join('')||'<p>暂无消息</p>';
    if(items.length)acApi('inbox/impressions?version='+Android.versionCode(),{ids:items.map(n=>n.id)},session).catch(()=>{});
  }catch(e){
    if(!box.isConnected || session!==acSession)return;
    box.textContent=e.message;
    const retry=document.createElement('button');
    retry.className='secondary';retry.textContent='重新读取';retry.onclick=acLoadInbox;box.append(retry);
  }
}
Object.assign(pages,{
  release:()=>topbar('检查更新','me')+'<main class="pagebody ac-auth" id="reader-release">正在查询…</main>',
  inbox:()=>topbar('消息中心','me')+'<main class="pagebody ac-auth" id="reader-inbox" aria-live="polite">正在读取消息…</main>',
  login:acSignInPage,
  register:()=>topbar('注册','login')+'<main class="pagebody ac-auth">'+acTitle('注册账号',(acBase?'导入图书默认同步至运营后台，可在「云端藏书」的「同步设置」中关闭。自创作品自动保存到云端，换设备可继续写作。':'账号、书籍和草稿都保存在这台设备。'))+'<form onsubmit="event.preventDefault();acSignUp(this)">'+acField('user','账户名',{placeholder:'4–24 位字母、数字或下划线',complete:'username',min:4,max:24})+acField('password','密码',{placeholder:'设置至少 8 位密码',password:true,complete:'new-password',min:8})+acField('confirmation','确认密码',{placeholder:'再次输入密码',password:true,complete:'new-password',min:8})+acAlert()+'<button type="submit" class="primary ac-full ac-submit">创建账号</button></form></main>',
  recoveryCode:()=>'<main class="pagebody ac-auth"><div class="ac-successicon">'+ic('key-round',26)+'</div>'+acTitle('保存你的恢复码','忘记密码时，用账号和这组恢复码重设密码。')+'<div class="ac-code">'+acEsc(acRecovery)+'</div><p class="ac-note">请抄下或截图保存，离开此页后将隐藏恢复码。</p><button class="primary ac-full ac-submit" onclick="acRecovery=\'\';acGo(\'home\')">已保存，进入书架</button></main>',
  recover:()=>topbar('找回密码',acRecoverBack)+'<main class="pagebody ac-auth">'+acTitle('重设密码','使用注册时保存的恢复码验证身份。')+'<form onsubmit="event.preventDefault();acReset(this)">'+acField('user','账户名',{value:acLoginName,complete:'username',max:24})+acField('recovery','恢复码',{placeholder:'输入保存的四组字符',max:24})+acField('password','新密码',{placeholder:'设置至少 8 位新密码',password:true,complete:'new-password',min:8})+acAlert()+'<button type="submit" class="primary ac-full ac-submit">重设密码</button></form></main>',
  me:acMePage,
  deleteAccount:()=>topbar('注销账号','me')+'<main class="pagebody ac-auth">'+
    acTitle('永久注销账号','将删除账号 <strong>'+acEsc(acCurrent())+'</strong> '+(acBase?
      '的个人云端书稿、书架、好友关系和聊天记录，并清除本机账号资料。系统书库已收录的书籍文件和好友已另存的副本会保留。':
      '的登录资料、书架、阅读进度和创作草稿。已导出到手机的文件会保留。'))+
    '<form onsubmit="event.preventDefault();acDeleteAccount(this)">'+acField('password','验证当前密码',{password:true,complete:'current-password'})+
    '<label class="ac-delete-ack"><input type="checkbox" name="acknowledge" required>我了解注销后无法恢复账号和作品</label>'+acAlert()+
    '<button type="submit" class="primary ac-full ac-delete-submit">确认永久注销</button><button type="button" class="secondary ac-full ac-follow" onclick="acGo(\'me\')">保留账号</button></form></main>',
  account:()=>topbar('账号信息','me')+`<main class="pagebody ac-detail">
    <button type="button" class="ac-profile" onclick="pfOpenEdit('account')">
      <span data-pf-portrait>${pfAvatar(pfSelf(),'ac-avatar')}</span>
      <span><strong data-pf-name>${acEsc(acLabel())}</strong><small>编辑读者资料</small></span>
      ${ic('chevron-right',18)}
    </button>
    <dl class="ac-dl">
      <div><dt>账户名</dt><dd>${acEsc(acCurrent())}</dd></div>
      <div><dt>登录方式</dt><dd>账号密码</dd></div>
    </dl>
    <div class="ac-services">${acRow('key-round','重设密码','recover','','account')}</div>
  </main>`,
  logout:()=>topbar('退出登录',acLogoutBack)+'<main class="pagebody ac-auth"><div class="ac-successicon">'+ic('log-out',26)+'</div>'+acTitle('退出当前账号？',acBase?'已存云端的作品可以在其他设备登录 '+acEsc(acCurrent())+' 后继续编辑。退出前会尝试保存待同步的书稿。':'书架、阅读进度和草稿会保留在这台设备，再次登录同一账号即可继续。')+'<button class="primary ac-full ac-submit" onclick="acLogout(this)">确认退出</button><button class="secondary ac-full ac-follow" onclick="acGo(acLogoutBack)">留在这里</button></main>',
  storage:()=>topbar('本机存储','me')+'<main class="pagebody ac-detail"><div class="ac-storagehead"><span class="ac-storageico">'+ic('hard-drive',27)+'</span><div><h1>本机书库</h1><p>归属账号 '+acEsc(acCurrent())+'</p></div></div><div class="ac-group"><h2>资料管理</h2>'+acRow('book-open','书架藏书','home',acShelfCount()+' 本')+acRow('notebook-pen','我的草稿','studio')+acRow('archive','作品备份','wrBackup')+acRow('trash-2','回收站','trash','','storage')+'</div><p class="ac-note">书和草稿保存在当前设备。换账号会打开各自的书库，清除应用数据会移除本机资料。</p></main>',
  feedback:()=>topbar('意见反馈','me')+'<main class="pagebody ac-auth">'+acTitle('写下你的反馈','遇到问题时，请说明你刚才在哪一页、做了什么操作。')+'<form onsubmit="event.preventDefault();acSendFeedback(this)"><label class="ac-field" for="ac-category">反馈类型</label><button type="button" class="ac-select" name="category" id="ac-category" aria-haspopup="dialog" onclick="acPickCategory(this)" value="'+acFeedbackTypes[0]+'"><span>'+acFeedbackTypes[0]+'</span>'+ic('chevron-down',16)+'</button><label class="ac-field" for="ac-feedback">反馈内容</label><textarea class="ac-textarea" name="feedback" id="ac-feedback" placeholder="请输入反馈内容" maxlength="500" required oninput="acNode(\'count\').textContent=this.value.length+\' / 500\'"></textarea><div class="ac-count" id="ac-count">0 / 500</div>'+(acBase?wkDiagnosticConsent():'')+acAlert()+'<button class="primary ac-full ac-submit" type="submit">提交反馈</button></form>'+(acBase?acRow('message-square','我的反馈与申诉','myTickets'):'')+'</main>',
  feedbackDone:()=>topbar('意见反馈','me')+'<main class="pagebody ac-auth"><div class="ac-successicon">'+ic('check',26)+'</div>'+acTitle('已记录反馈',acFeedbackStatus)+'<button class="primary ac-full ac-submit" onclick="acGo(\'me\')">返回我的</button></main>'
});
