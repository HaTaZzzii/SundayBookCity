import {billingFor} from './billing.mjs';
import {randomUUID} from 'node:crypto';

// Only server-selected, public TTS 3.0 voices. The client cannot override the
// model, endpoint, output format or any provider parameters.
const presets = [
  {id:'multi_male_qingcang_v3_uranus_bigtts', name:'擎苍'},
  {id:'multi_female_tuanzi_v3_uranus_bigtts', name:'团子'},
  {id:'multi_male_shenyeboke_v3_uranus_bigtts', name:'深夜播客'},
  {id:'multi_male_xuanyijieshuo_v3_uranus_bigtts', name:'悬疑解说'},
  {id:'multi_female_xiaoxue_v3_uranus_bigtts', name:'儿童绘本'}
];
function voiceList(config) {
  if (!config) return presets;
  let entries;
  try { entries=JSON.parse(config); } catch { return []; }
  if (!Array.isArray(entries) || entries.length>40) return [];
  const voices=[];
  for (const entry of entries) {
    if (typeof entry?.id!=='string' || !/^[a-zA-Z0-9_-]{1,160}$/.test(entry.id) ||
        voices.some(v=>v.id===entry.id) || typeof entry.name!=='string' ||
        !entry.name.trim() || entry.name.length>32 || /[<>\p{Cc}]/u.test(entry.name)) return [];
    voices.push({id:entry.id,name:entry.name.trim()});
  }
  return voices;
}
function budget(value,fallback) {
  if (value===undefined || value==='') return fallback;
  const n=Number(value);
  return Number.isSafeInteger(n) && n>0 ? n : 0;
}
function fail(status,message,category) {
  throw Object.assign(new Error(message),{status,category});
}

