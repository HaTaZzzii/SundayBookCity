import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {createService} from './server.mjs';
import {createVoice} from './voice.mjs';

const env={DOUBAO_VOICE_API_KEY:'private-test-key'};
const signal=new AbortController().signal;
const voice='multi_male_qingcang_v3_uranus_bigtts';
const request={voice,text:'月色。'};
const ready={event:'ready',session_id:'test'};
const audio={event:'audio',audio:Buffer.from([0xff,0xf3,0x84,0xc0]).toString('base64')};
const final={event:'final',is_final:true,reason:'TTS_STREAM_FINAL_REASON_CLOSED'};
function stream(...events) {
  const raw=Buffer.from(events.map(e=>JSON.stringify(e)).join('\r\n'));
  return new Response(new ReadableStream({
    start(controller) {
      for (const chunk of [raw.subarray(0,5),raw.subarray(5,62),raw.subarray(62)]) controller.enqueue(chunk);
      controller.close();
    }
  }));
}
function database(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  return db;
}

test('authenticated speech endpoints use TTS 3.0, join fragmented JSONL and keep the key on the server',async t=>{
  const calls=[];
  let reply=stream(ready,audio,{event:'audio',audio:'AQI='},final);
  const service=createService({file:':memory:',adminPassword:randomUUID(),voice:{env,fetchImpl:async (url,options)=>{
    calls.push({url,...options});return reply;
  }}});
  await new Promise(r=>service.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>service.close(r)));
  const base='http://127.0.0.1:'+service.address().port+'/api/';
  async function call(path,body,token) {
    return fetch(base+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',
      ...(token && {Authorization:'Bearer '+token})},body:JSON.stringify(body)});
  }
  assert.equal((await call('ai/voices')).status,401);
  assert.equal((await call('ai/speech',request)).status,401);
  const {token}=await (await call('register',{name:'listener',password:randomUUID()})).json();
  const listing=await (await call('ai/voices',undefined,token)).json();
  assert.deepEqual(listing.voices[0],{id:voice,name:'擎苍'});
  assert.doesNotMatch(JSON.stringify(listing),/private-test-key/);
  for (const invalid of [{...request,voice:'../unlisted'},{...request,text:'书'.repeat(301)},
    {...request,ssml:'<speak/>'},{...request,text:' '},{...request,text:'\ud800'}])
    assert.equal((await call('ai/speech',invalid,token)).status,400);
  assert.equal(calls.length,0);
  const res=await call('ai/speech',request,token);
  assert.equal(res.status,200);
  assert.equal(res.headers.get('cache-control'),'no-store');
  assert.deepEqual(await res.json(),{audio:Buffer.from([0xff,0xf3,0x84,0xc0,1,2]).toString('base64')});
  assert.equal(calls[0].url,'https://voice.cn-beijing.volces.com/api/v3/text-to-speech/'+voice+'/streaming');
  assert.equal(calls[0].headers['X-Api-Key'],env.DOUBAO_VOICE_API_KEY);
  assert.equal(calls[0].redirect,'error');
  assert.deepEqual(JSON.parse(calls[0].body),{model_id:'doubao-seed-tts-3.0',text:request.text,language_code:'zh',
    output_format:{format:'mp3',sample_rate:24000,bit_rate:64000},enable_subtitle:false});
  reply=new Response('private-test-key',{status:403});
  const denied=await call('ai/speech',request,token);
  assert.equal(denied.status,503);
  assert.doesNotMatch(await denied.text(),/private-test-key/);
});

test('missing configuration and bad limits disable cloud voices without falling back to Ark',async t=>{
  const db=database(t);
  for (const config of [{ARK_API_KEY:'other'},{...env,DOUBAO_VOICES:'bad json'},
    {...env,VOICE_USER_DAILY_CHARS:'0'},{...env,VOICE_SITE_DAILY_CHARS:'-1'}]) {
    const speech=createVoice(db,{env:config,fetchImpl:()=>assert.fail()});
    assert.deepEqual(speech.voices,[]);
    await assert.rejects(speech.speak('a',request,signal),{status:503});
  }
  const custom=[{id:'alt_voice',name:'新音色'}];
  const speech=createVoice(db,{env:{...env,DOUBAO_VOICES:JSON.stringify(custom)},fetchImpl:()=>assert.fail()});
  assert.deepEqual(speech.voices,custom);
  await assert.rejects(speech.speak('a',request,signal),{status:400});
  assert.equal(db.prepare('SELECT count(*) n FROM voice_daily_usage').get().n,0);
});

test('per-account and site budgets count Han characters twice, persist and reserve atomically',async t=>{
  const db=database(t);
  const make=()=>createVoice(db,{env:{...env,VOICE_USER_DAILY_CHARS:'5',VOICE_SITE_DAILY_CHARS:'8'},
    fetchImpl:async()=>stream(ready,audio,final)});
  await make().speak('a',request,signal);
  await assert.rejects(make().speak('a',{voice,text:'a'},signal),{status:429});
  await assert.rejects(make().speak('b',request,signal),{status:429});
  assert.equal(db.prepare("SELECT count(*) AS n FROM voice_daily_usage WHERE scope='b'").get().n,0);
  make().eraseOwner('a');
  await make().speak('b',{voice,text:'花。'},signal);
  assert.equal(db.prepare("SELECT characters FROM voice_daily_usage WHERE scope='site'").get().characters,8);
  assert.equal(db.prepare("SELECT characters FROM voice_daily_usage WHERE scope='a'").get(),undefined);
  await assert.rejects(make().speak('c',{voice,text:'a'},signal),{status:429});
});

test('an incomplete, failed or malformed stream never returns partial audio and is not retried',async t=>{
  const db=database(t);
  const responses=[stream(ready,audio),stream(ready,final),stream(ready,audio,{event:'error',error:{message:'private-test-key'}}),
    stream(ready,audio,{...final,reason:'TTS_STREAM_FINAL_REASON_FLUSHED'}),stream(ready,{event:'audio',audio:'?'},final),
    stream(ready,{event:'audio',audio:'dGV4dA=='},final),new Response('!'),new Response('x'.repeat(4*1024*1024+1))];
  const calls=responses.length;
  const service=createVoice(db,{env,fetchImpl:async()=>responses.shift()});
  for (let i=0;i<calls;i++) await assert.rejects(service.speak('a',request,signal),error=>
    error.status===502 && !error.message.includes(env.DOUBAO_VOICE_API_KEY));
  assert.equal(db.prepare("SELECT characters FROM voice_daily_usage WHERE scope='site'").get().characters,calls*5);
});

test('disconnect cancels upstream and releases the slot, blocked calls spend nothing',async t=>{
  const db=database(t);
  let calls=0;
  const service=createVoice(db,{env,fetchImpl:async (url,{signal})=>{
    calls++;
    return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
  }});
  const disconnect=new AbortController();
  const pending=['a','b','c','d'].map(owner=>assert.rejects(service.speak(owner,request,disconnect.signal),{status:504}));
  await assert.rejects(service.speak('a',request,signal),{status:429});
  await assert.rejects(service.speak('e',request,signal),{status:429});
  disconnect.abort();
  await Promise.all(pending);
  await assert.rejects(service.speak('a',request,disconnect.signal),{status:499});
  assert.equal(calls,4);
  assert.equal(db.prepare("SELECT characters FROM voice_daily_usage WHERE scope='site'").get().characters,20);
});
