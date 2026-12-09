import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {createService} from './server.mjs';
import {createAi} from './ai.mjs';

const manuscript='云上的旧书铺以经关门。';
const polish={task:'polish',text:manuscript};
const proofread={task:'proofread',text:manuscript};
const imageRequest={kind:'cover',prompt:'旧书店，暖色水彩'};
const signal=new AbortController().signal;
function response(text) {
  return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text}]}]});
}

test('reader-only AI endpoints implement Lite and Flash contracts without exposing provider keys or raw failures',async t=>{
  const calls=[];
  const jpg=await readFile(new URL('./test-support/avatar.jpg',import.meta.url));
  let modelReply=response('山上的小书铺已经关门。');
  const apiKey='for-tests-only';
  const fetchImpl=async (url,options)=>{
    assert.equal(options.headers.Authorization,'Bearer '+apiKey);
    assert.equal(options.redirect,'error');
    calls.push({url,body:JSON.parse(options.body)});
    return modelReply;
  };
  const service=createService({file:':memory:',adminPassword:randomUUID(),ark:{env:{ARK_API_KEY:apiKey},fetchImpl}});
  await new Promise(r=>service.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>service.close(r)));
  const base='http://127.0.0.1:'+service.address().port;
  async function post(path,body,token) {
    return await fetch(base+'/api/'+path,{method:'POST',headers:{'Content-Type':'application/json',
      ...(token && {Authorization:'Bearer '+token})},body:JSON.stringify(body)});
  }
  assert.equal((await post('ai/text',polish)).status,401);
  const {token}=await (await post('register',{name:'cloudfox',password:randomUUID()})).json();
  assert.equal((await post('ai/text',{task:'toString',text:'手稿'},token)).status,400);
  assert.equal((await post('ai/text',{...polish,text:'书'.repeat(6001)},token)).status,400);
  assert.equal(calls.length,0);

  let reply=await post('ai/text',polish,token);
  assert.equal(reply.status,200);assert.deepEqual(await reply.json(),{text:'山上的小书铺已经关门。'});
  assert.equal(calls[0].url,'https://ark.cn-beijing.volces.com/api/v3/responses');
  assert.equal(calls[0].body.model,'doubao-seed-2-1-lite-260915');
  assert.equal(calls[0].body.store,false);
  assert.equal(calls[0].body.input[1].content,manuscript);

  const issue={original:'以经',replacement:'已经',reason:'词语误写'};
  modelReply=response(JSON.stringify({issues:[issue,issue,{...issue,original:'不存在的原文'}]}));
  reply=await post('ai/text',proofread,token);
  assert.deepEqual(await reply.json(),{issues:[issue]});
  assert.deepEqual(calls.at(-1).body.text.format,{type:'json_object'});

  modelReply=response('人物小传草稿');
  reply=await post('ai/text',{task:'generate',text:'以书店老板为主角',kind:'人物小传'},token);
  assert.deepEqual(await reply.json(),{text:'人物小传草稿'});assert.match(calls.at(-1).body.input[1].content,/人物小传/);

  modelReply=Response.json({data:[{b64_json:jpg.toString('base64')}]});
  reply=await post('ai/image',imageRequest,token);
  assert.deepEqual(await reply.json(),{image:'data:image/jpeg;base64,'+jpg.toString('base64')});
  assert.equal(calls.at(-1).url,'https://ark.cn-beijing.volces.com/api/v3/images/generations');
  assert.equal(calls.at(-1).body.model,'doubao-seedream-5-0-flash-260915');
  assert.equal(calls.at(-1).body.size,'832x1248');
  assert.equal(calls.at(-1).body.response_format,'b64_json');

  modelReply=Response.json({data:[{url:'https://example.invalid/private-link'}]});
  assert.equal((await post('ai/image',{kind:'character',prompt:'古镇书商'},token)).status,502);
  assert.equal(calls.at(-1).body.size,'1024x1024');
  modelReply=new Response('secret debug details '+apiKey,{status:403});
  reply=await post('ai/text',polish,token);
  assert.equal(reply.status,503);assert.doesNotMatch(await reply.text(),/secret|for-tests-only/);
});

test('daily reservations survive service recreation, global budget survives erasure and invalid input spends nothing',async t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  let count=0;
  const options={env:{ARK_API_KEY:'fake-key',ARK_USER_DAILY_TEXT:'1',ARK_SITE_DAILY_TEXT:'2'},
    fetchImpl:async()=>{count++;return response('结果');}};
  const off=createAi(db,{env:{},fetchImpl:options.fetchImpl});
  await assert.rejects(off.generate('a','text',polish,signal),{status:503});
  let ai=createAi(db,options);
  await assert.rejects(ai.generate('a','text',{...polish,text:'  '},signal),{status:400});
  await ai.generate('a','text',polish,signal);
  ai=createAi(db,options);
  await assert.rejects(ai.generate('a','text',polish,signal),{status:429});
  ai.eraseOwner('a');await ai.generate('b','text',polish,signal);
  await assert.rejects(ai.generate('c','text',polish,signal),{status:429});
  assert.equal(count,2);
});

