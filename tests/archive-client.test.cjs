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
test('imported originals sync by default and a reselected source is uploaded as a new revision',async()=>{
  const {c,calls,imported}=app();
  c.arAfterRender('home');const first=c.arFlush();
  assert.equal(calls[0].info.kind,'import');
  imported.archiveRevision=11;
  c.arResult(calls[0].id,{id:'first'},'');await first;
  assert.equal(c.arPending().length,1);
  const revised=c.arShareBook('import','source');
  assert.equal(calls[1].info.revision,11);
  c.arResult(calls[1].id,{id:'second'},'');await revised;
  assert.equal((await c.arShareBook('import','source')).id,'second');
  await c.arFlush();assert.equal(calls.length,2);
  c.acSession={id:'B'};c.arSwitchUser();
  assert.equal(c.arPending().length,1); // The previous account's acknowledgement is private.
});
test('failed native uploads remain pending and late callbacks cannot update another account',async()=>{
  const {c,calls,store}=app();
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

test('an explicit pause survives login and stays separate from a new account default',async()=>{
  const {c,calls,store}=app();
  store.set('archives-v1:A',JSON.stringify({enabled:false,prompted:true,sent:{}}));
  c.arSwitchUser();await c.arFlush();assert.equal(calls.length,0);
  c.arControl(true);assert.equal(c.arCanSync(),true);
  c.arControl(false);c.arSwitchUser();assert.equal(c.arCanSync(),false);
  c.acSession={id:'B'};c.arSwitchUser();assert.equal(c.arCanSync(),true);
  c.navigator.onLine=false;await c.arFlush();assert.equal(calls.length,0);
});

test('a cloud text fallback retains its original library key, resumes before opening, and does not upload a duplicate',async()=>{
  const {c,calls}=app(),bookKey='a'.repeat(64),digest='b'.repeat(64),opened=[],restored=[];
  const shelf={books:[],positions:{},marks:{}};
  const resource={id:'remote-one',cloudKey:bookKey,digest,format:'txt',original:0,encoding:'UTF-8',filename:'副本.txt',
    size:30,revision:41,title:'云端书名',author:'作者'};
  const nodes=new Map();
  c.current='cloudShelf';c.rdState=()=>shelf;c.rdSave=()=>true;
  c.ic=()=>'';c.rdBytes=String;c.rdEsc=String;c.rdParseResult=v=>v;c.rdShelfItem=b=>({...b});
  c.rdInstallEdition=item=>{shelf.books=[item];return true;};
  c.document.getElementById=id=>{if(!nodes.has(id))nodes.set(id,{isConnected:true});return nodes.get(id);};
  c.acApi=async()=>({items:[resource],page:1,pageSize:40,total:1});
  c.rdOpen=id=>opened.push(id);
  c.rsRestore=async b=>{assert.equal(opened.length,0);restored.push(b.cloudKey);};
  new vm.Script(fs.readFileSync(path.join(__dirname,'../app/src/main/assets/cloud-shelf.js'),'utf8')).runInContext(c);
  await c.arLoadShelf();
  const pending=c.arShelfSelect(0);
  const duplicate=c.arShelfSelect(0);
  assert.equal(calls.length,1);assert.equal(calls[0].info.mode,'cloud');
  c.arResult(calls[0].id,{id:digest,title:'副本',kind:'TXT'},'');
  await Promise.all([pending,duplicate]);
  assert.deepEqual(opened,[digest]);assert.deepEqual(restored,[bookKey]);
  assert.equal(shelf.books[0].title,'云端书名');assert.equal(shelf.books[0].hasOriginal,false);
  assert.equal(c.arPending().length,0);
  await c.arShelfSelect(0);assert.equal(calls.length,1);
  assert.equal(c.arLocalCopy({...resource,original:1}),undefined);
});
test('phone file size rejection stops before upload and exposes a readable error',async()=>{
  const {c,calls}=app();
  c.Android.archiveChoose=job=>c.arResult(job,null,'SHARED_FILE_TOO_LARGE');
  await assert.rejects(c.arPickFile(),e=>e.code==='SHARED_FILE_TOO_LARGE' && /32 MB/.test(e.message));
  assert.equal(calls.length,0);
});
