// Operational metadata only. Circulation permissions are separate from blob ownership.
export function createConsole(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS reader_restrictions(
      owner TEXT REFERENCES users(id) ON DELETE CASCADE,kind TEXT NOT NULL,until INTEGER NOT NULL,
      reason TEXT NOT NULL,PRIMARY KEY(owner,kind));
    CREATE TABLE IF NOT EXISTS message_cases(
      owner TEXT REFERENCES users(id) ON DELETE CASCADE, message INTEGER REFERENCES social_messages(message_id) ON DELETE CASCADE,
      reason TEXT NOT NULL, created TEXT NOT NULL, resolved INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(owner,message));
    CREATE TABLE IF NOT EXISTS operators (
      name TEXT PRIMARY KEY, role TEXT NOT NULL, salt TEXT NOT NULL, proof TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS admin_audit (
      id INTEGER PRIMARY KEY, at TEXT NOT NULL, actor TEXT NOT NULL,
      action TEXT NOT NULL, subject TEXT NOT NULL, reason TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS service_downtime(kind TEXT PRIMARY KEY, reason TEXT NOT NULL, until INTEGER);
    CREATE TABLE IF NOT EXISTS service_switches (
      kind TEXT PRIMARY KEY, paused INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reader_notices (
      id INTEGER PRIMARY KEY, owner TEXT REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL, body TEXT NOT NULL, created TEXT NOT NULL, withdrawn INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS distribution_grants (
      book TEXT PRIMARY KEY REFERENCES system_books(id) ON DELETE CASCADE,
      allowed INTEGER NOT NULL, basis TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS notice_reader ON reader_notices(owner,id);
  `);
  const rows=(sql,...args)=>db.prepare(sql).all(...args);
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  const audit=(action,subject,reason,actor='admin')=>run(
    'INSERT INTO admin_audit(at,actor,action,subject,reason) VALUES(?,?,?,?,?)',
    new Date().toISOString(),actor,action,subject,reason);
  const invalid=(message,status=400)=>{throw Object.assign(new Error(message),{status});};
  const kinds=['text','image','speech'];
  function paused(kind) {
    return Boolean(db.prepare('SELECT s.paused FROM service_switches s LEFT JOIN service_downtime d USING(kind) WHERE kind=? AND (d.until IS NULL OR d.until>?)').get(kind,Date.now())?.paused);
  }
  function modify(body,actor='admin') {
    const {action,subject,value,reason}=body||{};
    const recordAction=(action,object,description)=>audit(action,object,description,actor);
    if(typeof reason!=='string'||!reason.trim()||reason.length>500)invalid('请填写 1 至 500 字的操作说明。');
    if(typeof subject!=='string'||subject.length>100)invalid('所选对象无效。');
    if(action==='service' && [...kinds,'selfcheck'].includes(subject) && typeof value==='boolean'){
      const until=body.until??null;
      if(until!==null && (!Number.isSafeInteger(until) || until<=Date.now() || until>8640000000000000))invalid('请选择未来的恢复时间。');
      run('INSERT OR REPLACE INTO service_downtime VALUES(?,?,?)',subject,reason,value?until:null);
      run('INSERT OR REPLACE INTO service_switches VALUES(?,?)',subject,Number(value));
      recordAction(value?'暂停服务':'恢复服务',subject,reason);
    }else if(action==='grant' && typeof value==='boolean'){
      if(!db.prepare('SELECT id FROM system_books WHERE id=?').get(subject))invalid('书目不存在。',404);
      if(db.prepare('SELECT 1 FROM desk_rights WHERE book=?').get(subject))invalid('请在版权记录中更新授权版本。',409);
      run('INSERT OR REPLACE INTO distribution_grants VALUES(?,?,?)',subject,Number(value),reason);
      recordAction(value?'授权推送':'停止推送',subject,reason);
    }else if(action==='restrict'){
      const {kind,days}=value||{};
      if(!['text','image','speech','invite','message','attachment'].includes(kind) || ![0,1,7,30].includes(days))invalid('限制类型或时限无效。');
      if(!db.prepare('SELECT id FROM users WHERE id=?').get(subject))invalid('找不到读者。',404);
      if(days)run('INSERT OR REPLACE INTO reader_restrictions VALUES(?,?,?,?)',subject,kind,Date.now()+days*86400000,reason);
      else run('DELETE FROM reader_restrictions WHERE owner=? AND kind=?',subject,kind);
      recordAction(days?'限制功能':'解除限制',subject,kind+' · '+days+' 天 · '+reason);
    }else if(action==='case'){
      if(!run('UPDATE message_cases SET resolved=1 WHERE owner=? AND message=? AND resolved=0',subject,value).changes)invalid('举报已处理或不存在。',409);
      run('INSERT INTO reader_notices(owner,title,body,created) VALUES(?,?,?,?)',subject,'举报处理结果',reason,new Date().toISOString());
      recordAction('处理举报',String(value),'已通知举报人');
    }else if(action==='notice'){
      if(typeof value!=='string'||!value.trim()||value.length>80)invalid('标题需在 1 至 80 字以内。');
      if(subject && !db.prepare('SELECT id FROM users WHERE id=?').get(subject))invalid('收件人不存在。',404);
      const result=run('INSERT INTO reader_notices(owner,title,body,created) VALUES(?,?,?,?)',
        subject||null,value.trim(),reason.trim(),new Date().toISOString());
      recordAction('发布通知',String(result.lastInsertRowid),subject?'指定读者':'全部读者');
      return Number(result.lastInsertRowid);
    }else if(action==='withdraw'){
      if(!run('UPDATE reader_notices SET withdrawn=1 WHERE id=? AND withdrawn=0',subject).changes)invalid('通知已撤回或不存在。',409);
      recordAction('撤回通知',subject,reason);
    }else invalid('管理操作无效。');
  }
  function permitted(owner,kind){
    if(db.prepare('SELECT 1 FROM reader_restrictions WHERE owner=? AND kind=? AND until>?').get(owner,kind,Date.now()))invalid('此功能已被临时限制。',403);
  }
  function report(owner,message,reason){
    if(!Number.isSafeInteger(message) || typeof reason!=='string'||!reason.trim()||reason.length>300)invalid('请填写举报原因。');
    const found=db.prepare(`SELECT m.message_id FROM social_messages m JOIN social_connections c ON c.id=m.connection_id
      WHERE m.message_id=? AND m.sender_id<>? AND (c.low_user=? OR c.high_user=?)`).get(message,owner,owner,owner);
    if(!found)invalid('消息不存在。',404);
    run('INSERT OR IGNORE INTO message_cases(owner,message,reason,created) VALUES(?,?,?,?)',owner,message,reason.trim(),new Date().toISOString());
  }
  function diagnostic(owner){
    return {
      restrictions:rows('SELECT kind,until,reason FROM reader_restrictions WHERE owner=? AND until>?',owner,Date.now()),
      resources:db.prepare('SELECT count(*) AS files,coalesce(sum(size),0) AS bytes FROM archive_resources WHERE owner=?').get(owner),
      drafts:rows(`SELECT d.id,d.title,d.version,d.created,d.deleted,(SELECT count(*) FROM cloud_chapter_history h
          WHERE h.owner=d.owner AND h.work=d.local_key) AS history FROM cloud_drafts d WHERE d.owner=? ORDER BY d.created DESC LIMIT 50`,owner)
    };
  }
  function summary(days) {
    const since=new Date(Date.now()+8*3600000-(days-1)*86400000).toISOString().slice(0,10);
    return {
      cases:rows(`SELECT r.owner,r.message,r.reason,r.created,r.resolved,u.name,m.sender_id,m.sent_at,sender.name AS sender FROM message_cases r
        JOIN users u ON u.id=r.owner JOIN social_messages m ON m.message_id=r.message JOIN users sender ON sender.id=m.sender_id ORDER BY r.resolved,r.created DESC LIMIT 100`),
      storage:db.prepare('SELECT count(*) AS files,coalesce(sum(size),0) AS bytes FROM archive_blobs').get(),
      operators:rows('SELECT name,role FROM operators ORDER BY name'),
      downtime:rows('SELECT * FROM service_downtime'),switches:Object.fromEntries([...kinds,'selfcheck'].map(kind=>[kind,paused(kind)])),
      usage:rows(`SELECT day,kind,requests AS used FROM ai_daily_usage WHERE scope='site' AND day>=?
        UNION ALL SELECT day,'speech',characters FROM voice_daily_usage WHERE scope='site' AND day>=? ORDER BY day DESC`,since,since),
      audit:rows('SELECT at,actor,action,subject,reason FROM admin_audit ORDER BY id DESC LIMIT 100'),
      notices:rows('SELECT id,owner,title,created,withdrawn FROM reader_notices ORDER BY id DESC LIMIT 100')
    };
  }
  function inbox(owner) {
    return rows('SELECT id,title,body,created FROM reader_notices WHERE withdrawn=0 AND (owner IS NULL OR owner=?) ORDER BY id DESC LIMIT 100',owner);
  }
  function requireOpen(kind){
    if(!paused(kind))return;
    const item=db.prepare('SELECT * FROM service_downtime WHERE kind=?').get(kind);
    invalid('该服务已临时暂停。'+(item?.reason || '')+(item?.until?'，预计 '+new Date(item.until).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})+' 恢复。':''),503);
  }
  return {modify,audit,summary,requireOpen,paused,inbox,report,permitted,diagnostic};
}
