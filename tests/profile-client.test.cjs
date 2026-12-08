const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const profile=new vm.Script(fs.readFileSync(path.join(__dirname,'../app/src/main/assets/profile.js'),'utf8'));
const A={id:'a',name:'account_a'},B={id:'b',name:'account_b'},photo='data:image/jpeg;base64,/9j/2Q==';
function device(base='',store=new Map()){
  const nodes=new Map(), calls=[];
  function node(id){
    if(!nodes.has(id))nodes.set(id,{isConnected:true});return nodes.get(id);
  }
  const c={acBase:base,acSession:{...A,id:base?A.id:''},pages:{},current:'me',setTimeout,clearTimeout,AbortController,
    document:{getElementById:node,querySelector(){return null;},querySelectorAll:()=>[]},
    acSessionActive:()=>!!c.acSession,acCurrent:()=>c.acSession?.name||'',acCanFlush:()=>!!base && !!c.acSession,
    acLocalKey:k=>k+':'+(c.acSession?.name||'signedout'),acRead:(k,d)=>store.has(k)?JSON.parse(store.get(k)):d,
    acStore:(k,v)=>store.set(k,JSON.stringify(v)),acEsc:s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),
    ic:()=>'',topbar:()=>'',Android:{pickAvatar(){calls.push('picker');}},addEventListener(){},
    go(id){let prev=c.current;c.current=id;c.pages[id]?.();c.pfAfterRender(id,prev);}};
  c.window=c;vm.createContext(c);profile.runInContext(c);c.pfSwitchUser();
  return {c,calls,store,node,run:s=>vm.runInContext(s,c),
    input(name){vm.runInContext('pfDraft.typed = true',c);return {elements:{displayName:{value:name}}};},
    switchTo(s){c.acSession=s;c.pfSwitchUser();c.current='me';}};
}
const tick=()=>new Promise(setImmediate);
test('device profile persists after restart, restores the avatar picker and isolates accounts',async()=>{
  const d=device(),{c}=d;c.pfOpenEdit('me');d.run("pfDraft.name='原名草稿';pfDraft.typed=true");
  c.pfPick();const context=c.pfCapturePicker();assert.equal(context.profile.name,'原名草稿');
  c.pfSwitchUser();assert.equal(c.pfResumePicker(context),true);
  c.avatarPicked(photo,'');assert.equal(d.run('pfDraft.photo'),photo);
  c.pfPick();c.avatarPicked('','');assert.equal(d.run('pfDraft.photo'),photo);
  await c.pfSave(d.input('  松林  '));assert.equal(c.current,'me');
  const next=device('',d.store);
  assert.equal(next.c.pfSelf().name,A.name);assert.equal(next.c.pfSelf().displayName,'松林');
  assert.match(next.c.pfAvatar(next.c.pfSelf(),'ac-avatar'),/data:image\/jpeg/);
  d.switchTo({...B,id:''});assert.equal(c.pfResumePicker(context),false);
  assert.equal(c.pfSelf().displayName,B.name);assert.equal(c.pfSelf().photo,'');
});
test('server profile edits submit changed fields and a delayed load cannot replace a saved profile',async()=>{
  const d=device('https://fake.invalid'),{c}=d;
  let respond,stored={...A,displayName:'林间',avatarVersion:''};const payloads=[];
  c.acApi=(_,body)=>body===undefined?new Promise(r=>{respond=r;}):Promise.resolve((payloads.push({...body}),
    stored={...stored,displayName:body.displayName||stored.displayName,avatarVersion:body.avatar?'a'.repeat(64):stored.avatarVersion}));
  c.pfOpenEdit('account');await c.pfSave(d.input('山河'));assert.deepEqual(payloads,[{displayName:'山河'}]);
  respond({...A,displayName:'旧资料',avatarVersion:''});await tick();assert.equal(c.pfSelf().displayName,'山河');
  c.pfOpenEdit('me');c.pfPick();c.avatarPicked(photo,'');
  await c.pfSave({elements:{displayName:{value:'山河'}}});assert.deepEqual(payloads[1],{avatar:photo});
  assert.equal(c.pfSelf().photo,photo);assert.equal(c.pfSelf().name,A.name);
});
test('rejected saves keep staged edits; a late response cannot write into a different account',async()=>{
  const d=device('https://fake.invalid'),{c}=d;
  let finish;c.acApi=async(_,body)=>body?Promise.reject(Error('连接失败')):{...A,displayName:A.name,avatarVersion:''};
  c.pfOpenEdit('me');await tick();c.pfPick();c.avatarPicked(photo,'');
  await c.pfSave(d.input('雨声'));assert.equal(c.current,'editProfile');assert.equal(c.pfSelf().photo,'');
  assert.equal(d.run('pfDraft.photo'),photo);assert.equal(d.node('pf-notice').textContent,'连接失败');
  c.acApi=()=>new Promise(r=>{finish=r;});const saving=c.pfSave(d.input('雨声'));
  d.switchTo(B);finish({...A,displayName:'雨声',avatarVersion:'a'.repeat(64)});await saving;
  assert.equal(c.pfSelf().displayName,B.name);assert.equal(c.pfSelf().photo,'');
});
