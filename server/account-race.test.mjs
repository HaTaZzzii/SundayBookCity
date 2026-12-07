import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import vm from 'node:vm';

const source = readFileSync(new URL('../app/src/main/assets/account.js',import.meta.url),'utf8');
function form(name,password,recovery='') {
  const button = {disabled:false};
  const fields = {user:name,password,confirmation:password,recovery};
  return {isConnected:true, querySelector:() => button,
    elements:Object.fromEntries(Object.entries(fields).map(([k,value]) => [k,{value}]))};
}
// Run the actual form handlers against the synchronous Android bridge contract.
// A per-value gate can hold one hash until a second form finishes writing.
function device(records,base='') {
  const routes = [], message = {}, gates = new Map();
  const context = vm.createContext({
    pages:{}, crypto:webcrypto, TextEncoder, AbortController, setTimeout, clearTimeout, document:{addEventListener(){},getElementById:() => message},
    window:{addEventListener(){}}, go:route => routes.push(route),
    Android:{apiBase:()=>base,loadData:k=>records.get(k)||'',saveData(k,v){records.set(k,v);return true;}},
    async controlledHash(value,salt) {
      const gate = gates.get(value);
      if (gate) { gate.enter(); await gate.wait; }
      return salt+'.'+value;
    }
  });
  vm.runInContext(source+'\nacProof = controlledHash;',context);
  function block(value) {
    const entered = Promise.withResolvers(), release = Promise.withResolvers();
    gates.set(value,{enter:entered.resolve,wait:release.promise});
    return {entered:entered.promise,release:release.resolve};
  }
  return {context,routes,message,block,rows:()=>JSON.parse(records.get('auth.device.accounts')||'{}')};
}

test('并发注册两个账号均可保留，同名账号仅创建一次',async () => {
  const records = new Map(), a = device(records), b = device(records);
  const hold = a.block('first-pass'), first = a.context.acSignUp(form('first','first-pass'));
  await hold.entered;
  await b.context.acSignUp(form('second','second-pass'));
  hold.release(); await first;
  assert.deepEqual(Object.keys(a.rows()).sort(),['first','second']);
  const duplicate = a.block('slow-credential'), pending = a.context.acSignUp(form('shared','slow-credential'));
  await duplicate.entered; await b.context.acSignUp(form('shared','fast-credential'));
  const before = a.rows().shared;
  duplicate.release(); await pending;
  assert.deepEqual(a.rows().shared,before);assert.match(a.message.textContent,/已经存在/);
});

test('重设密码与注册交错时保留新增账号，已失效的密码不能在校验中途登录',async () => {
  const records = new Map(), a = device(records), b = device(records);
  await a.context.acSignUp(form('first','first-pass'));
  const code = vm.runInContext('acRecovery',a.context);
  const hash = a.block('changed-pass'), reset = a.context.acReset(form('first','changed-pass',code));
  await hash.entered;
  await b.context.acSignUp(form('second','second-pass'));
  const check = b.block('first-pass'), oldLogin = b.context.acSignIn(form('first','first-pass'));
  await check.entered;
  hash.release(); await reset; check.release(); await oldLogin;
  assert.deepEqual(Object.keys(a.rows()).sort(),['first','second']);
  assert.equal(b.context.acCurrent(),'second');assert.match(b.message.textContent,/账号或密码有误/);
  await a.context.acSignIn(form('first','changed-pass'));assert.equal(a.context.acCurrent(),'first');
});

test('离开注册、登录和找回密码表单后，旧请求不能切换账号、改密或替新表单报错',async () => {
  const records = new Map(), a = device(records);
  await a.context.acSignUp(form('first','first-pass'));
  const code = vm.runInContext('acRecovery',a.context), original = a.rows().first;
  const scenarios = [
    ['acSignUp',form('second','slow-register'),'slow-register'],
    ['acReset',form('first','slow-reset',code),'slow-reset'],
    ['acSignIn',form('first','first-pass'),'first-pass'],
    ['acSignIn',form('first','wrong-pass'),'wrong-pass']
  ];
  a.routes.length=0;
  for (const [handler,oldForm,v] of scenarios) {
    const hold = a.block(v), operation = a.context[handler](oldForm);
    await hold.entered; oldForm.isConnected=false; hold.release(); await operation;
  }
  assert.deepEqual(a.rows(),{first:original});assert.deepEqual(a.routes,[]);assert.equal(a.message.textContent,undefined);
});

test('已离开的在线注册只在下次验证同一账号后展示恢复码',async () => {
  const a = device(new Map(),'https://reader.example.com');
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  const reply = {id:'reader-id',name:'first',expires:Date.now()+3600000,token:'test-token'};
  a.context.fetch = async path => {
    if (path.endsWith('/register')) {entered.resolve(); await release.promise;}
    return {ok:true,json:async()=>({...reply,recovery:'TEST-ONLY-CODE'})};
  };
  const old = form('first','first-pass'), pending = a.context.acSignUp(old);
  await entered.promise; old.isConnected=false; release.resolve(); await pending;
  assert.deepEqual(a.routes,[]);assert.equal(a.context.acCurrent(),'');
  await a.context.acSignIn(form('first','first-pass'));
  assert.equal(a.context.acCurrent(),'first');assert.deepEqual(a.routes,['recoveryCode']);
  assert.equal(vm.runInContext('acRecovery',a.context),'TEST-ONLY-CODE');
});
