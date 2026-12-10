const day=86400000;
const rules={
  registers:{name:'注册量集中',view:'users',limit:20,unit:'个账号 / 10 分钟'},
  saves:{name:'云稿保存失败',view:'errors',limit:3,unit:'次失败 / 小时'},
  upstream:{name:'模型调用异常',view:'models',limit:3,unit:'次异常 / 小时'},
  quota:{name:'模型额度受限',view:'models',limit:3,unit:'个账号 / 小时'},
  tickets:{name:'超过 48 小时的待处理反馈',view:'feedback',limit:1,unit:'个工单'},
  download:{name:'高频附件下载',view:'cases',limit:60,unit:'次 / 账号 / 10 分钟'},
  attachment:{name:'同一附件集中转发',view:'cases',limit:10,unit:'个会话 / 小时'},
  invites:{name:'短时密集好友申请',view:'cases',limit:10,unit:'次 / 账号 / 小时'},
  login:{name:'后台登录失败',view:'audit',limit:5,unit:'次 / 小时'}
};
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
export function createOversight(db,audit){
  db.exec(`CREATE TABLE IF NOT EXISTS alert_rules(kind TEXT PRIMARY KEY,threshold INTEGER NOT NULL,snooze INTEGER NOT NULL DEFAULT 0,handler TEXT NOT NULL DEFAULT '',note TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS share_holds(message INTEGER PRIMARY KEY REFERENCES social_messages(message_id) ON DELETE CASCADE,until INTEGER NOT NULL,reason TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS hourly_downloads(owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,slot INTEGER NOT NULL,n INTEGER NOT NULL,PRIMARY KEY(owner,slot));`);
  const get=(sql,...params)=>db.prepare(sql).get(...params),rows=(sql,...params)=>db.prepare(sql).all(...params);
  const run=(sql,...params)=>db.prepare(sql).run(...params);
  function queue(){
    const now=Date.now(),iso=ms=>new Date(ms).toISOString(),hour=iso(now-3600000);
    const values={
      registers:get('SELECT count(*) n FROM users WHERE joined>=?',iso(now-600000)).n,
      saves:get("SELECT count(*) n FROM draft_save_attempts WHERE at>=? AND code!='ok'",hour).n,
      upstream:get("SELECT count(*) n FROM model_calls WHERE at>=? AND status IN ('failed','parse_failed','timeout','interrupted')",now-3600000).n,
      quota:get("SELECT count(DISTINCT owner) n FROM model_calls WHERE at>=? AND status='rejected' AND http_status=429",now-3600000).n,
      tickets:get("SELECT count(*) n FROM feedback WHERE state='待处理' AND created<=?",iso(now-2*day)).n,
      download:get('SELECT max(n) n FROM (SELECT sum(n) n FROM hourly_downloads WHERE slot>=? GROUP BY owner)',Math.floor(now/60000)-9).n||0,
      attachment:get('SELECT max(n) n FROM (SELECT count(DISTINCT connection_id) n FROM social_messages WHERE sent_at>=? AND resource_id IS NOT NULL GROUP BY resource_id)',hour).n||0,
      invites:get('SELECT max(n) n FROM (SELECT count(*) n FROM social_connections WHERE created>=? GROUP BY requester)',hour).n||0,
      login:get("SELECT count(*) n FROM admin_audit WHERE action='后台登录失败' AND at>=?",hour).n
    };
    return Object.entries(rules).map(([kind,rule])=>{
      const custom=get('SELECT * FROM alert_rules WHERE kind=?',kind);
      const threshold=custom?.threshold||rule.limit,current=values[kind];
      return {kind,...rule,current,threshold,active:current>=threshold && !(custom?.snooze>now),snooze:custom?.snooze||0,handler:custom?.handler||'',note:custom?.note||''};
    });
  }
  function messageCase(owner,id,actor,reason){
    if(typeof reason!=='string'||!reason.trim()||reason.length>300)fail(400,'请填写本次调阅原因。');
    const result=get(`SELECT m.message_id,m.body,m.sent_at,m.resource_id IS NOT NULL AS attachment,
      json_extract(m.resource_json,'$.filename') filename,m.sender_id,r.reason FROM message_cases r JOIN social_messages m ON m.message_id=r.message
      WHERE r.owner=? AND r.message=? AND resolved=0 AND r.created>=?`,owner,id,new Date(Date.now()-30*day).toISOString());
    if(!result)fail(404,'案件已结束或超过 30 天调阅期限。');
    audit('调阅举报证据',String(id),reason,actor);
    return result;
  }
  return {queue,messageCase,
    today(){
      const now=Date.now(),start=Math.floor((now+8*3600000)/day)*day-8*3600000;
      const stats=(a,b)=>{
        const from=new Date(a).toISOString(),to=new Date(b).toISOString();
        return {active:get('SELECT count(DISTINCT user_id) n FROM operation_stream WHERE at>=? AND at<=?',from,to).n,
          joined:get('SELECT count(*) n FROM users WHERE joined>=? AND joined<=?',from,to).n,
          saves:get("SELECT count(*) n FROM draft_save_attempts WHERE at>=? AND at<=? AND code!='ok'",from,to).n};
      };
      return {now,today:stats(start,now),yesterday:stats(start-day,now-day)};
    },
    countDownload(owner){
      run('INSERT INTO hourly_downloads VALUES(?,?,1) ON CONFLICT(owner,slot) DO UPDATE SET n=n+1',owner,Math.floor(Date.now()/60000));
    },
    prune(){run('DELETE FROM hourly_downloads WHERE slot<?',Math.floor(Date.now()/60000)-60);},
    configure(actor,body){
      const {kind,threshold,hours,note}=body;
      if(!Object.hasOwn(rules,kind)||!Number.isSafeInteger(threshold)||threshold<1||threshold>100000||![0,1,4,24].includes(hours)||typeof note!=='string'||!note.trim()||note.length>300)fail(400,'请检查阈值、暂缓时间及原因。');
      run('INSERT OR REPLACE INTO alert_rules VALUES(?,?,?,?,?)',kind,threshold,hours?Date.now()+hours*3600000:0,actor,note);
      audit('更新告警规则',kind,threshold+' · 暂缓 '+hours+' 小时 · '+note,actor);
    },
    hold(actor,owner,id,reason,days){
      const msg=messageCase(owner,id,actor,reason);
      if(!msg.attachment||![0,1,7,30].includes(days))fail(400,'请选择附件和有效时限。');
      if(days)run('INSERT OR REPLACE INTO share_holds VALUES(?,?,?)',id,Date.now()+days*day,reason);
      else run('DELETE FROM share_holds WHERE message=?',id);
      audit(days?'暂停附件分享':'恢复附件分享',String(id),reason,actor);
    },
    sessions(owner){return rows("SELECT substr(token,1,24) id,expires FROM sessions WHERE user_id=? AND expires>? ORDER BY expires DESC",owner,Date.now());},
    revoke(owner,id,actor,reason){
      if(!/^[a-f0-9]{24}$/.test(id)||typeof reason!=='string'||!reason.trim()||reason.length>300)fail(400,'请检查会话与处置原因。');
      if(!run('DELETE FROM sessions WHERE user_id=? AND substr(token,1,24)=?',owner,id).changes)fail(404,'会话已结束。');
      audit('撤销读者会话',owner,reason,actor);
    }
  };
}
