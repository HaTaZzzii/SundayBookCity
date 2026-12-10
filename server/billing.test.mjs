import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {billingFor} from './billing.mjs';
import {createAi} from './ai.mjs';
import {createVoice} from './voice.mjs';

const text={task:'polish',text:'测试正文不应写入流水。'};
const ok=()=>Response.json({output_text:'完成润色',status:'completed',output:[{type:'message',content:[{type:'output_text',text:'完成润色'}]}],usage:{input_tokens:1000,output_tokens:200}});
const signal=new AbortController().signal;
function fixture(t){
  const db=new DatabaseSync(':memory:');
  db.exec("PRAGMA foreign_keys=ON;CREATE TABLE users(id TEXT PRIMARY KEY,joined TEXT);INSERT INTO users VALUES('alice','2026-01-01'),('bob','2026-01-01');");
  t.after(()=>db.close());
  const billing=billingFor(db);
  const change=body=>billing.modify({...body,reason:'验收'});
  const details=filter=>billing.details(new URLSearchParams(filter)).items;
  return {db,billing,change,details};
}

test('in-flight calls keep the dispatched model and pricing version; site reservation, invoices and rule rollback',async t=>{
  const {db,billing,change,details}=fixture(t);
  let resolveRequest,upstream;
  const ai=createAi(db,{env:{ARK_API_KEY:'fixture-secret'},fetchImpl:async (_,opts)=>{
    upstream=JSON.parse(opts.body); return await new Promise(r=>resolveRequest=r);
  }});
  createVoice(db,{env:{}});
  change({action:'config',kind:'text',value:{model:'ep-fixture',site:1,inputRate:2,outputRate:8}});
  const first=ai.generate('alice','text',text,signal);
  await assert.rejects(ai.generate('bob','text',text,signal),{status:429});
  assert.equal(upstream.model,'ep-fixture');
  assert.equal(details({status:'running'}).length,1);
  change({action:'config',kind:'text',value:{site:9,inputRate:20,outputRate:80}});
  resolveRequest(ok());await first;
  const success=details({owner:'alice',model:'ep-fixture',task:'polish',status:'success'})[0];
  assert.equal(success.estimate,0.0036);
  assert.equal(success.price_version,1);
  assert.equal(details({status:'rejected'})[0].owner,'bob');
  assert.equal(db.prepare("SELECT requests FROM ai_daily_usage WHERE scope='site'").get().requests,1);
  const day=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  change({action:'invoice',kind:'text',target:day,value:0.004});
  const snapshot=billing.summary(7);
  assert.equal(snapshot.history[0].estimate,success.estimate);
  assert.equal(snapshot.history[0].amount,0.004);
  assert.equal(snapshot.limited[0].n,1);
  assert.equal(snapshot.aggregate.find(r=>r.model==='ep-fixture').calls,2);
  assert.equal(JSON.stringify(snapshot).includes(text.text),false);
  assert.equal(JSON.stringify(snapshot).includes('fixture-secret'),false);
  assert.equal(billing.impact(new URLSearchParams({scope:'config'})).count,2);
  change({action:'rollback',value:2});
  assert.equal(ai.configuration.text.site,1);
  assert.throws(()=>change({action:'rollback',value:2}),{status:400});
  billing.eraseOwner('alice');
  assert.equal(details({id:success.id})[0].owner,null);
});

test('personal limits expire back through the group; invalid configurations are rejected',async t=>{
  const {db,billing,change}=fixture(t);
  const ai=createAi(db,{env:{ARK_API_KEY:'local'},fetchImpl:async()=>ok()});
  const base=ai.configuration.text;
  change({action:'group',target:'试读',value:{text:12}});
  change({action:'member',target:'alice',team:'试读',value:{text:27},until:Date.now()+86400000});
  assert.equal(billing.config('text',base,'alice').user,27);
  db.prepare('UPDATE model_members SET until=1 WHERE owner=?').run('alice');
  assert.equal(billing.config('text',base,'alice').user,12);
  db.prepare('UPDATE model_groups SET until=1').run();
  assert.equal(billing.config('text',base,'alice').user,50);
  const speech=createVoice(db,{env:{DOUBAO_VOICE_API_KEY:'test'}});
  change({action:'config',kind:'speech',value:{voices:[{id:'test_voice',name:'试读音色'}],unitRate:1.5}});
  assert.equal(speech.voicesFor('alice')[0].id,'test_voice');
  assert.throws(()=>change({action:'config',kind:'speech',value:{voices:[{id:'test',name:'<script>'}]}}),{status:400});
  assert.throws(()=>change({action:'config',kind:'text',value:{endpoint:'https://example.invalid'}}),{status:400});
});

test('denials, timeout, cancellation, parser failures and missing usage are distinct',async t=>{
  const {db,billing,details}=fixture(t);
  let provider=async()=>Response.json({});
  const ai=createAi(db,{env:{ARK_API_KEY:'test'},fetchImpl:(...args)=>provider(...args)});
  await assert.rejects(ai.generate('bob','text',text,signal),{status:502});
  assert.equal(details({status:'parse_failed'}).length,1);
  t.mock.method(AbortSignal,'timeout',()=>AbortSignal.abort());
  provider=async()=>{throw Error('cancel');};
  await assert.rejects(ai.generate('bob','text',text,signal),{status:504});
  const ctl=new AbortController();
  provider=async()=>{ctl.abort();throw Error('aborted');};
  await assert.rejects(ai.generate('alice','text',text,ctl.signal),{status:504});
  await assert.rejects(ai.generate('alice','text',{task:text.text},signal),{status:400});
  for(const status of ['timeout','cancelled','rejected'])assert.equal(details({status}).length,1);
  const summary=billing.summary(7);
  assert.equal(summary.history[0].unknown,3);
  assert.equal(summary.history[0].estimate,null);
  assert.equal(JSON.stringify(details({})).includes(text.text),false);
});
