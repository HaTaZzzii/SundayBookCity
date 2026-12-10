// Records quantities and rate snapshots. Provider keys, prompts and audio stay outside this ledger.
const kinds=['text','image','speech'];
const dayMs=86400000;
const localDay=at=>new Date(at+8*3600000).toISOString().slice(0,10);
const startOfDay=day=>Date.parse(day+'T00:00:00+08:00');
function validDay(day){return typeof day==='string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(startOfDay(day)) && localDay(startOfDay(day))===day;}
const units=new Set(['user','site','model','voices','inputRate','outputRate','unitRate','dailyBudget']);
function invalid(message){throw Object.assign(new Error(message),{status:400});}
function bounded(value,max,integer=false) {
  return typeof value==='number' && Number.isFinite(value) && value>=0 && value<=max && (!integer || Number.isSafeInteger(value));
}
function validateConfig(kind,value) {
  if(!value || typeof value!=='object' || Array.isArray(value))invalid('设置格式无效。');
  for(const [key,v] of Object.entries(value)){
    if(!units.has(key))invalid('设置字段无效。');
    if(key==='user' || key==='site'){
      if(!bounded(v,1000000000,true))invalid('每日额度须为 0 至 10 亿的整数。');
    }else if(key==='model'){
      if(kind==='speech' || typeof v!=='string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/.test(v))invalid('模型或推理接入点 ID 无效。');
    }else if(key==='voices'){
      if(kind!=='speech' || !Array.isArray(v) || v.length>40 || new Set(v.map(x=>x?.id)).size!==v.length ||
        v.some(x=>!x || typeof x.id!=='string' || !/^[a-zA-Z0-9_-]{1,160}$/.test(x.id) || typeof x.name!=='string' ||
        !x.name.trim() || x.name.length>32 || /[<>\p{Cc}]/u.test(x.name) || Object.keys(x).length!==2))invalid('音色配置无效或有重复。');
    }else if((key==='unitRate' && kind==='text') || (['inputRate','outputRate'].includes(key) && kind!=='text') || !bounded(v,1000000))invalid('价格或预算无效。');
  }
}
const instances=new WeakMap();
export function billingFor(db) {
  if(instances.has(db))return instances.get(db);
  db.exec(`CREATE TABLE IF NOT EXISTS model_configs(kind TEXT PRIMARY KEY, settings TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS model_groups(name TEXT PRIMARY KEY, limits TEXT NOT NULL, until INTEGER);
    CREATE TABLE IF NOT EXISTS model_members(owner TEXT PRIMARY KEY, team TEXT REFERENCES model_groups(name), limits TEXT NOT NULL, until INTEGER);
    CREATE TABLE IF NOT EXISTS model_calls(id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, owner TEXT, kind TEXT NOT NULL,
      task TEXT NOT NULL, model TEXT NOT NULL, status TEXT NOT NULL, duration INTEGER, input INTEGER, output INTEGER,
      quantity INTEGER, estimate REAL, http_status INTEGER, price_version INTEGER);
    CREATE INDEX IF NOT EXISTS model_calls_period ON model_calls(at);
    CREATE INDEX IF NOT EXISTS model_calls_owner ON model_calls(owner);
    CREATE TABLE IF NOT EXISTS model_invoices(day TEXT NOT NULL,kind TEXT NOT NULL,amount REAL NOT NULL,PRIMARY KEY(day,kind));
    CREATE TABLE IF NOT EXISTS model_rules(id INTEGER PRIMARY KEY,at INTEGER NOT NULL,action TEXT NOT NULL,target TEXT NOT NULL,
      previous TEXT NOT NULL,settings TEXT NOT NULL,reason TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS model_rule_lookup ON model_rules(action,target,id);
    CREATE TABLE IF NOT EXISTS model_rollup(day TEXT NOT NULL,kind TEXT NOT NULL,status TEXT NOT NULL,
      calls INTEGER NOT NULL,estimate REAL,unknown INTEGER NOT NULL,PRIMARY KEY(day,kind,status));
    CREATE TABLE IF NOT EXISTS model_collection(since INTEGER NOT NULL);
    INSERT INTO model_collection SELECT unixepoch()*1000 WHERE NOT EXISTS (SELECT 1 FROM model_collection);`);
  const get=(sql,...args)=>db.prepare(sql).get(...args);
  const all=(sql,...args)=>db.prepare(sql).all(...args);
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  function config(kind,defaults,owner) {
    const stored=get('SELECT settings FROM model_configs WHERE kind=?',kind);
    const cfg={...defaults,...JSON.parse(stored?.settings || '{}')};
    cfg.priceVersion=get("SELECT id FROM model_rules WHERE action='config' AND target=? ORDER BY id DESC LIMIT 1",kind)?.id ?? null;
    if(owner){
      const member=get('SELECT m.limits AS personal,m.until AS personalUntil,g.limits AS shared,g.until AS sharedUntil FROM model_members m LEFT JOIN model_groups g ON g.name=m.team WHERE m.owner=?',owner);
      if(member){
        const now=Date.now();
        const personal=!member.personalUntil || member.personalUntil>now ? JSON.parse(member.personal)[kind] : undefined;
        const shared=!member.sharedUntil || member.sharedUntil>now ? JSON.parse(member.shared || '{}')[kind] : undefined;
        cfg.user=personal ?? shared ?? cfg.user;
      }
    }
    return cfg;
  }
  function modify(body) {
    const {action,kind,value,target,team}=body || {};
    if(typeof body?.reason!=='string' || !body.reason.trim() || body.reason.length>300)invalid('请填写调整原因，最多 300 字。');
    if(action==='invoice'){
      if(!kinds.includes(kind) || !validDay(target) || target>localDay(Date.now()) || !bounded(value,1e9))invalid('账单日期、类型或金额无效。');
      run('INSERT OR REPLACE INTO model_invoices VALUES(?,?,?)',target,kind,value);
      return ['登记供应商账单',kind+' '+target,body.reason];
    }
    if(action==='rollback'){
      const v=bounded(value,1e12,true) && get('SELECT * FROM model_rules WHERE id=?',value);
      if(!v)invalid('规则版本不存在。');
      const latest=get('SELECT MAX(id) id FROM model_rules WHERE action=? AND target=?',v.action,v.target);
      if(latest.id!==v.id)invalid('规则已有后续变更，请选择最新版本回退。');
      const previous=JSON.parse(v.previous);
      const result=modify({action:v.action,kind:v.target,target:v.target,...previous,reason:body.reason,restore:true});
      return ['回退'+result[0],result[1],body.reason];
    }
    const remember=(id,previous,next)=>run('INSERT INTO model_rules(at,action,target,previous,settings,reason) VALUES(?,?,?,?,?,?)',
      Date.now(),action,id,JSON.stringify(previous),JSON.stringify(next),body.reason);
    if(action==='config' && kinds.includes(kind)){
      validateConfig(kind,value);
      const previous=get('SELECT settings FROM model_configs WHERE kind=?',kind);
      remember(kind,{value:JSON.parse(previous?.settings || '{}')},{value});
      run('INSERT OR REPLACE INTO model_configs VALUES(?,?)',kind,JSON.stringify(value));
      return ['调整模型服务',kind,body.reason];
    }
    if(!['group','member'].includes(action) || !value || typeof value!=='object' || Array.isArray(value) ||
      Object.entries(value).some(([k,n])=>!kinds.includes(k) || !bounded(n,1000000000,true)))invalid('分组或个人配额无效。');
    if(typeof target!=='string')invalid('缺少目标账号或分组。');
    const until=body.until??null;
    if(until!==null && !bounded(until,8640000000000000,true))invalid('配额截止时间无效。');
    if(action==='group'){
      if(!target.trim() || target.length>40 || /[<>\p{Cc}]/u.test(target))invalid('请输入有效分组名。');
      const existing=get('SELECT * FROM model_groups WHERE name=?',target);
      remember(target,{value:JSON.parse(existing?.limits||'{}'),until:existing?.until??null,absent:!existing},{value,until});
      if(body.absent){
        if(get('SELECT 1 FROM model_members WHERE team=? LIMIT 1',target))invalid('此分组仍有成员，请先调整所属分组。');
        run('DELETE FROM model_groups WHERE name=?',target);
      }else run('INSERT INTO model_groups VALUES(?,?,?) ON CONFLICT(name) DO UPDATE SET limits=excluded.limits,until=excluded.until',target,JSON.stringify(value),until);
    }else{
      if(!get('SELECT id FROM users WHERE id=?',target))invalid('账号不存在。');
      if(team && (typeof team!=='string' || !get('SELECT name FROM model_groups WHERE name=?',team)))invalid('分组不存在。');
      const existing=get('SELECT * FROM model_members WHERE owner=?',target);
      remember(target,{value:JSON.parse(existing?.limits||'{}'),team:existing?.team||'',until:existing?.until??null},{value,team:team||'',until});
      if(!team && !Object.keys(value).length)run('DELETE FROM model_members WHERE owner=?',target);
      else run('INSERT OR REPLACE INTO model_members VALUES(?,?,?,?)',target,team||null,JSON.stringify(value),until);
    }
    return [action==='group'?'调整分组配额':'调整账号配额',target,body.reason];
  }
  function start(owner,kind,task,model,version) {
    const at=Date.now();
    run("DELETE FROM model_calls WHERE at<?",at-365*86400000);
    const result=run("INSERT INTO model_calls(at,owner,kind,task,model,status,price_version) VALUES(?,?,?,?,?,'running',?)",at,owner,kind,task,model,version??null);
    return {id:result.lastInsertRowid,at,kind};
  }
  function rollup(at,kind,status,estimate) {
    run(`INSERT INTO model_rollup VALUES(?,?,?,1,?,?) ON CONFLICT(day,kind,status) DO UPDATE SET
      calls=calls+1,estimate=CASE WHEN excluded.estimate IS NULL THEN estimate ELSE COALESCE(estimate,0)+excluded.estimate END,
      unknown=unknown+excluded.unknown`,localDay(at),kind,status,estimate,Number(estimate===null && status!=='rejected'));
  }
  function rejected(owner,kind,task,model,code) {
    const at=Date.now();
    db.exec('SAVEPOINT record_denial');
    try{
      run("INSERT INTO model_calls(at,owner,kind,task,model,status,duration,http_status) VALUES(?,?,?,?,?,'rejected',0,?)",at,owner,kind,task,model,code);
      rollup(at,kind,'rejected',null);
      db.exec('RELEASE record_denial');
    }catch(error){db.exec('ROLLBACK TO record_denial; RELEASE record_denial');throw error;}
  }
  function finish(call,cfg,{usage,quantity,status,code}) {
    const input=bounded(usage?.input_tokens,1e9,true)?usage.input_tokens:null;
    const output=bounded(usage?.output_tokens,1e9,true)?usage.output_tokens:null;
    let estimate=null;
    if(input!==null && output!==null && cfg.inputRate!=null && cfg.outputRate!=null)estimate=(input*cfg.inputRate+output*cfg.outputRate)/1e6;
    if(quantity!=null && cfg.unitRate!=null)estimate=quantity*cfg.unitRate/(cfg.kind==='speech'?10000:1);
    db.exec('SAVEPOINT record_result');
    try{
      run('UPDATE model_calls SET status=?,duration=?,input=?,output=?,quantity=?,estimate=?,http_status=? WHERE id=?',
      status,Math.max(0,Date.now()-call.at),input,output,quantity??null,estimate,code??null,call.id);
      rollup(call.at,call.kind,status,estimate);
      db.exec('RELEASE record_result');
    }catch(error){db.exec('ROLLBACK TO record_result; RELEASE record_result');throw error;}
  }
  function details(params){
    const conditions=[],args=[];
    function filter(sql,arg){conditions.push(sql);args.push(arg);}
    for(const key of ['owner','task','model','status','kind'])if(params.get(key))filter(key+'=?',params.get(key).slice(0,200));
    if(params.get('id'))filter('id=?',params.get('id'));
    for(const [name,op] of [['from','>='],['to','<']]){
      if(!params.get(name))continue;
      if(!validDay(params.get(name)))invalid('筛选日期无效。');
      filter('at'+op+'?',startOfDay(params.get(name))+(name==='to'?dayMs:0));
    }
    if(params.get('minMs'))filter('duration>=?',Number(params.get('minMs'))||0);
    const page=Math.max(1,Math.min(1000000,Math.trunc(Number(params.get('page')))||1));
    const where=conditions.length?' WHERE '+conditions.join(' AND '):'';
    return {page,total:get('SELECT COUNT(*) n FROM model_calls'+where,...args).n,
      items:all('SELECT id,at,owner,kind,task,model,status,duration,input,output,quantity,estimate,http_status,price_version FROM model_calls'+where+' ORDER BY id DESC LIMIT 50 OFFSET ?',...args,(page-1)*50)};
  }
  function impact(params){
    const scope=params.get('scope'), target=params.get('target')||'';
    if(!['group','member','config'].includes(scope))invalid('未知调整范围。');
    const criteria=scope==='group'?'id IN (SELECT owner FROM model_members WHERE team=?)':scope==='member'?'id=?':'1';
    const args=scope==='config'?[]:[target];
    const population='SELECT id FROM users WHERE '+criteria;
    const count=get('SELECT count(*) n FROM ('+population+')',...args).n;
    const day=localDay(Date.now());
    const used=all("SELECT kind,SUM(requests) used FROM ai_daily_usage WHERE day=? AND scope IN ("+population+") GROUP BY kind",day,...args);
    used.push({kind:'speech',used:get('SELECT SUM(characters) n FROM voice_daily_usage WHERE day=? AND scope IN ('+population+')',day,...args).n||0});
    return {count,used};
  }
  function budgets(){
    const daily=all("SELECT kind,SUM(estimate) AS spend,SUM(unknown) AS unknown FROM model_rollup WHERE day=? GROUP BY kind",localDay(Date.now()));
    const settings=Object.fromEntries(all('SELECT kind,settings FROM model_configs').map(r=>[r.kind,{dailyBudget:JSON.parse(r.settings).dailyBudget}]));
    return {daily,settings};
  }
  function summary(days) {
    const day=86400000;
    const today=Math.floor((Date.now()+8*3600000)/day)*day-8*3600000;
    const begin=localDay(today-(days-1)*day);
    const stale=all("SELECT id,at,kind FROM model_calls WHERE status='running' AND at<?",Date.now()-180000);
    for(const call of stale)finish(call,{}, {status:'interrupted'});
    const history=all(`WITH totals AS (SELECT day,kind,SUM(estimate) AS estimate,SUM(unknown) AS unknown FROM model_rollup WHERE day>=? GROUP BY day,kind),
      dates AS (SELECT day,kind FROM totals UNION SELECT day,kind FROM model_invoices WHERE day>=?)
      SELECT dates.day,dates.kind,t.estimate,t.unknown,i.amount FROM dates LEFT JOIN totals t USING(day,kind)
      LEFT JOIN model_invoices i USING(day,kind) ORDER BY dates.day DESC,dates.kind`,begin,begin);
    const aggregate=all(`SELECT kind,task,model,COUNT(*) AS calls,SUM(status='success') AS successes,
      SUM(status IN ('failed','parse_failed','interrupted')) AS failures,SUM(status='timeout') AS timeouts,SUM(status='rejected') AS rejected,SUM(status='running') AS pending,SUM(status='cancelled') AS cancelled,
      ROUND(AVG(CASE WHEN status!='rejected' THEN duration END)) AS latency,SUM(input) AS input,SUM(output) AS output,SUM(quantity) AS quantity,
      SUM(estimate) AS estimate,SUM(estimate IS NULL AND status NOT IN ('running','rejected')) AS unknown
      FROM model_calls WHERE at>=? GROUP BY kind,task,model ORDER BY calls DESC`,today-(days-1)*day);
    const daily=all("SELECT kind,SUM(estimate) AS spend,SUM(unknown) AS unknown FROM model_rollup WHERE day=? GROUP BY kind",localDay(today));
    const limited=all("SELECT kind,COUNT(DISTINCT owner) n FROM model_calls WHERE at>=? AND status='rejected' AND http_status=429 GROUP BY kind",today);
    const versions=all("SELECT v.*,v.id=(SELECT MAX(id) FROM model_rules WHERE action=v.action AND target=v.target) AS latest FROM model_rules v ORDER BY v.id DESC LIMIT 100").map(r=>({...r,previous:JSON.parse(r.previous),settings:JSON.parse(r.settings)}));
    const review=all(`SELECT c.owner,u.joined,COUNT(*) calls,SUM(c.status IN ('failed','timeout','parse_failed','rejected')) failures,
      SUM(c.status='rejected') rejected FROM model_calls c JOIN users u ON c.owner=u.id WHERE c.at>=?
      GROUP BY c.owner HAVING COUNT(*)>=10 AND (failures*2>=COUNT(*) OR rejected>=10) ORDER BY failures DESC LIMIT 30`,today);
    return {aggregate,daily,versions,history,limited,review,since:get('SELECT since FROM model_collection').since,settings:Object.fromEntries(all('SELECT * FROM model_configs').map(r=>[r.kind,JSON.parse(r.settings)])),
      groups:all('SELECT * FROM model_groups ORDER BY name').map(r=>({...r,limits:JSON.parse(r.limits)})),
      members:all('SELECT * FROM model_members ORDER BY owner').map(r=>({...r,limits:JSON.parse(r.limits)})),
      recent:all('SELECT id,at,kind,task,model,status,duration,http_status FROM model_calls WHERE at>=? ORDER BY id DESC LIMIT 50',today-(days-1)*day)};
  }
  const service={config,modify,start,finish,rejected,summary,details,impact,budgets,eraseOwner(owner){
    run("DELETE FROM model_rules WHERE action='member' AND target=?",owner);
    run('DELETE FROM model_members WHERE owner=?',owner);
    run('UPDATE model_calls SET owner=NULL WHERE owner=?',owner);
  }};
  instances.set(db,service); return service;
}
