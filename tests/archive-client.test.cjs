// Focus on a privacy boundary and the races between typing, account changes and native upload callbacks.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const script=new vm.Script(fs.readFileSync(path.join(__dirname,'../app/src/main/assets/archive.js'),'utf8'));
function app(){
  const store=new Map(),calls=[];
  let next=0;
  const imported={id:'source',title:'山间',author:'佚名',added:10};
  const c={acBase:'https://example.invalid',acSession:{id:'A'},current:'studio',pages:{},navigator:{onLine:true},
    setTimeout:()=>1,clearTimeout(){},go(){},alert(){},acSessionActive:()=>true,acRandom:()=>String(++next).padStart(32,'0'),
    document:{hidden:false,addEventListener(){},querySelector(){return null;}},addEventListener(){},
    acLocalKey:key=>key+':'+c.acSession.id,acRead:(key,def)=>store.has(key)?JSON.parse(store.get(key)):def,
    acStore:(key,data)=>store.set(key,JSON.stringify(data)),acApi:async path=>({resource:{id:path.split('/')[1]}}),rdState:()=>({books:[imported]}),
    wrEnsureAccount:()=>true,wrState:{books:[{id:'book',edited:10,title:'诗集',chapters:[{title:'第一章',body:'河流'}]}]},
    Android:{archiveRun:(id,owner,action,json)=>calls.push({id,owner,action,info:JSON.parse(json)})}};
  c.window=c;vm.createContext(c);script.runInContext(c);c.arSwitchUser();
  return {c,calls,store,imported};
}
test('imported originals require consent and a reselected source is uploaded as a new revision',async()=>{
  const {c,calls,imported}=app();
  c.arAfterRender('home');await c.arFlush();assert.equal(calls.length,0);
  c.arControl(true,true);const first=c.arFlush();
  assert.equal(calls[0].info.kind,'import');
  imported.archiveRevision=11;
  c.arResult(calls[0].id,{id:'first'},'');await first;
  assert.equal(c.arPending().length,1);
  const revised=c.arShareBook('import','source');
  assert.equal(calls[1].info.revision,11);
  c.arResult(calls[1].id,{id:'second'},'');await revised;
  assert.equal((await c.arShareBook('import','source')).id,'second');
  await c.arFlush();assert.equal(calls.length,2);
  c.acSession={id:'B'};c.arSwitchUser();await c.arFlush();assert.equal(calls.length,2);
});
test('failed native uploads remain pending and late callbacks cannot update another account',async()=>{
  const {c,calls,store}=app();c.arControl(true,false);
  const first=c.arFlush();c.arResult(calls[0].id,null,'网络中断');await first;
  assert.equal(c.arPending().length,1);
  const pending=c.arShareBook('import','source');
  c.acSession={id:'B'};c.arSwitchUser();
  await assert.rejects(pending,/账号已切换/);
  c.arResult(calls[1].id,{id:'late'},'');
  assert.equal(store.has('archives-v1:B'),false);
  c.acSession={id:'A'};c.arSwitchUser();
  assert.equal(c.arPending().length,1);
});

test('sharing a superseded cached resource reuploads the selected snapshot and reserves it',async()=>{
  const {c,calls}=app();
  const first=c.arShareBook('work','book');c.arResult(calls[0].id,{id:'old'},'');await first;
  c.acApi=async()=>{c.wrState.books[0].chapters[0].body='later';throw Object.assign(Error(),{status:404});};
  const second=c.arShareBook('work','book');
  await new Promise(setImmediate);
  assert.equal(calls[1].info.pin,'1');
  assert.equal(calls[1].info.book.chapters[0].body,'河流');
  c.arResult(calls[1].id,{id:'pinned'},'');
  assert.equal((await second).id,'pinned');
});
