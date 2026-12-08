const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {randomBytes}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const script=readFileSync(join(__dirname,'../app/src/main/assets/reading-sync.js'),'utf8');
function client(service,state,owner='reader'){
  const ctx=vm.createContext({acBase:'https://example.invalid',acSession:{id:owner},rdReadFault:false,rdLayout:null,
    rdCurrentRoute:'other',rdState:()=>state,rdSave:()=>true,rdSampleBook:{id:'sample-mountain'},
    acRandom:n=>randomBytes(n).toString('hex'),acSessionActive:()=>true,
    setTimeout:()=>1,clearTimeout(){},window:{addEventListener(){}},document:{hidden:false,addEventListener(){}},navigator:{onLine:true},
    acApi:async(_path,body,session)=>service.sync(session.id,body)});
  vm.runInContext(script,ctx);ctx.rsSwitch();
  return ctx;
}
test('旧位置迁移、离线翻页与书签、云端取回、请求中再次修改',async t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id TEXT PRIMARY KEY);INSERT INTO users VALUES('reader')");
  const service=(await import('../server/reading-state.mjs')).createReadingState(db);
  const id='a'.repeat(64),alias='b'.repeat(64),make=()=>({books:[],positions:{},marks:{}});
  const a=make();a.books.push({id});a.positions[id]={page:5,anchor:67};a.marks[id]=[{page:2,anchor:0,offset:45}];
  const ca=client(service,a);
  await ca.rsFlush();
  assert.equal(a.readingSync.cursor,2);
  ca.acApi=async()=>{throw Error('offline');};
  const later={page:6,anchor:93,progress:50};
  ca.rsPosition(id,later);ca.rsMarkEdits(id,a.marks[id],[]);
  await ca.rsFlush();
  assert.equal(Object.keys(a.readingSync.dirty).length,2);
  const reopened=client(service,a);
  await reopened.rsFlush();
  assert.equal(Object.keys(a.readingSync.dirty).length,0);
  const b=make(),cb=client(service,b);
  await cb.rsFlush();assert.equal(b.positions[id],undefined);
  const restored={id:alias,cloudKey:id};b.books.push(restored);
  await cb.rsRestore(restored);
  assert.equal(b.positions[alias].anchor,93);assert.equal(b.marks[alias].length,0);
  let resolve;
  cb.acApi=(_p,body,session)=>new Promise(done=>{resolve=()=>done(service.sync(session.id,body));});
  cb.rsPosition(alias,{page:7,anchor:1});const running=cb.rsFlush();
  cb.rsPosition(alias,{page:2,anchor:4});resolve();await running;
  assert.ok(b.readingSync.dirty[id+'|pos']);
  const reb=client(service,b);await reb.rsFlush();await reopened.rsFlush();
  assert.equal(a.positions[id].page,2);
  const stale=make(),cc=client(service,stale);
  stale.books.push({id});cc.rsPosition(id,{page:0,anchor:0,progress:0},true);
  await cc.rsFlush();assert.equal(stale.positions[id].page,2);
  cc.navigator.onLine=false;await cc.rsRestore({id});assert.equal(stale.positions[id].anchor,4);
});
