const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {webcrypto}=require('node:crypto');

function device(records=new Map(),online=false) {
  const docs={};
  const event={};
  const context={
    Android:{apiBase:()=>online?'https://reader.test':'',loadData:k=>records.get(k)||'',saveData(k,v){records.set(k,v);return true;},
      eraseAccountData(scope){for(const key of records.keys())if(key.endsWith(':'+scope))records.delete(key);return true;}},
    document:{hidden:true,addEventListener:(name,fn)=>{event[name]=fn;},getElementById:(id)=>docs[id]??={}},
    pages:{},go:p=>context.screen=p,addEventListener(){},crypto:webcrypto,TextEncoder,AbortController,setTimeout,clearTimeout
  };
  context.window=context;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../app/src/main/assets/account.js'),'utf8'),context);
  return {a:context,records,docs,event,run:expr=>vm.runInContext(expr,context)};
}
function form(name,password,acknowledged=true){
  const button={disabled:false};
  return {elements:{user:{value:name},password:{value:password},confirmation:{value:password},acknowledge:{checked:acknowledged}},querySelector:()=>button,isConnected:true};
}
test('本机注销验证密码和影响确认，清理中断后重启继续且同名新账号为空',async()=>{
  const {a,records,run,docs}=device();
  const accountForm=form('reader','bookspassword');
  await a.acSignUp(accountForm);
  records.set('manuscripts-v1:device.reader','old draft');
  records.set('manuscripts-v1:device.other','other draft');
  await a.acDeleteAccount(form('reader','wrong123'));
  assert.equal(a.acCurrent(),'reader');assert.match(docs['ac-message'].textContent,/密码/);
  await a.acDeleteAccount(form('reader','bookspassword',false));
  assert.equal(a.acCurrent(),'reader');
  a.Android.eraseAccountData=()=>false;
  await a.acDeleteAccount(accountForm);
  assert.equal(a.acCurrent(),'');
  assert.ok(JSON.parse(records.get('auth.session.device.erasure')));
  const reopened=device(records);
  reopened.event.DOMContentLoaded();
  assert.equal(records.has('manuscripts-v1:device.reader'),false);
  assert.equal(records.get('manuscripts-v1:device.other'),'other draft');
  assert.equal(JSON.parse(records.get('auth.device.accounts')).reader,undefined);
  await reopened.a.acSignUp(accountForm);
  assert.equal(reopened.a.acCurrent(),'reader');
});
test('注销确认丢失后凭过期删除会话通知清理对应账号，保留其他账号',async()=>{
  const {a,records}=device(new Map(),true);
  const s={base:'https://reader.test',id:'9f862e2f-4326-49ae-8254-50aadf813ca6',name:'reader',token:'secret',expires:Date.now()+60000};
  a.acSwitch(s);
  records.set('archives-v1:remote.'+s.id,'old');records.set('archives-v1:remote.other','other');
  a.fetch=async()=>({ok:false,status:410,json:async()=>({error:'账号已注销。'})});
  await assert.rejects(a.acApi('session',undefined,s),/注销/);
  assert.equal(a.acCurrent(),'');assert.equal(a.screen,'login');
  assert.equal(records.has('archives-v1:remote.'+s.id),false);
  assert.equal(records.get('archives-v1:remote.other'),'other');
});
