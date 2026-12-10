import { createHash } from 'node:crypto';

const dayMs = 86_400_000;
const shanghaiOffset = 8 * 3_600_000;
const dateKey = instant => new Date(instant + shanghaiOffset).toISOString().slice(0, 10);
const fail = (status, message) => Object.assign(new Error(message), {status});

export const reasons = {
  invalid_epub: 'EPUB 文件损坏', empty_txt: 'TXT 内容为空', unsupported: '格式不支持',
  storage: '空间不足', io: '读写中断', invalid: '文件无效', encoding: '编码错误',
  limit: '文件超出限制', other: '其他错误'
};

const catalog = {
  '账号': {app_open:'打开应用', auth_register:'注册账号', auth_login:'登录账号', auth_recover:'找回密码', auth_logout:'退出登录'},
  '书架': {shelf_search:'搜索书架', shelf_filter:'筛选书架', shelf_sort:'书架排序', book_remove:'移除书籍'},
  '导入': {import_start:'开始导入', encoding_change:'切换文本编码', import_result:'导入结果'},
  '阅读': {read_open:'打开阅读器', page_turn:'翻页', toc_jump:'目录跳转', book_search:'书内搜索',
    bookmark_add:'添加书签', bookmark_remove:'删除书签', bookmark_jump:'跳转书签',
    theme_change:'切换阅读主题', font_change:'调整字号', spacing_change:'调整行距'},
  '创作': {work_create:'创建作品', chapter_add:'添加章节', chapter_edit:'编辑章节', chapter_reorder:'章节排序',
    work_trash:'移入作品回收站', chapter_trash:'移入章节回收站', work_restore:'恢复作品', chapter_restore:'恢复章节', work_preview:'预览作品'},
  '导出': {export_start:'开始导出', export_result:'导出结果'},
  '备份与存储': {backup_save:'保存备份', backup_restore:'恢复备份', storage_open:'查看存储空间'},
  '反馈': {feedback_submit:'提交反馈'}
};
const features = new Map(Object.entries(catalog).flatMap(([group, entries]) =>
  Object.entries(entries).map(([action, label]) => [action, {action, label, group}])));
const serverActions = new Set(['auth_register','auth_login','auth_recover','auth_logout','feedback_submit','import_result','export_result']);
const draftReasons = new Map(Object.entries({
  conflict:'版本冲突',busy:'请求限流',session:'登录失效',invalid:'请求无效',service:'服务异常',network:'连接或应答异常'
}));

export function checkedUsage(body, now = Date.now()) {
  if (!/^[a-f0-9]{32}$/.test(body.event) || !features.has(body.action) || serverActions.has(body.action)) {
    throw fail(400, '无效的功能记录。');
  }
  return checkedTime(body.at,now);
}
function checkedTime(value,now) {
  // Validate calendar components as well as the UTC marker (Date.parse normalizes invalid dates).
  if (typeof value!=='string') throw fail(400,'功能记录时间无效。');
  const match = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,3}))?Z$/.exec(value);
  const at = Date.parse(value);
  if (!match || !Number.isFinite(at) || new Date(at).toISOString() !== match[1]+'.'+(match[2] || '').padEnd(3,'0')+'Z' ||
      at < now - 31 * dayMs || at > now + 5 * 60_000) throw fail(400, '功能记录时间无效或超出补报期限。');
  return new Date(Math.min(at, now)).toISOString();
}

function range(days, now) {
  if (days !== '7' && days !== '30') throw fail(400, '请选择近 7 天或近 30 天。');
  const count = Number(days), end = dateKey(now);
  const until = Date.parse(end+'T00:00:00+08:00') + dayMs, from = until - count * dayMs;
  return {
    period:{days:count,start:dateKey(from),end,timezone:'Asia/Shanghai'},
    dates:Array.from({length:count}, (_,i) => dateKey(from + i * dayMs)),
    bounds:[new Date(from).toISOString(), new Date(until).toISOString()]
  };
}