// HTTP chunks and JSONL events have independent boundaries. Audio chunks may
// have their own base64 padding. Never serve/cache an incomplete utterance.
async function readMp3(stream) {
  const decoder=new TextDecoder('utf-8',{fatal:true}), audio=[];
  let line='',size=0,ready=false;
  function consume(raw) {
    if (!raw.trim()) return false;
    const item=JSON.parse(raw);
    if (item.event==='ready' && !ready) ready=true;
    else if (ready && item.event==='audio') {
      if (typeof item.audio!=='string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(item.audio)) throw Error();
      const bytes=Buffer.from(item.audio,'base64');
      if (!bytes.length || bytes.toString('base64').replace(/=+$/,'')!==item.audio.replace(/=+$/,'')) throw Error();
      audio.push(bytes);
    } else if (ready && item.event==='final' && item.is_final===true &&
               item.reason==='TTS_STREAM_FINAL_REASON_CLOSED' && audio.length) return true;
    else throw Error(); // Includes provider error events, which may echo private input.
    return false;
  }
  function finish() {
    const bytes=Buffer.concat(audio);
    if (bytes.length<4 || (bytes.toString('latin1',0,3)!=='ID3' && (bytes.readUInt16BE(0)&0xffe0)!==0xffe0))
      throw Error();
    return {audio:bytes.toString('base64')};
  }
  for await (const chunk of stream) {
    size+=chunk.byteLength;
    if (size>4*1024*1024) throw Error();
    const lines=(line+decoder.decode(chunk,{stream:true})).split('\n');
    line=lines.pop();
    for (const part of lines) if (consume(part)) return finish();
  }
  if (consume(line+decoder.decode())) return finish();
  throw Error();
}

async function synthesize({voice,text},apiKey,fetchImpl,signal) {
  let response;
  try {
    response=await fetchImpl('https://voice.cn-beijing.volces.com/api/v3/text-to-speech/'+encodeURIComponent(voice)+'/streaming',{
      method:'POST',redirect:'error',signal,
      headers:{'X-Api-Key':apiKey,'X-Request-Id':randomUUID(),'Content-Type':'application/json'},
      body:JSON.stringify({model_id:'doubao-seed-tts-3.0',text,language_code:'zh',
        output_format:{format:'mp3',sample_rate:24000,bit_rate:64000},enable_subtitle:false})
    });
    if (response.ok) return await readMp3(response.body);
    await response.body?.cancel();
  } catch {
    if (signal.aborted) fail(504,'朗读已中断或超时。');
    fail(502,'未收到完整的朗读音频，请稍后再试。',response?.ok?'parse_failed':'failed');
  }
  if (response.status===429) fail(429,'语音服务繁忙或额度已用完，请稍后再试。');
  if ([401,403,404].includes(response.status)) fail(503,'语音服务暂不可用，请检查音色和服务授权。');
  if (response.status===400 || response.status===422) fail(422,'当前片段无法合成，请切换音色或跳过。');
  fail(502,'语音服务暂不可用，请稍后再试。');
}

export function createVoice(db,{env=process.env,fetchImpl=globalThis.fetch}={}) {
  const apiKey=env.DOUBAO_VOICE_API_KEY?.trim();
  const userLimit=budget(env.VOICE_USER_DAILY_CHARS,20000), siteLimit=budget(env.VOICE_SITE_DAILY_CHARS,100000);
  const billing=billingFor(db);
  const defaults={kind:'speech',model:'doubao-seed-tts-3.0',user:userLimit,site:siteLimit,configured:Boolean(apiKey),voices:voiceList(env.DOUBAO_VOICES)};
  const settings=owner=>billing.config('speech',defaults,owner);
  const available=cfg=>apiKey && cfg.user && cfg.site ? cfg.voices : [];
  const active=new Set();
  db.exec(`CREATE TABLE IF NOT EXISTS voice_daily_usage (
    day TEXT NOT NULL, scope TEXT NOT NULL, characters INTEGER NOT NULL,
    PRIMARY KEY(day,scope)
  ) WITHOUT ROWID`);
  const prune=db.prepare("DELETE FROM voice_daily_usage WHERE day<? AND (scope!='site' OR day<date(?,'-365 days'))");
  const erase=db.prepare('DELETE FROM voice_daily_usage WHERE scope=?');
  const reserve=db.prepare(`INSERT INTO voice_daily_usage VALUES (?,?,?)
    ON CONFLICT(day,scope) DO UPDATE SET characters=characters+excluded.characters
    WHERE characters<=?`);
  function charge(owner,text,cfg,voice) {
    const day=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
    let count=0;
    for (const ch of text) count+=/\p{Script=Han}/u.test(ch)?2:1;
    db.exec('BEGIN IMMEDIATE');
    try {
      prune.run(day,day);
      for (const [scope,limit] of [[owner,cfg.user],['site',cfg.site]]) {
        if (count>limit || !reserve.run(day,scope,count,limit-count).changes)
          fail(429,scope==='site'?'今天的全站朗读额度不足。':'今天的账号朗读额度不足。');
      }
      const call=billing.start(owner,'speech',voice,cfg.model,cfg.priceVersion);
      db.exec('COMMIT');
      return {call,count};
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  return {
    get voices(){return available(settings());},
    voicesFor:owner=>available(settings(owner)),
    get configuration(){return settings();},
    eraseOwner:owner=>erase.run(owner),
    async speak(owner,body,disconnect) {
      const cfg=settings(owner), voices=available(cfg);
      let reservation;
      try {
        if (!voices.length) fail(503,'暂未开放云端朗读。');
        if (!body || typeof body!=='object' || Array.isArray(body) || Object.keys(body).length!==2 ||
            !voices.some(v=>v.id===body.voice) || typeof body.text!=='string' || !body.text.trim() ||
            body.text.length>300 || !body.text.isWellFormed()) fail(400,'请选择可用音色，每段朗读限 1–300 个字符。');
        if (active.has(owner)) fail(429,'上一段朗读还在合成中。');
        if (active.size>=4) fail(429,'当前使用朗读的人数较多，请稍后再试。');
        if (disconnect.aborted) fail(499,'朗读已取消。');
        // Reserve before dispatch, including calls later interrupted or timed out.
        reservation=charge(owner,body.text,cfg,body.voice);
      } catch(error) {
        const task=voices.find(v=>v.id===body?.voice)?.id || 'unknown';
        if(error.status)billing.rejected(owner,'speech',task,cfg.model,error.status);
        throw error;
      }
      const {call,count}=reservation;
      active.add(owner);
      try {
        const result=await synthesize(body,apiKey,fetchImpl,AbortSignal.any([disconnect,AbortSignal.timeout(45000)]));
        billing.finish(call,cfg,{status:'success',quantity:count});
        return result;
      } catch(error) {
        billing.finish(call,cfg,{status:disconnect.aborted?'cancelled':error.status===504?'timeout':error.category || 'failed',code:error.status});
        throw error;
      } finally { active.delete(owner); }
    }
  };
}
