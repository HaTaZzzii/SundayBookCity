import {createHash} from 'node:crypto';

const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status});};
const validId=id=>typeof id==='string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
const now=()=>new Date().toISOString();
export function deliveryDesk({db,catalog,tx,audit}){
  db.exec(`CREATE TABLE IF NOT EXISTS desk_batch_queue(batch TEXT PRIMARY KEY REFERENCES desk_batches(id) ON DELETE CASCADE,
    status TEXT NOT NULL,version INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS desk_test_group(book TEXT NOT NULL REFERENCES system_books(id) ON DELETE CASCADE,
      actor TEXT NOT NULL,owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,PRIMARY KEY(book,actor,owner));
    CREATE TABLE IF NOT EXISTS desk_batch_targets(batch TEXT NOT NULL REFERENCES desk_batches(id) ON DELETE CASCADE,
    slot INTEGER NOT NULL,reader TEXT NOT NULL,owner TEXT REFERENCES users(id) ON DELETE SET NULL,state TEXT NOT NULL,detail TEXT NOT NULL,
    PRIMARY KEY(batch,slot));
    CREATE TRIGGER IF NOT EXISTS desk_forget_batch_reader BEFORE DELETE ON users BEGIN
      UPDATE desk_batch_targets SET reader='已注销账号',owner=NULL WHERE owner=OLD.id;
      UPDATE desk_grant_recipients SET owner='deleted-'||lower(hex(randomblob(16))) WHERE owner=OLD.id;
    END;
    CREATE INDEX IF NOT EXISTS desk_batch_pending ON desk_batch_targets(batch,state,slot);
  `);
  const one=(sql,...args)=>db.prepare(sql).get(...args);
  const rows=(sql,...args)=>db.prepare(sql).all(...args);
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  function conditions(book,owner){
    if(!owner || !one('SELECT 1 FROM users WHERE enabled=1 AND id=?',owner))return ['跳过','账号不存在或已停用'];
    if(!catalog.isAuthorized(book,owner))return ['跳过','账号不在授权范围或授权已到期'];
    const last=one('SELECT dismissed FROM catalog_pushes WHERE owner=? AND book_id=?',owner,book);
    if(last)return ['跳过',last.dismissed?'读者已移除':'此前已送达'];
    return ['待执行',''];
  }
  function result(id){
    const q=one('SELECT status,version FROM desk_batch_queue WHERE batch=?',id);
    const items=rows('SELECT reader,state,detail FROM desk_batch_targets WHERE batch=? ORDER BY slot',id);
    return {request:id,...q,items,pending:items.filter(t=>t.state==='待执行').length,sent:items.filter(t=>t.state==='已创建').length,
      skipped:items.filter(t=>t.state==='跳过').length,failed:items.filter(t=>t.state==='失败').length};
  }
  function summarize(id){
    const r=result(id);
    run('UPDATE desk_batches SET result=? WHERE id=?',JSON.stringify({status:r.status,pending:r.pending,sent:r.sent,skipped:r.skipped,failed:r.failed}),id);
    return r;
  }
  function testers(book,actor){
    return {items:rows('SELECT u.name FROM desk_test_group g JOIN users u ON u.id=g.owner WHERE g.book=? AND g.actor=? AND u.enabled=1 ORDER BY u.name',book,actor).map(row=>row.name)};
  }
  function distribute(book,body,actor){
    const {request,action}=body;
    if(action==='test-group'){
      if(!Array.isArray(body.recipients) || body.recipients.length>100 || body.recipients.some(x=>typeof x!=='string'||!x.trim()||x.length>80))fail('测试组最多 100 个账号。');
      const selected=new Set(body.recipients.map(name=>{
        const reader=one('SELECT id FROM users WHERE enabled=1 AND (name=? COLLATE NOCASE OR id=?)',name.trim(),name.trim());
        if(!reader)fail('测试账号不存在或已停用：'+name,404);
        return reader.id;
      }));
      run('DELETE FROM desk_test_group WHERE actor=? AND book=?',actor,book);
      for(const id of selected)run('INSERT INTO desk_test_group VALUES(?,?,?)',book,actor,id);
      audit('保存书目测试组',book,'账号数 '+selected.size,actor);
      return testers(book,actor);
    }
    if(!validId(request))fail('批次编号无效。');
    const prior=one('SELECT * FROM desk_batches WHERE id=?',request);
    if(prior && (prior.book!==book || prior.actor!==actor && actor!=='admin'))fail('无权管理该批次。',403);
    if(action==='preview'){
      const {reason,recipients}=body;
      if(!Array.isArray(recipients)||!recipients.length||recipients.length>100||recipients.some(x=>typeof x!=='string'||!x.trim()||x.length>80)||
        typeof reason!=='string'||!reason.trim()||reason.length>300)fail('每批可选 1 至 100 个账号，请填写分发原因。');
      const targets=[...new Set(recipients.map(x=>x.trim().toLowerCase()))].sort();
      const signature=createHash('sha256').update(JSON.stringify([book,actor,targets,reason])).digest('hex');
      if(prior){
        if(prior.signature!==signature)fail('批次内容已改变，请重新预览。',409);
        return result(request);
      }
      if(!catalog.isAuthorized(book))fail('此书尚未授权分发。',403);
      const version=one('SELECT max(version) version FROM desk_rights WHERE book=?',book).version||0;
      run('INSERT INTO desk_batches VALUES(?,?,?,?,?,?,?)',request,book,signature,actor,reason,now(),'{}');
      run("INSERT INTO desk_batch_queue VALUES(?,'预览',?)",request,version);
      const seen=new Set();
      targets.forEach((target,i)=>{
        const reader=one('SELECT id,name FROM users WHERE name=? COLLATE NOCASE OR id=?',target,target);
        const check=reader && seen.has(reader.id)?['跳过','名单中的重复账号']:conditions(book,reader?.id);
        if(reader)seen.add(reader.id);
        run('INSERT INTO desk_batch_targets VALUES(?,?,?,?,?,?)',request,i,reader?.name||target,reader?.id||null,...check);
      });
      audit('预览推送批次',request,reason,actor);
      return summarize(request);
    }
    if(!prior)fail('找不到该批次。',404);
    const q=one('SELECT * FROM desk_batch_queue WHERE batch=?',request);
    if(!q)fail('该批次已归档。',409);
    if(action==='detail')return result(request);
    const transitions={
      start:{from:['预览','执行中','完成'],to:'执行中'},pause:{from:['执行中','暂停'],to:'暂停'},
      resume:{from:['暂停','执行中'],to:'执行中'},cancel:{from:['预览','执行中','暂停','已取消'],to:'已取消'},
      retry:{from:['完成','暂停'],to:'执行中'}
    };
    const next=Object.hasOwn(transitions,action)?transitions[action]:null;
    if(!next?.from.includes(q.status))fail('当前批次状态不支持这项操作。',409);
    if(next.to===q.status || action==='start' && q.status==='完成')return result(request);
    if(next.to==='执行中' && !catalog.isAuthorized(book))fail('该书当前不可分发。',403);
    if(action==='retry'){
      const changed=run("UPDATE desk_batch_targets SET state='待执行',detail='' WHERE batch=? AND state='失败'",request).changes;
      if(!changed)fail('没有需要重试的失败项。',409);
    }
    if(action==='cancel')run("UPDATE desk_batch_targets SET state='取消',detail='运营取消剩余投递' WHERE batch=? AND state='待执行'",request);
    run('UPDATE desk_batch_queue SET status=? WHERE batch=?',next.to,request);
    audit('推送批次'+next.to,request,'书目 '+book,actor);
    return summarize(request);
  }
  function advance(){
    tx(()=>{
      const batch=one(`SELECT b.id,b.book,b.actor,q.version FROM desk_batches b JOIN desk_batch_queue q ON b.id=q.batch
        WHERE q.status='执行中' ORDER BY b.at LIMIT 1`);
      if(!batch)return;
      const id=batch.id;
      if(batch.actor!=='admin' && !one("SELECT 1 FROM operators WHERE name=? AND role='content'",batch.actor)){
        run("UPDATE desk_batch_queue SET status='暂停' WHERE batch=?",id);summarize(id);return;
      }
      const version=one('SELECT max(version) version FROM desk_rights WHERE book=?',batch.book).version||0;
      const targets=rows("SELECT slot,owner FROM desk_batch_targets WHERE batch=? AND state='待执行' ORDER BY slot LIMIT 5",id);
      for(const t of targets){
        let [state,detail]=conditions(batch.book,t.owner);
        if(version!==batch.version){state='跳过';detail='授权版本已变更，请创建新批次';}
        if(state==='待执行'){
          try{
            const pushed=catalog.push(batch.book,t.owner);
            state=pushed.duplicate?'跳过':'已创建';detail=pushed.duplicate?'此前已送达':'服务端推送记录已创建';
          }catch(error){state='失败';detail=error.status?error.message:'推送写入失败';}
        }
        run('UPDATE desk_batch_targets SET state=?,detail=? WHERE batch=? AND slot=?',state,detail,id,t.slot);
      }
      if(!one("SELECT 1 FROM desk_batch_targets WHERE batch=? AND state='待执行'",id)){
        run("UPDATE desk_batch_queue SET status='完成' WHERE batch=?",id);audit('推送批次完成',id,'书目 '+batch.book,'system');
      }
      summarize(id);
    });
  }
  // Read without a write transaction while idle. An active batch is committed in small chunks.
  const timer=setInterval(()=>{
    try{if(one("SELECT 1 FROM desk_batch_queue WHERE status='执行中' LIMIT 1"))advance();}
    catch(err){console.error('推送批次执行中断',err.message);}
  },1000).unref();
  return {distribute,testers,close(){clearInterval(timer);}};
}
