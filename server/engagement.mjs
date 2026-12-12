import {createHash} from 'node:crypto';

const day=86400000;
const readerActions=['edition_open','edition_action','goal_set','goal_reached','note_create','book_search','shelf_filter','writing_goal_set','listen_timer',
  'notebook_open','replace_text','chat_search','list_save','reading_log','book_finish'];
const counts=new Set([...readerActions,'client_open','listen_cloud','listen_cache','listen_local','ai_selfcheck','ai_result','ai_apply','ai_undo','ai_locate','listen_error','upgrade_seen']);
const durations=new Set(['read_seconds','listen_seconds']);
const error=(status,message)=>{throw Object.assign(new Error(message),{status});};
const validInt=(n,min,max)=>Number.isSafeInteger(n) && n>=min && n<=max;
const code=n=>validInt(n,0,2147483647);
const utc=(value)=>{
  if(value==null || value==='')return null;
  if(typeof value!=='string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{3})?Z$/.test(value) || !Number.isFinite(Date.parse(value)))error(400,'日期无效。');
  return new Date(value).toISOString();
};
export function createEngagement(db){
  db.exec(`
    CREATE TABLE IF NOT EXISTS editions(
      id INTEGER PRIMARY KEY, revision INTEGER NOT NULL, token TEXT UNIQUE NOT NULL,
      kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, state TEXT NOT NULL,
      starts TEXT NOT NULL, ends TEXT NOT NULL, actor TEXT NOT NULL, updated TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS editions_schedule ON editions(state,starts,ends);
    CREATE TABLE IF NOT EXISTS engagement_events(
      owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,event TEXT NOT NULL,kind TEXT NOT NULL,
      amount INTEGER NOT NULL,version INTEGER NOT NULL,at TEXT NOT NULL,PRIMARY KEY(owner,event));
    CREATE INDEX IF NOT EXISTS engagement_at ON engagement_events(at);
    CREATE INDEX IF NOT EXISTS engagement_owner_at ON engagement_events(owner,at);
    CREATE TABLE IF NOT EXISTS engagement_ticket_replies(
      id INTEGER PRIMARY KEY,ticket TEXT NOT NULL REFERENCES feedback(id) ON DELETE CASCADE,
      owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,side TEXT NOT NULL CHECK(side IN ('reader','staff')),
      body TEXT NOT NULL,created TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS engagement_thread ON engagement_ticket_replies(ticket,id);
    CREATE TABLE IF NOT EXISTS engagement_diagnostics(ticket TEXT PRIMARY KEY REFERENCES feedback(id) ON DELETE CASCADE,version INTEGER NOT NULL,online INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS engagement_notice_policy(
      notice INTEGER PRIMARY KEY REFERENCES reader_notices(id) ON DELETE CASCADE,
      min_version INTEGER NOT NULL,max_version INTEGER NOT NULL,starts TEXT,ends TEXT);
    CREATE TABLE IF NOT EXISTS engagement_notice_reads(
      notice INTEGER NOT NULL REFERENCES reader_notices(id) ON DELETE CASCADE,owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      at TEXT NOT NULL,PRIMARY KEY(notice,owner));
    CREATE TABLE IF NOT EXISTS engagement_rollout(code INTEGER PRIMARY KEY,percent INTEGER NOT NULL,starts TEXT);
    CREATE TABLE IF NOT EXISTS engagement_notice_keys(token TEXT PRIMARY KEY,notice INTEGER REFERENCES reader_notices(id) ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS engagement_release_log(channel TEXT NOT NULL,code INTEGER NOT NULL,document TEXT NOT NULL,PRIMARY KEY(channel,code));
    CREATE TABLE IF NOT EXISTS engagement_seen(notice INTEGER REFERENCES reader_notices(id) ON DELETE CASCADE,owner TEXT REFERENCES users(id) ON DELETE CASCADE,PRIMARY KEY(notice,owner));
    CREATE TABLE IF NOT EXISTS engagement_request_cases(owner TEXT REFERENCES users(id) ON DELETE CASCADE,request TEXT REFERENCES social_connections(id) ON DELETE CASCADE,
      reason TEXT NOT NULL,created TEXT NOT NULL,resolved INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(owner,request));
    CREATE TABLE IF NOT EXISTS engagement_rollout_history(id INTEGER PRIMARY KEY,code INTEGER NOT NULL,percent INTEGER NOT NULL,starts TEXT,testers TEXT NOT NULL,at TEXT NOT NULL);
  `);
  const extend=(table,name,spec)=>{
    if(!db.prepare('PRAGMA table_info('+table+')').all().some(col=>col.name===name))db.exec('ALTER TABLE '+table+' ADD COLUMN '+name+' '+spec);
  };
  extend('editions','book_id',"TEXT NOT NULL DEFAULT ''");
  extend('engagement_events','source',"TEXT NOT NULL DEFAULT ''");
  extend('engagement_events','edition','INTEGER REFERENCES editions(id)');
  db.exec('CREATE INDEX IF NOT EXISTS event_edition_at ON engagement_events(edition,at) WHERE edition IS NOT NULL');
  extend('engagement_diagnostics','details',"TEXT NOT NULL DEFAULT '{}'");
  extend('engagement_rollout','testers',"TEXT NOT NULL DEFAULT '[]'");
  extend('engagement_notice_policy','team',"TEXT NOT NULL DEFAULT ''");
  extend('engagement_notice_policy','category',"TEXT NOT NULL DEFAULT '服务公告'");
  const rows=(sql,...args)=>db.prepare(sql).all(...args);
  const get=(sql,...args)=>db.prepare(sql).get(...args);
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  function record(owner,body,now=Date.now()){
    if(!body || Object.keys(body).some(k=>!['event','amount','kind','at','source','version','edition'].includes(k)) || typeof body.event!=='string' || !/^[a-f0-9]{32}$/.test(body.event) || !code(body.version) ||
      !['','work_local','work_cloud','shelf_local','shelf_cloud'].includes(body.source??'') ||
      !(body.kind==='listen_wait' && validInt(body.amount,1,300000) || counts.has(body.kind) && body.amount===1 || durations.has(body.kind) && validInt(body.amount,1,300)))error(400,'客户端统计字段无效。');
    if(body.edition!==undefined && (!['edition_open','edition_action'].includes(body.kind) || !code(body.edition) ||
      !get('SELECT id FROM editions WHERE id=?',body.edition)))error(400,'选读编号无效。');
    const at=utc(body.at);
    if(!at || Date.parse(at)<now-31*day || Date.parse(at)>now+300000)error(400,'统计时间无效。');
    run('INSERT INTO engagement_events(owner,event,kind,amount,version,at,source,edition) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(owner,event) DO NOTHING',owner,body.event,body.kind,body.amount,body.version,at,body.source||'',body.edition??null);
  }
  function activeEditions(){
    const now=new Date().toISOString();
    return rows(`SELECT id,kind,book_id AS bookId,title,body,starts,ends FROM editions
      WHERE state='published' AND starts<=? AND ends>? ORDER BY starts DESC,id DESC LIMIT 12`,now,now);
  }
  function editionList(query){
    const page=Number(query.get('page')||1), filter=query.get('state')||'', keyword=(query.get('q')||'').trim();
    if(!validInt(page,1,1000000) || !['','live','scheduled','expired','draft','offline'].includes(filter) || keyword.length>100)
      error(400,'选读筛选条件无效。');
    const status="CASE WHEN state!='published' THEN state WHEN ends<=$now THEN 'expired' WHEN starts>$now THEN 'scheduled' ELSE 'live' END";
    const now=new Date().toISOString();
    const summary=Object.fromEntries(rows('SELECT '+status+' AS stage,count(*) n FROM editions GROUP BY stage',{now}).map(x=>[x.stage,x.n]));
    const where=" FROM editions WHERE ($filter='' OR ("+status+")=$filter) AND (instr(lower(title),lower($keyword)) OR instr(lower(body),lower($keyword)) OR $keyword='')";
    const params={now,filter,keyword};
    const total=get('SELECT count(*) AS n'+where,params).n;
    const pages=Math.max(1,Math.ceil(total/12)), current=Math.min(pages,page);
    const schedule={
      now,
      next:get("SELECT id,title,starts AS at FROM editions WHERE state='published' AND starts>? ORDER BY starts,id LIMIT 1",now)||null,
      ending:get("SELECT id,title,ends AS at FROM editions WHERE state='published' AND starts<=? AND ends>? ORDER BY ends,id LIMIT 1",now,now)||null
    };
    const order=filter==='scheduled'?'starts,id':filter==='live'?'ends,id':"stage='live' DESC,stage='scheduled' DESC,updated DESC,id DESC";
    const items=rows('SELECT id,revision,kind,book_id AS bookId,title,body,starts,ends,actor,updated,'+status+' AS stage'+where+
      ' ORDER BY '+order+' LIMIT 12 OFFSET $offset',{...params,offset:(current-1)*12});
    const since=new Date(Date.parse(now)-30*day).toISOString();
    const stats=db.prepare(`SELECT count(*) FILTER (WHERE kind='edition_open') AS opens,
      count(DISTINCT owner) FILTER (WHERE kind='edition_open') AS readers,
      count(*) FILTER (WHERE kind='edition_action') AS actions
      FROM engagement_events WHERE edition=? AND at>=? AND at<=?`);
    for(const item of items)item.activity=stats.get(item.id,since,now);
    return {items,summary,schedule,page:current,pages,total};
  }
  function changeEdition(input,actor,audit){
    const {id,revision,state,token}=input||{};
    if(!code(id) || !code(revision) || !['published','draft','offline'].includes(state))error(400,'选读参数无效。');
    const old=id?get('SELECT * FROM editions WHERE id=?',id):null;
    if(id&&!old)error(404,'未找到这条选读。');
    if((old?.revision||0)!==revision)error(409,'选读已被其他操作员更新，请刷新列表后再编辑。');
    const now=new Date().toISOString();
    if(state==='offline'){
      if(old?.state!=='published')error(409,'只能下线已发布或排期中的选读。');
      run("UPDATE editions SET state='offline',revision=revision+1,actor=?,updated=? WHERE id=?",actor,now,id);
      audit('下线选读','#'+id,old.title,actor);
      return {id};
    }
    if(state==='draft'&&old?.state==='published')error(409,'请先下线，再改为草稿。');
    if(!id && (typeof token!=='string'||!/^[a-f0-9-]{36}$/.test(token)))error(400,'缺少发布标识。');
    const {title,body,kind,bookId=kind==='book' ? old?.book_id||'' : ''}=input;
    if(bookId!=='' && (kind!=='book' || !['sample-mountain','sample-ferry','sample-clock'].includes(bookId)))
      error(400,'仅荐读可关联指定的内置短篇。');
    if(!['book','challenge','writing'].includes(kind))error(400,'选读类型无效。');
    if(typeof title!=='string'||!title.trim()||title.length>36||/[\r\n]/.test(title))error(400,'标题限 1 至 36 字。');
    if(typeof body!=='string'||!body.trim()||body.length>600)error(400,'正文限 1 至 600 字。');
    if(/https?:\/\/|www\./i.test(title+' '+body))error(400,'选读仅支持纯文字，请移除外部链接。');
    const starts=utc(input.starts), ends=utc(input.ends);
    if(!starts||!ends||starts>=ends || starts.slice(0,10)!==input.starts.slice(0,10) || ends.slice(0,10)!==input.ends.slice(0,10))error(400,'结束时间须晚于开始时间。');
    if(!id){
      const existing=get('SELECT * FROM editions WHERE token=?',token);
      if(existing){
        if(existing.actor!==actor || existing.state!==state || existing.starts!==starts || existing.ends!==ends ||
          existing.kind!==kind || existing.book_id!==bookId || existing.title!==title.trim() || existing.body!==body.trim())
          error(409,'选读已创建过，请刷新后检查。');
        return {id:existing.id};
      }
    }
    if(state==='published'){
      if(ends<=now)error(400,'请选择未来的结束时间。');
      // Count concurrent windows only at their starts. An end at the exact same instant releases its slot.
      const from=starts>now?starts:now;
      const events=rows(`SELECT starts,ends FROM editions WHERE state='published' AND id!=? AND starts<? AND ends>?`,id,ends,from)
        .flatMap(row=>[[row.starts,1],[row.ends,-1]]).sort(([a,x],[b,y])=>a===b?x-y:a<b?-1:1);
      let concurrent=0;
      for(const [,delta] of events)if((concurrent+=delta)>=12)error(409,'所选时段已有 12 条选读同时展示，请调整时间。');
    }
    const params=[kind,bookId,title.trim(),body.trim(),state,starts,ends,actor,now];
    if(id)run('UPDATE editions SET kind=?,book_id=?,title=?,body=?,state=?,starts=?,ends=?,actor=?,updated=?,revision=revision+1 WHERE id=?',...params,id);
    const result=id||run('INSERT INTO editions(kind,book_id,title,body,state,starts,ends,actor,updated,token,revision) VALUES(?,?,?,?,?,?,?,?,?,?,1)',...params,token).lastInsertRowid;
    audit(state==='draft'?'保存选读草稿':starts>now?'排期选读':'发布选读','#'+result,title.trim(),actor);
    return {id:result};
  }

  function tickets(owner){
    return rows('SELECT id,category AS type,content,created AS date,state FROM feedback WHERE user_id=? ORDER BY created DESC LIMIT 100',owner).map(t=>({...t,
      replies:rows('SELECT side,body,created FROM engagement_ticket_replies WHERE owner=? AND ticket=? ORDER BY id',owner,t.id)}));
  }
  function reply(owner,id,body){
    if(typeof body!=='string' || !body.trim() || body.length>500)error(400,'补充内容限 1 至 500 字。');
    const ticket=get('SELECT state FROM feedback WHERE id=? AND user_id=?',id,owner);
    if(!ticket)error(404,'工单不存在。');
    run("UPDATE feedback SET state='待处理' WHERE id=? AND user_id=?",id,owner);
    run("INSERT INTO engagement_ticket_replies(ticket,owner,side,body,created) VALUES(?,?,'reader',?,?)",id,owner,body.trim(),new Date().toISOString());
    return ticket.state;
  }
  function diagnostic(id,d){
    if(!d || !code(d.version) || typeof d.online!=='boolean' || Object.keys(d).some(k=>!['version','online','reference','webview','android','error','lastSync'].includes(k)))error(400,'诊断信息无效。');
    const details={};
    if(d.reference!==undefined){
      if(!/^[a-f0-9]{16}$/.test(d.reference) || !['webview','android'].every(k=>typeof d[k]==='string' && /^[0-9.]{0,32}$/.test(d[k])) ||
        typeof d.error!=='string' || !/^(?:(?:reading-state|drafts|resources|ai|social|inbox) [1-5][0-9]{2})?$/.test(d.error))error(400,'诊断字段无效。');
      Object.assign(details,{reference:d.reference,webview:d.webview,android:d.android,error:d.error,lastSync:utc(d.lastSync)});
    }
    run('INSERT OR IGNORE INTO engagement_diagnostics(ticket,version,online,details) VALUES(?,?,?,?)',id,d.version,Number(d.online),JSON.stringify(details));
  }
  function delivery(input){
    const {minVersion=0,maxVersion=2147483647}=input||{};
    if(!code(minVersion) || !code(maxVersion) || minVersion>maxVersion)error(400,'版本范围无效。');
    const starts=utc(input?.starts), ends=utc(input?.ends);
    if(ends && ends<=(starts||new Date().toISOString()))error(400,'结束时间必须晚于开始时间。');
    const team=input?.team||'',category=input?.category||'服务公告';
    if(team && !get('SELECT 1 FROM model_groups WHERE name=?',team))error(400,'用户组不存在。');
    if(!['服务公告','更新提醒','反馈回复','账号安全','书籍通知'].includes(category))error(400,'通知类型无效。');
    return {minVersion,maxVersion,starts,ends,team,category};
  }
  function policy(id,input,token){
    const {minVersion,maxVersion,starts,ends,team,category}=delivery(input);
    run('INSERT INTO engagement_notice_policy VALUES(?,?,?,?,?,?,?)',id,minVersion,maxVersion,starts,ends,team,category);
    if(token)run('INSERT INTO engagement_notice_keys VALUES(?,?)',token,id);
  }
  function priorNotice(token){
    if(!token)return false;
    if(typeof token!=='string' || !/^[0-9a-f-]{36}$/.test(token))error(400,'操作编号无效。');
    return Boolean(get('SELECT 1 FROM engagement_notice_keys WHERE token=?',token));
  }
  function preview(owner,input){
    const {minVersion,maxVersion,team}=delivery(input);
    if(typeof owner!=='string')error(400,'通知对象无效。');
    return get(`SELECT count(*) AS recipients FROM users u WHERE u.enabled=1 AND (?='' OR u.id=?) AND (?='' OR EXISTS(
      SELECT 1 FROM model_members g WHERE g.owner=u.id AND g.team=? AND (g.until IS NULL OR g.until>unixepoch()*1000)))
      AND coalesce((SELECT version FROM engagement_events e WHERE e.owner=u.id ORDER BY at DESC LIMIT 1),0) BETWEEN ? AND ?`,owner,owner,team,team,minVersion,maxVersion);
  }
  function rememberRelease(release){
    if(release.sha256 && release.size>0)run('INSERT INTO engagement_release_log VALUES(?,?,?) ON CONFLICT(channel,code) DO UPDATE SET document=excluded.document',release.channel,release.code,JSON.stringify(release));
  }
  function releaseLog(){return rows('SELECT document FROM engagement_release_log ORDER BY channel,code DESC LIMIT 100').map(r=>JSON.parse(r.document));
  }
  const visible=`FROM reader_notices n LEFT JOIN engagement_notice_policy p ON p.notice=n.id
    WHERE n.withdrawn=0 AND (n.owner IS NULL OR n.owner=?) AND ? BETWEEN coalesce(p.min_version,0) AND coalesce(p.max_version,2147483647)
      AND (coalesce(p.team,'')='' OR EXISTS(SELECT 1 FROM model_members g WHERE g.owner=? AND g.team=p.team AND (g.until IS NULL OR g.until>unixepoch()*1000)))
      AND (p.starts IS NULL OR p.starts<=?) AND (p.ends IS NULL OR p.ends>?)`;
  function inbox(owner,version,id=null){
    const at=new Date().toISOString();
    if(!code(version))error(400,'版本号无效。');
    if(id!==null){
      if(!get('SELECT n.id '+visible+' AND n.id=?',owner,version,owner,at,at,id))error(404,'通知不存在。');
      run('INSERT OR IGNORE INTO engagement_notice_reads VALUES(?,?,?)',id,owner,at);
      return;
    }
    return rows(`SELECT n.id,CASE WHEN p.category IS NOT NULL AND p.category!='服务公告' THEN '【'||p.category||'】'||n.title ELSE n.title END AS title,n.body,coalesce(p.starts,n.created) AS created,EXISTS(SELECT 1 FROM engagement_notice_reads r WHERE r.notice=n.id AND r.owner=?) AS read
      `+visible+' ORDER BY created DESC,n.id DESC LIMIT 100',owner,owner,version,owner,at,at);
  }
  function rollout(release,value){
    if(!value || !validInt(value.percent,0,100) || value.code!==release.code)error(400,'发布版本或比例无效。');
    const names=value.testers||[];
    if(!Array.isArray(names) || names.length>100 || names.some(n=>typeof n!=='string' || !get('SELECT 1 FROM users WHERE name=? AND enabled=1',n)))error(400,'测试名单中有无效账号。');
    const testers=JSON.stringify([...new Set(names)]);
    const starts=utc(value.starts);
    run('INSERT OR REPLACE INTO engagement_rollout VALUES(?,?,?,?)',release.code,value.percent,starts,testers);
    run('INSERT INTO engagement_rollout_history(code,percent,starts,testers,at) VALUES(?,?,?,?,?)',release.code,value.percent,starts,testers,new Date().toISOString());
  }
  function eraseRolloutName(name){
    // Replaying an earlier configuration must not re-enroll a newly registered namesake.
    for(const table of ['engagement_rollout','engagement_rollout_history']){
      run(`UPDATE ${table} SET testers=(SELECT json_group_array(value) FROM json_each(testers) WHERE value<>?)
        WHERE EXISTS(SELECT 1 FROM json_each(testers) WHERE value=?)`,name,name);
    }
  }
  function releasePolicy(code){
    const cfg=get('SELECT code,percent,starts,testers FROM engagement_rollout WHERE code=?',code)||{code,percent:100,starts:null,testers:'[]'};
    return {...cfg,testers:JSON.parse(cfg.testers)};
  }
  function releaseFor(release,owner){
    const {percent,starts,testers}=releasePolicy(release.code);
    const bucket=owner ? createHash('sha256').update(release.code+'|'+owner).digest().readUInt32BE(0)%100 : 99;
    const targeted=testers.length && owner && testers.includes(get('SELECT name FROM users WHERE id=?',owner)?.name);
    return (bucket<percent || targeted) && (!starts || starts<=new Date().toISOString()) ? release : {code:0,size:0,changes:''};
  }
  function history(code){return rows('SELECT id,percent,starts,testers,at FROM engagement_rollout_history WHERE code=? ORDER BY id DESC LIMIT 30',code).map(r=>({...r,testers:JSON.parse(r.testers)}));}
  function seen(owner,version,ids){
    if(!Array.isArray(ids) || ids.length>100 || ids.some(id=>!validInt(id,1,Number.MAX_SAFE_INTEGER)))error(400,'通知列表无效。');
    const visibleIds=new Set(inbox(owner,version).map(n=>n.id));
    for(const id of new Set(ids))if(visibleIds.has(id))run('INSERT OR IGNORE INTO engagement_seen VALUES(?,?)',id,owner);
  }
  function requestCase(owner,id,reason){
    if(typeof id!=='string' || typeof reason!=='string' || !reason.trim() || reason.length>300)error(400,'请填写申请编号与举报原因。');
    const request=get('SELECT id FROM social_connections WHERE id=? AND requester<>? AND (low_user=? OR high_user=?)',id,owner,owner,owner);
    if(!request)error(404,'申请不存在。');
    run('INSERT OR IGNORE INTO engagement_request_cases(owner,request,reason,created) VALUES(?,?,?,?)',owner,id,reason.trim(),new Date().toISOString());
  }
  function requestCases(){return rows(`SELECT r.owner,r.request,r.created,r.resolved,u.name FROM engagement_request_cases r JOIN users u ON u.id=r.owner ORDER BY r.resolved,r.created DESC LIMIT 100`);}
  function requestEvidence(owner,id,reason,actor,audit){
    if(typeof reason!=='string' || !reason.trim() || reason.length>300)error(400,'请填写调阅原因。');
    const result=get(`SELECT r.reason,c.created AS sent,c.status,u.name FROM engagement_request_cases r JOIN social_connections c ON c.id=r.request JOIN users u ON u.id=c.requester
      WHERE r.owner=? AND r.request=? AND r.resolved=0 AND r.created>=?`,owner,id,new Date(Date.now()-30*day).toISOString());
    if(!result)error(404,'案件已结束或超过 30 天调阅期限。');
    audit('调阅好友申请举报',id,reason.trim(),actor);
    return result;
  }
  function resolveRequest(owner,id,reason,actor,audit){
    if(typeof reason!=='string' || !reason.trim() || reason.length>500)error(400,'请填写处理结果。');
    if(!run('UPDATE engagement_request_cases SET resolved=1 WHERE request=? AND owner=? AND resolved=0',id,owner).changes)error(409,'案件已处理或不存在。');
    run('INSERT INTO reader_notices(owner,title,body,created) VALUES(?,?,?,?)',owner,'好友申请举报处理结果',reason.trim(),new Date().toISOString());
    audit('处理好友申请举报',id,'已通知举报人',actor);
  }

  function report(period){
    const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
    const dayKey=k=>typeof k==='string' && /^\d{4}-\d{2}-\d{2}$/.test(k) && Number.isFinite(Date.parse(k)) && new Date(Date.parse(k)).toISOString().slice(0,10)===k;
    if(!dayKey(period.start) || period.start<new Date(Date.now()+8*3600000-30*day).toISOString().slice(0,10) || !dayKey(period.end) || period.end>today || period.start>period.end || Date.parse(period.end)-Date.parse(period.start)>30*day)error(400,'请选择截至今天、最多 31 天的统计范围。');
    const from=new Date(Date.parse(period.start+'T00:00:00+08:00')).toISOString();
    const to=new Date(Date.parse(period.end+'T00:00:00+08:00')+day).toISOString();
    const totals=Object.fromEntries(rows('SELECT kind,sum(amount) AS total FROM engagement_events WHERE at>=? AND at<? GROUP BY kind',from,to).map(r=>[r.kind,r.total]));
    const actions=rows('SELECT kind,count(DISTINCT owner) AS users,count(*) AS events FROM engagement_events WHERE at>=? AND at<? GROUP BY kind',from,to)
      .filter(r=>readerActions.includes(r.kind));
    const listening=rows("SELECT source,kind,sum(amount) AS amount,count(*) AS events FROM engagement_events WHERE at>=? AND at<? AND source!='' AND kind LIKE 'listen_%' AND kind!='listen_timer' GROUP BY source,kind",from,to);
    const failures=rows(`SELECT d.version, json_extract(d.details,'$.error') AS code,count(*) AS count FROM engagement_diagnostics d JOIN feedback f ON f.id=d.ticket
      WHERE f.created>=? AND f.created<? AND json_extract(d.details,'$.error')!='' GROUP BY d.version,code ORDER BY count DESC LIMIT 50`,from,to);
    const versions=rows(`WITH latest AS(SELECT owner,version,row_number() OVER(PARTITION BY owner ORDER BY at DESC,event DESC) AS pos
      FROM engagement_events WHERE at>=? AND at<?) SELECT version,count(*) AS users FROM latest WHERE pos=1 GROUP BY version ORDER BY version DESC`,from,to);
    // Only closed observation days are eligible. Registration alone never qualifies as a return.
    const retention=[1,7,30].map(offset=>get(`WITH eligible AS(
        SELECT id,date(joined,'+8 hours',?) AS revisit FROM users WHERE joined>=? AND joined<?)
      SELECT ? AS days,count(*) FILTER(WHERE revisit<?) AS eligible,count(*) FILTER(WHERE revisit>=?) AS pending,
        count(*) FILTER(WHERE revisit<? AND EXISTS(
        SELECT 1 FROM operation_stream s WHERE s.user_id=e.id AND s.action!='auth_register' AND s.at>=strftime('%Y-%m-%dT%H:%M:%fZ',e.revisit,'-8 hours') AND s.at<strftime('%Y-%m-%dT%H:%M:%fZ',e.revisit,'+1 day','-8 hours')
        UNION ALL SELECT 1 FROM engagement_events a WHERE a.owner=e.id AND a.at>=strftime('%Y-%m-%dT%H:%M:%fZ',e.revisit,'-8 hours') AND a.at<strftime('%Y-%m-%dT%H:%M:%fZ',e.revisit,'+1 day','-8 hours'))) AS returned
      FROM eligible e`,'+'+offset+' days',from,to,offset,today,today,today));
    // Count readers in sequence, within the selected observation window.
    const funnel=get(`WITH joined AS(SELECT id,joined FROM users WHERE joined>=? AND joined<?),
      opened AS(SELECT u.id,min(s.at) AS at FROM joined u JOIN usage_events s ON s.user_id=u.id AND s.action='read_open' AND s.at>=u.joined AND s.at<? GROUP BY u.id),
      paged AS(SELECT o.id,min(s.at) AS at FROM opened o JOIN usage_events s ON s.user_id=o.id AND s.action='page_turn' AND s.at>=o.at AND s.at<? GROUP BY o.id)
      SELECT (SELECT count(*) FROM joined) AS joined,(SELECT count(*) FROM opened) AS opened,(SELECT count(*) FROM paged) AS paged,
      (SELECT count(*) FROM paged p WHERE EXISTS(SELECT 1 FROM operation_stream s WHERE s.user_id=p.id AND s.at<? AND date(s.at,'+8 hours')>date(p.at,'+8 hours'))) AS revisit`,from,to,to,to,to);
    const writing=get(`WITH works AS(SELECT user_id,min(at) at FROM usage_events WHERE action='work_create' AND at>=? AND at<? GROUP BY user_id),
      chapters AS(SELECT w.user_id,min(e.at) at FROM works w JOIN usage_events e USING(user_id) WHERE e.action='chapter_add' AND e.at>=w.at AND e.at<? GROUP BY w.user_id),
      saved AS(SELECT c.user_id,min(e.at) at FROM chapters c JOIN usage_events e USING(user_id) WHERE e.action='chapter_edit' AND e.at>=c.at AND e.at<? GROUP BY c.user_id)
      SELECT (SELECT count(*) FROM works) AS works,(SELECT count(*) FROM chapters) AS chapters,(SELECT count(*) FROM saved) AS saved,
        (SELECT count(*) FROM saved s WHERE EXISTS(SELECT 1 FROM usage_events e WHERE e.user_id=s.user_id AND e.action='chapter_edit' AND date(e.at,'+8 hours')>date(s.at,'+8 hours') AND e.at<?)) AS continued`,from,to,to,to,to);
    const imports=get(`WITH imported AS(SELECT user_id,min(created) at FROM metrics WHERE kind='import' AND code='ok' AND user_id IS NOT NULL AND created>=? AND created<? GROUP BY user_id)
      SELECT count(*) imported,coalesce(sum(EXISTS(SELECT 1 FROM usage_events e WHERE e.user_id=i.user_id AND e.action='read_open' AND e.at>=i.at AND e.at<?)),0) opened FROM imported i`,from,to,to);
    const audience=get(`WITH flags AS(SELECT u.id,u.joined,u.active,
      EXISTS(SELECT 1 FROM usage_events e WHERE e.user_id=u.id AND e.at>=$from AND e.at<$to AND e.action IN ('read_open','page_turn')) AS r,
      EXISTS(SELECT 1 FROM usage_events e WHERE e.user_id=u.id AND e.at>=$from AND e.at<$to AND e.action IN ('work_create','chapter_add','chapter_edit')) AS w,
      EXISTS(SELECT 1 FROM usage_events e WHERE e.user_id=u.id AND e.at>=$from AND e.at<$to AND e.action='auth_login') AS login
      FROM users u WHERE u.joined<$to)
      SELECT count(*) FILTER(WHERE r AND NOT w) reader,count(*) FILTER(WHERE w AND NOT r) writer,count(*) FILTER(WHERE r AND w) both,
        count(*) FILTER(WHERE NOT r AND NOT w) inactive,count(*) FILTER(WHERE login) login,count(*) FILTER(WHERE joined>=$from) newUsers FROM flags`,{from,to});
    audience.frequentAi=get("SELECT count(*) n FROM(SELECT owner FROM model_calls WHERE at>=? AND at<? AND owner IS NOT NULL AND kind IN ('text','image') AND status='success' GROUP BY owner HAVING count(*)>=5)",Date.parse(from),Date.parse(to)).n;
    audience.quiet=get(`SELECT count(*) n FROM users u WHERE u.joined<? AND NOT EXISTS(SELECT 1 FROM operation_stream s WHERE s.user_id=u.id AND s.at>=? AND s.at<?)
      AND NOT EXISTS(SELECT 1 FROM engagement_events e WHERE e.owner=u.id AND e.at>=? AND e.at<?)`,from,from,to,from,to).n;
    return {period,totals,actions,retention,versions,funnel,writing,imports,audience,listening,failures};
  }
  function compare(period){
    const current=report(period);
    const width=Date.parse(period.end)-Date.parse(period.start)+day;
    const previousDate=d=>new Date(Date.parse(d)-width).toISOString().slice(0,10);
    const previous={start:previousDate(period.start),end:previousDate(period.end)};
    const oldest=new Date(Date.now()+8*3600000-30*day).toISOString().slice(0,10);
    return {current,previous:previous.start<oldest?null:report(previous),oldest};
  }
  function notices(){return rows(`SELECT n.id,n.owner,n.title,n.created,n.withdrawn,p.starts,p.ends,p.min_version,p.max_version,p.team,p.category,
      (SELECT count(*) FROM engagement_seen s WHERE s.notice=n.id) AS seen,
      (SELECT count(*) FROM engagement_notice_reads r WHERE r.notice=n.id) AS reads FROM reader_notices n LEFT JOIN engagement_notice_policy p ON p.notice=n.id ORDER BY n.id DESC LIMIT 100`);}
  return {record,activeEditions,editionList,changeEdition,tickets,reply,diagnostic,policy,inbox,rollout,eraseRolloutName,releasePolicy,releaseFor,report,compare,notices,preview,priorNotice,rememberRelease,releaseLog,history,seen,requestCase,requestCases,requestEvidence,resolveRequest,
    prune:()=>run('DELETE FROM engagement_events WHERE at<?',new Date(Date.now()-62*day).toISOString())};
}