export function initializeOperations(db) {
  // Legacy result IDs were global and the server did not store a user. Preserve their NULL attribution.
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!db.prepare('PRAGMA table_info(metrics)').all().some(column => column.name === 'user_id')) {
      db.exec(`
        ALTER TABLE metrics RENAME TO metrics_unattributed;
        CREATE TABLE metrics(user_id TEXT REFERENCES users(id), event TEXT NOT NULL, kind TEXT NOT NULL, code TEXT NOT NULL, created TEXT NOT NULL);
        INSERT INTO metrics(event,kind,code,created) SELECT event,kind,code,created FROM metrics_unattributed;
        DROP TABLE metrics_unattributed;
      `);
    }
    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS metric_user_event ON metrics(user_id,event) WHERE user_id IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS metric_old_event ON metrics(event) WHERE user_id IS NULL;
      CREATE INDEX IF NOT EXISTS metric_dates ON metrics(created);
      CREATE INDEX IF NOT EXISTS metric_failure_dates ON metrics(kind,created) WHERE code!='ok';
      CREATE INDEX IF NOT EXISTS metric_user_dates ON metrics(user_id,created);
      CREATE INDEX IF NOT EXISTS feedback_dates ON feedback(created);
      CREATE INDEX IF NOT EXISTS feedback_user_dates ON feedback(user_id,created);
      CREATE INDEX IF NOT EXISTS users_joined ON users(joined);
      CREATE TABLE IF NOT EXISTS usage_events(
        user_id TEXT NOT NULL REFERENCES users(id), event TEXT NOT NULL,
        action TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY(user_id,event));
      CREATE INDEX IF NOT EXISTS usage_dates ON usage_events(at);
      CREATE INDEX IF NOT EXISTS usage_user_dates ON usage_events(user_id,at);
      CREATE TABLE IF NOT EXISTS draft_save_attempts(
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, event TEXT NOT NULL,
        work_hash TEXT NOT NULL, code TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY(user_id,event));
      CREATE INDEX IF NOT EXISTS draft_save_period ON draft_save_attempts(at);
      CREATE VIEW IF NOT EXISTS operation_stream AS
        SELECT user_id,action,at,'ok' AS code FROM usage_events
        UNION ALL SELECT id,'auth_register',joined,'ok' FROM users
        UNION ALL SELECT user_id,'feedback_submit',created,'ok' FROM feedback
        UNION ALL SELECT user_id,kind||'_result',created,code FROM metrics;
      COMMIT;
    `);
  } catch (e) { db.exec('ROLLBACK'); throw e; }

  const all = (sql,...args) => db.prepare(sql).all(...args);
  const get = (sql,...args) => db.prepare(sql).get(...args);
  const inPeriod = 'at >= ? AND at < ?';
  const day = "date(at,'+8 hours')";
  function counts({bounds,dates}, userId) {
    const args = userId ? [...bounds,userId] : bounds;
    const where = userId ? inPeriod+' AND user_id=?' : inPeriod;
    const totals = get(`SELECT COUNT(*) AS actions, COUNT(DISTINCT user_id) AS activeUsers,
      COUNT(*) FILTER (WHERE code != 'ok') AS failedResults, COUNT(*) FILTER (WHERE user_id IS NULL) AS unattributedResults
      FROM operation_stream WHERE ${where}`, ...args);
    const rows = new Map(all(`SELECT action,COUNT(*) AS actions,COUNT(DISTINCT user_id) AS users,
      COUNT(*) FILTER (WHERE user_id IS NULL) AS unattributedResults FROM operation_stream WHERE ${where} GROUP BY action`,...args)
      .map(row => [row.action,row]));
    const daily = new Map(all(`SELECT action,${day} AS date,COUNT(*) AS n FROM operation_stream
      WHERE ${where} GROUP BY action,date`,...args).map(row => [row.action+row.date,row.n]));
    return {
      totals,
      features:[...features.values()].map(feature => {
        const row = rows.get(feature.action);
        return {...feature,actions:row?.actions || 0,users:row?.users || 0,unattributedResults:row?.unattributedResults || 0,
          rate:totals.activeUsers ? Math.round((row?.users || 0) * 10_000 / totals.activeUsers) / 100 : 0,
          trend:dates.map(date => daily.get(feature.action+date) || 0)};
      })
    };
  }
  function accounts(bounds, userId) {
    const values = userId ? [...bounds,userId,userId] : bounds;
    const rows = all(`
      WITH activity AS (
        SELECT user_id,action, COUNT(*) OVER (PARTITION BY user_id) AS actions,
          ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY at DESC,action) AS pos
        FROM operation_stream WHERE ${inPeriod} AND user_id IS NOT NULL ${userId ? 'AND user_id=?' : ''}
      )
      SELECT u.id,u.name AS account,coalesce(p.display_name,u.name) AS displayName,CASE u.enabled WHEN 1 THEN '正常' ELSE '停用' END AS state,
        u.joined,u.active,COALESCE(a.actions,0) AS actions,a.action AS lastAction
      FROM users u LEFT JOIN reader_profiles p ON p.owner=u.id
      LEFT JOIN activity a ON a.user_id=u.id AND a.pos=1
      ${userId ? 'WHERE u.id=?' : ''} ORDER BY u.joined DESC,u.name`,...values);
    return rows.map(row => ({...row,lastAction:features.get(row.lastAction)?.label ?? null}));
  }
  function paged(params,total) {
    const pageSize=Math.max(1,Math.min(50,Math.trunc(Number(params.get('pageSize')))||12));
    const pages=Math.max(1,Math.ceil(total/pageSize));
    const page=Math.max(1,Math.min(pages,Math.trunc(Number(params.get('page')))||1));
    return {page,pageSize,total,pages};
  }
  function listUsers(params){
    const {bounds}=range(params.get('days')||'7',Date.now());
    const query=(params.get('q')||'').trim().toLowerCase().slice(0,180),state=params.get('state')||'';
    const from=' FROM users u LEFT JOIN reader_profiles p ON p.owner=u.id ';
    const where=" WHERE (?='' OR instr(lower(u.name),?)>0 OR instr(lower(u.id),?)>0 OR instr(lower(p.display_name),?)>0) AND (?='' OR u.enabled=?)";
    const args=[query,query,query,query,state,state==='正常'?1:0];
    if(state && !['正常','停用'].includes(state))throw fail(400,'账号状态无效。');
    const page=paged(params,get('SELECT COUNT(*) n'+from+where,...args).n);
    const items=all(`WITH selected AS (
      SELECT u.id,u.name account,coalesce(p.display_name,u.name) displayName,u.enabled,u.joined,u.active ${from} ${where}
      ORDER BY u.joined DESC,u.name LIMIT ? OFFSET ?),
      activity AS (SELECT user_id,COUNT(*) actions FROM operation_stream WHERE ${inPeriod} AND user_id IN (SELECT id FROM selected) GROUP BY user_id)
      SELECT s.id,s.account,s.displayName,CASE s.enabled WHEN 1 THEN '正常' ELSE '停用' END state,s.joined,s.active,coalesce(a.actions,0) actions
      FROM selected s LEFT JOIN activity a ON a.user_id=s.id ORDER BY s.joined DESC,s.account`,...args,page.pageSize,(page.page-1)*page.pageSize,...bounds);
    return {...page,items};
  }
  function listReports(params,actor='',legacy=false) {
    const query=(params.get('q')||'').trim().toLowerCase().slice(0,180),state=params.get('state')||'';
    if(state && !['待处理','处理中','已处理','open'].includes(state))throw fail(400,'反馈状态无效。');
    const conditions=[],args=[];
    if(query){
      conditions.push('(instr(lower(f.content),?) OR instr(lower(f.note),?) OR instr(lower(u.name),?) OR instr(lower(f.id),?) OR instr(lower(n.incident),?))');
      args.push(query,query,query,query,query);
    }
    if(state==='open')conditions.push("f.state!='已处理'");
    else if(state){conditions.push('f.state=?');args.push(state);}
    if(actor){conditions.push("(d.assignee IS NULL OR d.assignee='' OR d.assignee=?)");args.push(actor);}
    if(params.get('owner')){conditions.push('f.user_id=?');args.push(params.get('owner'));}
    const filters={ticketType:'f.category',ticketOwner:"coalesce(nullif(d.assignee,''),'未分配')",ticketPriority:"coalesce(d.priority,'普通')",ticketVersion:"coalesce(cast(x.version AS TEXT),'未知')"};
    for(const [key,col] of Object.entries(filters))if(params.get(key)){conditions.push(col+'=?');args.push(params.get(key));}
    if(params.get('ticketDue')){conditions.push("f.state!='已处理' AND coalesce(d.due,(unixepoch(f.created)+172800)*1000)<?");args.push(Date.now());}
    const joined=' FROM feedback f JOIN users u ON u.id=f.user_id LEFT JOIN desk_tickets d ON d.id=f.id LEFT JOIN engagement_diagnostics x ON x.ticket=f.id LEFT JOIN desk_ticket_notes n ON n.id=f.id ';
    const from=joined+
      (conditions.length?'WHERE '+conditions.join(' AND '):'');
    const page=paged(params,get('SELECT COUNT(*) n'+from,...args).n);
    const fields=legacy?'f.content,f.note':'substr(f.content,1,80) AS preview';
    const items=all(`SELECT f.id,f.user_id AS userId,u.name AS account,f.category AS type,${fields},f.created AS date,f.state,
      coalesce(d.priority,'普通') priority,coalesce(d.assignee,'') assignee,coalesce(d.due,(unixepoch(f.created)+172800)*1000) due
      ${from} ORDER BY f.created DESC,f.id LIMIT ? OFFSET ?`,...args,page.pageSize,(page.page-1)*page.pageSize);
    const scope=actor?" WHERE (d.assignee IS NULL OR d.assignee='' OR d.assignee=?)":'';
    const facets={};
    if(!legacy && !params.get('owner'))for(const key of ['ticketType','ticketOwner','ticketVersion']){
      facets[key]=all('SELECT DISTINCT '+filters[key]+' value '+joined+scope+' ORDER BY value LIMIT 200',...(actor?[actor]:[])).map(r=>r.value);
    }
    return {...page,items,facets};
  }
  return {
    period:days=>range(days,Date.now()).period,
    listUsers,listReports,
    recordFlow(user,body){
      if (!body || typeof body!=='object' || !['draft','shelf'].includes(body.kind) ||
          typeof body.event!=='string' || !/^[a-f0-9]{32}$/.test(body.event)) throw fail(400,'记录格式有误。');
      const keys=body.kind==='draft'?['kind','event','at','work','code']:['kind','event','at','message'];
      if (Object.keys(body).some(key=>!keys.includes(key))) throw fail(400,'记录字段有误。');
      const at=checkedTime(body.at,Date.now());
      if (body.kind==='draft') {
        if (typeof body.work!=='string' || !/^wr-[a-zA-Z0-9-]{1,120}$/.test(body.work) ||
            (body.code!=='ok' && !draftReasons.has(body.code))) throw fail(400,'书稿结果无效。');
        const workHash=createHash('sha256').update(user+'|'+body.work).digest('hex');
        db.prepare('INSERT INTO draft_save_attempts(user_id,event,work_hash,code,at) VALUES(?,?,?,?,?) ON CONFLICT(user_id,event) DO NOTHING')
          .run(user,body.event,workHash,body.code,at);
      } else {
        if (!Number.isSafeInteger(body.message) || body.message<=0) throw fail(400,'书籍消息编号无效。');
        const saved=db.prepare('UPDATE shared_book_receipts SET shelved=1 WHERE message_id=? AND recipient=?').run(body.message,user);
        if (!saved.changes) throw fail(404,'未找到当前账号收到的可入架书籍。');
      }
    },
    pruneFlows(){
      const cutoff=new Date(Date.now()-31*dayMs).toISOString();
      db.prepare('DELETE FROM draft_save_attempts WHERE at<?').run(cutoff);
      db.prepare('DELETE FROM shared_book_receipts WHERE sent_at<?').run(cutoff);
    },
    overview(days,role='owner') {
      const window = range(days,Date.now()), {period,dates,bounds} = window;
      const {totals, features:featureRows} = counts(window);
      const newUsers = get('SELECT COUNT(*) AS n FROM users WHERE joined>=? AND joined<?',...bounds).n;
      const byDay = new Map(all(`SELECT ${day} AS date, COUNT(*) AS actions,COUNT(DISTINCT user_id) AS activeUsers,
        COUNT(*) FILTER (WHERE action='auth_register') AS newUsers,COUNT(*) FILTER (WHERE code!='ok') AS failedResults
        FROM operation_stream WHERE ${inPeriod} GROUP BY date`,...bounds).map(row => [row.date,row]));
      const errors = all(`SELECT kind,code,COUNT(*) AS count,COUNT(DISTINCT user_id) AS users
        FROM metrics WHERE created>=? AND created<? AND code!='ok' GROUP BY kind,code ORDER BY count DESC,kind,code`,...bounds)
        .map(row => ({...row,label:reasons[row.code] || reasons.other}));
      // Keep the newest failures of each kind so switching the task filter can show a quieter kind.
      const errorsRecent = role!=='owner'?[]:['import','export'].flatMap(kind => all(`
        SELECT m.kind,m.code,m.created AS at,m.user_id AS userId,u.name AS account
        FROM metrics m LEFT JOIN users u ON u.id=m.user_id
        WHERE m.created>=? AND m.created<? AND m.kind=? AND m.code!='ok'
        ORDER BY m.created DESC,m.rowid DESC LIMIT 100`,...bounds,kind))
        .sort((a,b) => b.at.localeCompare(a.at))
        .map(row => ({...row,label:reasons[row.code] || reasons.other}));
      const transfer = Object.fromEntries(['import','export'].map(kind =>
        [kind+'s',featureRows.find(f => f.action === kind+'_result').actions]));
      const draft=get(`SELECT COUNT(*) AS attempts, COUNT(*) FILTER (WHERE code!='ok') AS failures,
        COUNT(DISTINCT CASE WHEN code!='ok' THEN work_hash END) AS affectedWorks
        FROM draft_save_attempts WHERE ${inPeriod}`,...bounds);
      draft.reasons=all(`SELECT code,COUNT(*) AS count FROM draft_save_attempts
        WHERE ${inPeriod} AND code!='ok' GROUP BY code ORDER BY count DESC,code`,...bounds)
        .map(row=>({...row,label:draftReasons.get(row.code)}));
      const share=get(`SELECT COUNT(*) AS delivered, COUNT(*) FILTER (WHERE shelved=1) AS shelved
        FROM shared_book_receipts WHERE sent_at>=? AND sent_at<?`,...bounds);
      return {period,kpis:{...totals,...get('SELECT count(*) totalUsers,count(*) FILTER(WHERE enabled=1) enabledUsers FROM users'),
        newUsers,pendingFeedback:get("SELECT count(*) n FROM feedback WHERE state='待处理'").n},transfer,flows:{draft,share},
        trend:dates.map(date => byDay.get(date) || {date,actions:0,activeUsers:0,newUsers:0,failedResults:0}),
        features:featureRows,errors,errorsRecent};
    },
    detail(days, userId) {
      const window = range(days,Date.now()), [user] = accounts(window.bounds,userId);
      if (!user) throw fail(404,'账号不存在。');
      const recent = all(`SELECT action,at,code FROM operation_stream WHERE ${inPeriod} AND user_id=?
        ORDER BY at DESC,action LIMIT 100`,...window.bounds,userId)
        .map(row => ({...features.get(row.action),at:row.at,code:row.code,result:row.code==='ok'?'成功':reasons[row.code] || reasons.other}));
      return {period:window.period,user,features:counts(window,userId).features,recent};
    }
  };
}
