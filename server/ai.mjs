// Paid model calls are made only from the reader service. No provider credentials,
// manuscript contents or generated images are stored with the usage counters.
const arkBase = 'https://ark.cn-beijing.volces.com/api/v3';
const tasks = {
  polish: {
    limit:6000,
    instruction:'你是中文文学编辑。轻度润色用户提供的选段，保持叙述人称、人物口吻、情节、段落和原意，不扩写。仅输出可替换选段的完整正文。'
  },
  proofread: {
    limit:32000,
    instruction:'校对用户提供的章节，只指出有把握的错别字、漏字、标点或明显语病，保留方言、人名、文风和情节。返回 JSON 对象 {"issues":[{"original":"原文中连续且唯一的一小段","replacement":"该段改正后的完整文本","reason":"原因"}]}。重复的词请携带足够的上下文供精准定位，每条不超过300字，最多30条，没有错误就返回空列表。'
  },
  generate: {
    limit:2000,
    instruction:'你是中文创作助手。根据用户给定的内容类型、描述、叙事角度与篇幅要求创作，只输出作者可以插入书稿的内容。'
  }
};
function fail(status,message) {
  throw Object.assign(new Error(message),{status});
}
function isText(value,limit) {
  return typeof value==='string' && value.length<=limit && value.trim().length>0;
}
function validate(kind,body) {
  if (!body || typeof body!=='object' || Array.isArray(body)) fail(400,'AI 请求格式有误。');
  if (kind==='image') {
    if (!['cover','character'].includes(body.kind) || !isText(body.prompt,1200))
      fail(400,'请填写 1–1200 字的封面或人物描述。');
    return;
  }
  if (typeof body.task!=='string' || !Object.hasOwn(tasks,body.task)) fail(400,'不支持此写作操作。');
  if (!isText(body.text,tasks[body.task].limit))
    fail(400,'本次文字需在 1–'+tasks[body.task].limit+' 个字符以内。');
  if (body.kind!==undefined && !isText(body.kind,24)) fail(400,'生成内容类型有误。');
}

function textPayload(body,model) {
  const writing=body.task==='generate';
  return {
    model, store:false, thinking:{type:'disabled'},
    max_output_tokens:body.task==='polish'?10000:5000,
    ...(body.task==='proofread' && {text:{format:{type:'json_object'}}}),
    input:[
      {role:'system',content:tasks[body.task].instruction},
      {role:'user',content:writing && body.kind ? '内容类型：'+body.kind+'\n创作描述：'+body.text : body.text}
    ]
  };
}
function imagePayload(body,model) {
  const brief=body.kind==='cover'?'书籍竖版封面插画。为书名与作者留出空间，画面不含文字。':'原创角色设定图，以人物外观、服饰、姿态体现角色特征。';
  return {model,prompt:brief+'\n'+body.prompt,size:body.kind==='cover'?'832x1248':'1024x1024',
    output_format:'jpeg',response_format:'b64_json',watermark:true};
}

function textResult(data,body) {
  const invalid=()=>fail(502,'AI 返回的文字不完整，请稍后再试。');
  if (data?.status!=='completed' || !Array.isArray(data.output)) invalid();
  const output=data.output.filter(item=>item?.type==='message' && Array.isArray(item.content))
    .flatMap(item=>item.content).filter(part=>part?.type==='output_text' && typeof part.text==='string')
    .map(part=>part.text).join('\n').trim();
  if (!isText(output,55000)) invalid();
  if (body.task==='polish') {
    // A touch selection can include paragraph breaks or the space between words.
    const leading=body.text.match(/^\s*/u)[0];
    const trailing=body.text.match(/\s*$/u)[0];
    return {text:leading+output+trailing};
  }
  if (body.task!=='proofread') return {text:output};
  let parsed;
  try { parsed=JSON.parse(output); } catch { invalid(); }
  if (!Array.isArray(parsed?.issues)) invalid();
  const issues=[];
  for (const item of parsed.issues.slice(0,30)) {
    if (!item || !isText(item.original,600) || typeof item.replacement!=='string' || item.replacement.length>800 ||
        !isText(item.reason,360) || item.original===item.replacement || !body.text.includes(item.original)) continue;
    if (!issues.some(issue=>issue.original===item.original))
      issues.push({original:item.original,replacement:item.replacement,reason:item.reason});
  }
  if (parsed.issues.length && !issues.length) invalid();
  return {issues};
}
function imageResult(data) {
  const encoded=data?.data?.[0]?.b64_json;
  if (typeof encoded!=='string' || encoded.length>8*1024*1024 || !/^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(encoded))
    fail(502,'暂未取得完整的 JPEG 图片。');
  const bytes=Buffer.from(encoded,'base64');
  if (bytes.length<4 || bytes.readUInt16BE(bytes.length-2)!==0xffd9) fail(502,'AI 返回的图片不完整。');
  return {image:'data:image/jpeg;base64,'+encoded};
}