test('server-selected endpoints and selection whitespace survive a polish request',async t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const models=[];
  const ai=createAi(db,{env:{ARK_API_KEY:'fake-key',ARK_TEXT_MODEL:'ep-test-lite',ARK_IMAGE_MODEL:'ep-test-flash'},
    fetchImpl:async(url,options)=>{
      models.push(JSON.parse(options.body).model);
      return url.endsWith('/responses') ? response('  雨停了。\n') : Response.json({data:[]});
    }});
  assert.deepEqual(await ai.generate('a','text',{task:'polish',text:'\n　雨住了。 '},signal),{text:'\n　雨停了。 '});
  await assert.rejects(ai.generate('a','image',imageRequest,signal),{status:502});
  assert.deepEqual(models,['ep-test-lite','ep-test-flash']);
});

test('pending and interrupted AI calls are bounded and never retried automatically',async t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  let count=0;
  const ai=createAi(db,{env:{ARK_API_KEY:'fake-key'},fetchImpl:(_,opt)=>{
    count++;
    return new Promise((resolve,reject)=>opt.signal.addEventListener('abort',()=>reject(Error('abort')),{once:true}));
  }});
  const ctrl=new AbortController();
  const requests=['a','b','c','d'].map(owner=>ai.generate(owner,'text',polish,ctrl.signal));
  await assert.rejects(ai.generate('a','text',polish,signal),{status:429});
  await assert.rejects(ai.generate('e','text',polish,signal),{status:429});
  ctrl.abort();
  await Promise.all(requests.map(p=>assert.rejects(p,{status:504})));
  assert.equal(count,4);
});

test('incomplete and unsupported proofreading responses cannot be mistaken for a clean chapter',async t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  let reply=Response.json({status:'incomplete',output:[]});
  const ai=createAi(db,{env:{ARK_API_KEY:'fake-key'},fetchImpl:async()=>reply});
  await assert.rejects(ai.generate('a','text',proofread,signal),{status:502});
  reply=response('{"issues":[{"original":"其他书里的文字","replacement":"改","reason":"错字"}]}');
  await assert.rejects(ai.generate('a','text',proofread,signal),{status:502});
  reply=response('{"issues":[]}');
  assert.deepEqual(await ai.generate('a','text',proofread,signal),{issues:[]});
});

test('chapter self-check uses the existing text model, limits context and verifies all quoted evidence',async t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const calls=[];
  let result;
  const ai=createAi(db,{env:{ARK_API_KEY:'fake-key'},fetchImpl:async(url,options)=>{
    calls.push(JSON.parse(options.body));return response(JSON.stringify(result));
  }});
  const chapter='甲。\n'.repeat(5000)+'未等日出，店主已开了门。';
  const check={task:'selfcheck',text:chapter};
  const run=body=>ai.generate('a','text',body,signal);
  for (const bad of [{text:'\n'},{text:'山'.repeat(32001)},{previous:'书'.repeat(1501)},
      {previous:['前文']},{notes:'字'.repeat(2001)},{notes:42}]) {
    await assert.rejects(run({...check,...bad}),{status:400});
  }
  assert.equal(calls.length,0);
  result={findings:[]};
  assert.deepEqual(await run(check),result);
  assert.equal(calls[0].model,'doubao-seed-2-1-lite-260915');
  assert.equal(calls[0].store,false);
  assert.deepEqual(calls[0].text.format,{type:'json_object'});
  assert.deepEqual(calls[0].thinking,{type:'enabled'});
  assert.equal(calls[0].reasoning.effort,'low');
  assert.deepEqual(JSON.parse(calls[0].input[1].content),{chapter});
  const previous='店主昨日已远行。',notes='天亮才开门。';
  const finding={category:'逻辑与时间线',original:'未等日出，店主已开了门。',reason:'店主已经折返了吗？',suggestion:'可交代店主回来的时间。',reference:previous};
  const second={...finding,category:'人物与视角',reference:notes};
  const repeated={...finding,category:'重复与节奏',original:'甲。',reference:null};
  result={findings:[{...finding,source:'本章',replacement:'无权改文'},finding,second,repeated,
    {...finding,original:previous},{...finding,category:'其他'}]};
  const report=await run({...check,previous,notes});
  assert.deepEqual(JSON.parse(calls.at(-1).input[1].content),{chapter,previous,notes});
  assert.deepEqual(report,{findings:[{...finding,source:'上章片段'},{...second,source:'设定或大纲'},
    {category:repeated.category,original:repeated.original,reason:repeated.reason,suggestion:repeated.suggestion}]});
  for (result of [{issues:[]},{findings:[finding]},{findings:[{...finding,reference:null,original:'并不存在'}]},
      {findings:[{...finding,reference:null,suggestion:''}]}]) {
    await assert.rejects(run(check),{status:502});
  }
});
