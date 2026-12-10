import {createHash, randomUUID} from 'node:crypto';
import {createBackupDesk} from './ops-backups.mjs';

import {deliveryDesk} from './ops-delivery.mjs';

const day=86400000;
const timestamp=()=>new Date().toISOString();
const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status});};
const text=(value,max,required=true)=>typeof value==='string' && value.length<=max && (!required || value.trim().length>0);
const uuid=value=>typeof value==='string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const statuses=['待处理','处理中','已处理'];
const deadlines={'普通':48,'优先':24,'紧急':4};
function firstResponseDeadline(created,priority){
  const start=Date.parse(created);
  if(priority==='紧急')return start+4*3600000;
  const due=new Date(start+8*3600000);
  do{due.setUTCDate(due.getUTCDate()+1);}while([0,6].includes(due.getUTCDay()));
  return due.getTime()-8*3600000;
}

export function createDesk({db,file,tx,drafts,catalog,catalogCover,housekeeping,audit}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS desk_batches(
      id TEXT PRIMARY KEY, book TEXT NOT NULL REFERENCES system_books(id) ON DELETE CASCADE,
      signature TEXT NOT NULL, actor TEXT NOT NULL, reason TEXT NOT NULL, at TEXT NOT NULL, result TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS desk_batches_book ON desk_batches(book,at);
    CREATE TABLE IF NOT EXISTS desk_tickets(
      id TEXT PRIMARY KEY REFERENCES feedback(id) ON DELETE CASCADE, assignee TEXT NOT NULL, priority TEXT NOT NULL,
      revision INTEGER NOT NULL, due INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS desk_urgent_intake AFTER INSERT ON feedback WHEN NEW.category IN ('书稿丢失','账号安全')
      BEGIN INSERT OR IGNORE INTO desk_tickets VALUES(NEW.id,'','紧急',0,round(unixepoch(NEW.created,'subsec')*1000)+14400000); END;
    CREATE TABLE IF NOT EXISTS desk_ticket_notes(id TEXT PRIMARY KEY REFERENCES feedback(id) ON DELETE CASCADE,
      incident TEXT NOT NULL,outcome TEXT NOT NULL,fix TEXT NOT NULL,followup TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS desk_ticket_events(id INTEGER PRIMARY KEY,ticket TEXT NOT NULL REFERENCES feedback(id) ON DELETE CASCADE,
      actor TEXT NOT NULL,at TEXT NOT NULL,body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS desk_recoveries(
      request TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, source TEXT NOT NULL,
      copy TEXT NOT NULL, signature TEXT NOT NULL);
  `);
  const get=(sql,...args)=>db.prepare(sql).get(...args);
  const all=(sql,...args)=>db.prepare(sql).all(...args);
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  const backups=createBackupDesk({db,file,audit,tx});
  function rights(book) {
    const record=get('SELECT id,title,author,digest,size,format,source,(SELECT verified FROM desk_catalog_checks WHERE book=system_books.id) verified FROM system_books WHERE id=?',book);
    if(!record) fail('找不到这本书。',404);
    const versions=all('SELECT * FROM desk_rights WHERE book=? ORDER BY version DESC LIMIT 30',book);
    const legacy=get('SELECT allowed,basis FROM distribution_grants WHERE book=?',book);
    const current=versions[0];
    const scope=all('SELECT coalesce(u.name,s.owner) account FROM desk_grant_recipients s LEFT JOIN users u ON u.id=s.owner WHERE s.book=? AND s.version=? ORDER BY account',book,current?.version||0).map(r=>r.account);
    const details=get('SELECT category,description FROM desk_catalog_details WHERE book=?',book)||{};
    const origins=all(`SELECT origin FROM desk_catalog_origins WHERE book=? UNION SELECT CASE source WHEN 'admin' THEN '后台导入' ELSE '历史读者上传' END FROM system_books WHERE id=?
      UNION SELECT CASE kind WHEN 'work' THEN '私人作品' WHEN 'import' THEN '私人归档' ELSE '好友附件' END FROM archive_resources
        WHERE digest=(SELECT digest FROM system_books WHERE id=?)`,book,book,book).map(r=>r.origin);
    return {record,scope,details,origins,versions,version:current?.version||0,status:current?.status||(legacy?.allowed?'已授权':'待核验'),
      expired:Boolean(current?.expiry && current.expiry<=Date.now()),basis:current?.basis||legacy?.basis||'',
      batches:all('SELECT id,actor,reason,at,result FROM desk_batches WHERE book=? ORDER BY at DESC LIMIT 20',book)
        .map(row=>({...row,result:JSON.parse(row.result)}))};
  }
  function updateRights(book,body,actor) {
    const {base,status,holder,basis,expiry,edition}=body;
    if(!['待核验','已授权','已下架'].includes(status) || !text(holder,100,status==='已授权') ||
      !text(edition,100) || !text(basis,500) || (expiry!==null && (!Number.isSafeInteger(expiry) || expiry<=0 || status==='已授权' && expiry<=Date.now() || expiry>8640000000000000)))
      fail('请核对版权状态、版本、权利人、依据和有效期。');
    const scope=body.scope??[],category=body.category??'',description=body.description??'';
    if(!Array.isArray(scope) || scope.length>100 || scope.some(v=>!text(v,80)) || !text(category,80,false) || !text(description,500,false))fail('对象名单、分类或简介无效。');
    const approved=new Set(scope.map(value=>{
      const u=get('SELECT id FROM users WHERE id=? OR name=? COLLATE NOCASE',value.trim(),value.trim());
      if(!u)fail('授权对象不存在：'+value,404);
      return u.id;
    }));
    const previous=rights(book);
    if(previous.version!==base)fail('授权资料已更新，请重新载入。',409);
    if(status==='已授权')catalog.verifyFile(book);
    if(body.title!==undefined || body.author!==undefined){
      if(!text(body.title,180) || !text(body.author,180,false))fail('请核对书名和作者。');
      run('UPDATE system_books SET title=?,author=? WHERE id=?',body.title.trim(),body.author.trim(),book);
    }
    run('INSERT INTO desk_rights VALUES(?,?,?,?,?,?,?,?,?)',book,base+1,status,holder.trim(),basis.trim(),expiry,edition.trim(),actor,timestamp());
    run('INSERT OR REPLACE INTO distribution_grants(book,allowed,basis) VALUES(?,?,?)',book,Number(status==='已授权'),basis.trim());
    run('INSERT OR REPLACE INTO desk_catalog_details VALUES(?,?,?)',book,category,description);
    for(const owner of approved)run('INSERT INTO desk_grant_recipients VALUES(?,?,?)',book,base+1,owner);
    audit('更新版权记录',book,status+' · '+edition.trim()+' · '+basis.trim(),actor);
    return {version:base+1};
  }
  const delivery=deliveryDesk({db,catalog,tx,audit});
  function ticket(id){
    const item=get(`SELECT f.*,u.name account,coalesce(d.assignee,'') assignee,coalesce(d.priority,'普通') priority,
      coalesce(d.revision,0) revision,d.due FROM feedback f JOIN users u ON u.id=f.user_id LEFT JOIN desk_tickets d ON d.id=f.id WHERE f.id=?`,id);
    if(!item)fail('找不到这条工单。',404);
    item.due??=Date.parse(item.created)+2*day;
    const replies=all('SELECT side,body,created FROM engagement_ticket_replies WHERE ticket=? ORDER BY id DESC LIMIT 100',id).reverse();
    const diagnosis=get('SELECT version,online,details FROM engagement_diagnostics WHERE ticket=?',id);
    item.firstResponseDue=firstResponseDeadline(item.created,item.priority);
    item.firstResponseAt=get("SELECT min(created) at FROM engagement_ticket_replies WHERE ticket=? AND side='staff'",id).at;
    const notes=get('SELECT * FROM desk_ticket_notes WHERE id=?',id)||{};
    const events=all('SELECT at,actor,body FROM desk_ticket_events WHERE ticket=? ORDER BY id DESC LIMIT 50',id);
    return {item,replies,notes,events,diagnosis:diagnosis?{...diagnosis,details:JSON.parse(diagnosis.details)}:null,
      operators:['admin',...all("SELECT name FROM operators WHERE role='support' ORDER BY name").map(row=>row.name)]};
  }
  function bumpOnReaderReply(id,previousState){
    const previous=get('SELECT priority FROM desk_tickets WHERE id=?',id);
    const hours=deadlines[previous?.priority||'普通'];
    const due=Date.now()+hours*3600000;
    run(`INSERT INTO desk_tickets VALUES(?,'','普通',1,?) ON CONFLICT(id) DO UPDATE SET
      revision=revision+1, due=CASE WHEN ?='已处理' THEN excluded.due ELSE due END`,id,
      previousState==='已处理'?due:(Date.parse(get('SELECT created FROM feedback WHERE id=?',id).created)+2*day),previousState);
  }
  function updateTicket(id,body,actor){
    const {item,operators,notes}=ticket(id);
    const incident=body.incident??notes.incident??'',outcome=body.outcome??notes.outcome??'',fix=body.fix??notes.fix??'',followup=body.followup??notes.followup??'';
    if(!text(incident,80,false) || !['','已修复','待用户确认','无法复现','建议采纳','合并重复'].includes(outcome) ||
      !text(fix,64,false) || typeof followup!=='string' || followup && !/^\d{4}-\d{2}-\d{2}$/.test(followup) ||
      !text(body.groupUpdate??'',300,false) || body.groupUpdate && !incident.trim())fail('请核对关联问题、处理结果和回访日期。');
    const {base,state,note,priority,assignee,reply}=body;
    if(item.revision!==base)fail('工单已被更新，请重开工单后查看。',409);
    if(!statuses.includes(state) || !text(note,300,false) || !text(reply,1500,false) || !Object.hasOwn(deadlines,priority) ||
      (assignee!=='' && !operators.includes(assignee)))fail('请核对状态、经办人和回复内容。');
    // Keep the original deadline while a ticket is active. Reopening starts a fresh SLA.
    const start=item.state==='已处理' && state!=='已处理'?Date.now():item.due-deadlines[item.priority]*3600000;
    run('INSERT OR REPLACE INTO desk_tickets VALUES(?,?,?,?,?)',id,assignee,priority,base+1,start+deadlines[priority]*3600000);
    run('UPDATE feedback SET state=?,note=? WHERE id=?',state,note.trim(),id);
    run('INSERT OR REPLACE INTO desk_ticket_notes VALUES(?,?,?,?,?)',id,incident.trim(),outcome,fix.trim(),followup);
    run('INSERT INTO desk_ticket_events(ticket,actor,at,body) VALUES(?,?,?,?)',id,actor,timestamp(),[state,assignee||'未分配',priority,outcome,note.trim()].filter(Boolean).join(' · '));
    if(body.groupUpdate?.trim()){
      const linked=all(`SELECT n.id FROM desk_ticket_notes n LEFT JOIN desk_tickets t ON t.id=n.id
        WHERE n.incident=? AND (?='admin' OR coalesce(t.assignee,'') IN ('',?))`,incident.trim(),actor,actor);
      for(const row of linked){
        run('INSERT INTO desk_ticket_events(ticket,actor,at,body) VALUES(?,?,?,?)',row.id,actor,timestamp(),'关联问题 '+incident+' · '+body.groupUpdate.trim());
      }
    }
    if(reply.trim()){
      run("INSERT INTO engagement_ticket_replies(ticket,owner,side,body,created) VALUES(?,?,'staff',?,?)",id,item.user_id,reply.trim(),timestamp());
      run('INSERT INTO reader_notices(owner,title,body,created) VALUES(?,?,?,?)',item.user_id,'反馈有新回复','请在「我的反馈」中查看处理进展。',timestamp());
    }
    audit('更新读者工单',id,[state,assignee||'未分配',priority,reply.trim()?'已回复读者':'内部处理'].join(' · '),actor);
    return {version:base+1};
  }
  function legacyTicket(id,body,actor){
    const {item}=ticket(id);
    return tx(()=>updateTicket(id,{...body,base:item.revision,priority:item.priority,assignee:item.assignee,reply:''},actor));
  }
  function recovery(id){
    const item=get('SELECT id,owner,local_key,title,version,deleted,created FROM cloud_drafts WHERE id=?',id);
    if(!item)fail('找不到这份云稿。',404);
    const counts=get(`SELECT json_array_length(d.snapshot,'$.chapters') chapters,json_array_length(coalesce(x.chapter_trash,'[]')) trash
      FROM cloud_drafts d LEFT JOIN cloud_draft_details x USING(owner,local_key) WHERE d.id=?`,id);
    const key=createHash('sha256').update(item.owner+'|'+item.local_key).digest('hex');
    const recent=all('SELECT at,code FROM draft_save_attempts WHERE user_id=? AND work_hash=? ORDER BY at DESC LIMIT 10',item.owner,key);
    return {item,counts,recent,history:all('SELECT chapter,title,version,saved FROM cloud_chapter_history WHERE owner=? AND work=? ORDER BY saved DESC,version DESC LIMIT 100',item.owner,item.local_key)};
  }
  function recover(id,body,actor){
    const {request,base,chapter,version,reason,ticket:ticketId}=body;
    if(!uuid(request) || !uuid(ticketId) || !text(reason,300))fail('请提供读者工单和恢复原因。');
    const {item}=recovery(id);
    const own=get('SELECT user_id,state FROM feedback WHERE id=?',ticketId);
    if(!own || own.user_id!==item.owner || own.state==='已处理')fail('需要此读者的有效工单。',403);
    const signature=createHash('sha256').update(JSON.stringify([actor,base,chapter,version,ticketId,reason])).digest('hex');
    const prev=get('SELECT * FROM desk_recoveries WHERE request=?',request);
    if(prev){
      if(prev.signature!==signature || prev.source!==id)fail('该操作编号已被使用。',409);
      return {copy:prev.copy};
    }
    if(item.version!==base)fail('云稿已更新，请重新检查。',409);
    const {book,chapterTrash,version:current}=drafts.load(item.owner,item.local_key);
    if(current!==base)fail('云稿已更新，请重新检查。',409);
    if(chapter!==null){
      if(!Number.isSafeInteger(version)||version<1)fail('历史版本无效。');
      const saved=drafts.history(item.owner,item.local_key,chapter,version).chapter;
      const live=book.chapters.find(c=>c.id===chapter);
      if(live)Object.assign(live,{title:saved.title,body:saved.body});
      else book.chapters.push({id:chapter,title:saved.title,body:saved.body});
    }
    book.id='wr-'+randomUUID();book.title=book.title.slice(0,504)+'（恢复副本）';book.edited=Date.now();
    drafts.save(item.owner,book.id,{base:0,book,deleted:false,chapterTrash:chapterTrash.filter(row=>row.item.id!==chapter)});
    run('INSERT INTO desk_recoveries VALUES(?,?,?,?,?)',request,item.owner,id,book.id,signature);
    audit('恢复云稿副本',id,'工单 '+ticketId+' · '+reason,actor);
    return {copy:book.id};
  }
  function health(){
    const resources=all('SELECT kind,count(*) count,sum(size) bytes FROM archive_resources GROUP BY kind ORDER BY kind');
    const draftsInfo=get('SELECT count(*) count,coalesce(sum(deleted),0) deleted,coalesce(sum(octet_length(snapshot)),0) bytes,coalesce(sum(length(epub)),0) cache FROM cloud_drafts');
    const archive=get('SELECT count(*) count,coalesce(sum(size),0) bytes FROM archive_blobs');
    const history=get('SELECT count(*) count,coalesce(sum(bytes),0) bytes FROM cloud_chapter_history');
    const orphan=get('SELECT count(*) count,coalesce(sum(b.size),0) bytes FROM archive_blobs b WHERE NOT EXISTS(SELECT 1 FROM archive_resources r WHERE r.digest=b.digest) AND NOT EXISTS(SELECT 1 FROM system_books s WHERE s.digest=b.digest)');
    const files=get(`SELECT count(*) count,coalesce(sum(r.size),0) bytes FROM archive_resources r WHERE kind='file' AND
      NOT EXISTS(SELECT 1 FROM social_messages m WHERE m.resource_id=r.id) AND NOT EXISTS(SELECT 1 FROM archive_share_reservations p WHERE p.resource_id=r.id AND p.expires>?)`,Date.now());
    const database=get('PRAGMA page_count').page_count*get('PRAGMA page_size').page_size;
    return {resources,drafts:draftsInfo,archive,history,orphan,files,database,...backups.health()};
  }
  function handle(method,path,body,actor){
    if(path==='/admin/desk/health'){
      if(method==='GET')return health();
      if(method!=='POST')fail('操作无效。');
      if(body?.action==='cleanup-preview')return housekeeping();
      if(body?.action==='cleanup'){
        if(!text(body.token,64) || !text(body.reason,300))fail('请先预演并填写清理原因。');
        return tx(()=>{
          const result=housekeeping(body.token);
          audit('清理临时存储','存储管理',body.reason+' · 释放归档 '+result.released+' 字节',actor);
          return result;
        });
      }
      return backups.start(body?.action,actor);
    }
    const route=path.match(/^\/admin\/desk\/(tickets|rights|distribute|recovery)\/([a-f0-9-]{36})$/);
    if(!route)fail('管理接口不存在。',404);
    const [,area,id]=route;
    if(method==='GET'){
      const handler={tickets:ticket,rights:key=>({...rights(key),cover:catalogCover(key)}),recovery,distribute:key=>delivery.testers(key,actor)}[area];
      if(handler)return handler(id);
    }
    if(method==='POST' && body && typeof body==='object'){
      const handler={tickets:updateTicket,rights:updateRights,recovery:recover,distribute:delivery.distribute}[area];
      if(handler)return tx(()=>handler(id,body,actor));
    }
    fail('操作无效。');
  }
  return {handle,backups,bumpOnReaderReply,legacyTicket,close(){delivery.close();backups.close();}};
}