async function requestArk(path,payload,{apiKey,fetchImpl,signal,sizeLimit}) {
  let response;
  try {
    response=await fetchImpl(arkBase+path,{
      method:'POST',redirect:'error',headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},
      body:JSON.stringify(payload),signal
    });
  } catch {
    if (signal.aborted) fail(504,'AI 请求已中断或超时。');
    fail(502,'暂时无法连接 AI 服务。');
  }
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status===429) fail(429,'AI 服务繁忙或额度已用完，请稍后再试。');
    if ([401,403,404].includes(response.status)) fail(503,'AI 服务暂不可用，请联系运营人员检查模型权限和配置。');
    if (response.status===400) fail(422,'模型未能处理本次内容，请调整后再试。');
    fail(502,'AI 服务暂时无法处理请求。');
  }
  const chunks=[]; let size=0;
  try {
    for await (const chunk of response.body) {
      size+=chunk.length;
      if (size>sizeLimit) fail(502,'AI 返回内容过大，请缩短描述后再试。');
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    if (signal.aborted) fail(504,'AI 请求已中断或超时。');
    if (error.status===502) throw error;
    fail(502,'AI 响应无效，请稍后再试。');
  }
}

function dailyLimit(env,key,fallback) {
  if (env[key]===undefined || env[key]==='') return fallback;
  const n=Number(env[key]);
  // A malformed or negative spending limit must never enable unbounded calls.
  return Number.isSafeInteger(n) && n>=0 ? n : 0;
}

export function createAi(db,{env=process.env,fetchImpl=globalThis.fetch}={}) {
  const apiKey=env.ARK_API_KEY?.trim();
  const textModel=env.ARK_TEXT_MODEL?.trim() || 'doubao-seed-2-1-lite-260915';
  const imageModel=env.ARK_IMAGE_MODEL?.trim() || 'doubao-seedream-5-0-flash-260915';
  const limits={
    text:[dailyLimit(env,'ARK_USER_DAILY_TEXT',50),dailyLimit(env,'ARK_SITE_DAILY_TEXT',1000)],
    image:[dailyLimit(env,'ARK_USER_DAILY_IMAGES',5),dailyLimit(env,'ARK_SITE_DAILY_IMAGES',100)]
  };
  const active=new Set();
  db.exec(`CREATE TABLE IF NOT EXISTS ai_daily_usage (
    day TEXT NOT NULL, scope TEXT NOT NULL, kind TEXT NOT NULL, requests INTEGER NOT NULL,
    PRIMARY KEY(day,scope,kind)
  ) WITHOUT ROWID`);
  const prune=db.prepare('DELETE FROM ai_daily_usage WHERE day<?');
  const used=db.prepare('SELECT requests FROM ai_daily_usage WHERE day=? AND scope=? AND kind=?');
  const increment=db.prepare(`INSERT INTO ai_daily_usage VALUES (?,?,?,1)
    ON CONFLICT(day,scope,kind) DO UPDATE SET requests=requests+1`);
  const erase=db.prepare('DELETE FROM ai_daily_usage WHERE scope=?');
  function reserve(owner,kind) {
    const day=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
    db.exec('BEGIN IMMEDIATE');
    try {
      prune.run(day);
      for (const [scope,limit] of [[owner,limits[kind][0]],['site',limits[kind][1]]]) {
        if ((used.get(day,scope,kind)?.requests || 0)>=limit)
          fail(429,scope==='site'?'今天的全站 AI 额度已用完。':'今天的账号 AI 额度已用完。');
        increment.run(day,scope,kind);
      }
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  return {
    eraseOwner:owner=>erase.run(owner),
    async generate(owner,kind,body,disconnect) {
      validate(kind,body);
      if (!apiKey) fail(503,'AI 服务尚未配置，请联系运营人员。');
      if (active.has(owner)) fail(429,'上一次 AI 请求仍在处理中。');
      if (active.size>=4) fail(429,'当前使用 AI 的人数较多，请稍后再试。');
      if (disconnect.aborted) fail(499,'请求已取消。');
      reserve(owner,kind);
      active.add(owner);
      const image=kind==='image';
      try {
        const data=await requestArk(image?'/images/generations':'/responses',image?imagePayload(body,imageModel):textPayload(body,textModel),{
          apiKey,fetchImpl,signal:AbortSignal.any([disconnect,AbortSignal.timeout(image?115000:85000)]),
          sizeLimit:image?9*1024*1024:300*1024
        });
        return image?imageResult(data):textResult(data,body);
      } finally { active.delete(owner); }
    }
  };
}
