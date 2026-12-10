export function privateAccess(db,audit){
  db.exec(`CREATE TABLE IF NOT EXISTS private_book_access(
    actor TEXT NOT NULL,book TEXT NOT NULL,ticket TEXT NOT NULL REFERENCES feedback(id) ON DELETE CASCADE,
    reason TEXT NOT NULL,expires INTEGER NOT NULL,PRIMARY KEY(actor,book))`);
  const get=(sql,...params)=>db.prepare(sql).get(...params);
  const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
  function book(id){
    const row=get(`SELECT owner,preview FROM cloud_drafts WHERE id=? AND deleted=0
      UNION ALL SELECT owner,preview FROM archive_resources WHERE id=? AND kind IN ('import','work') LIMIT 1`,id,id);
    if(!row)fail(404,'书目不存在。');
    return row;
  }
  function access(actor,id){
    const row=book(id);
    const grant=get(`SELECT a.reason,a.ticket FROM private_book_access a JOIN feedback f ON f.id=a.ticket
      WHERE a.actor=? AND a.book=? AND a.expires>? AND f.user_id=? AND f.state!='已处理'`,actor,id,Date.now(),row.owner);
    if(!grant)fail(403,'请先按该读者的处理中工单申请临时访问。');
    return {...grant,preview:row.preview};
  }
  return {
    authorize(actor,id,ticket,reason){
      const row=book(id);
      if(typeof ticket!=='string'||typeof reason!=='string'||!reason.trim()||reason.length>300)fail(400,'请选择工单并填写查阅原因。');
      if(!get("SELECT 1 FROM feedback WHERE id=? AND user_id=? AND state!='已处理'",ticket,row.owner))fail(403,'需要该读者的有效工单。');
      const expires=Date.now()+15*60000;
      db.prepare('INSERT OR REPLACE INTO private_book_access VALUES(?,?,?,?,?)').run(actor,id,ticket,reason.trim(),expires);
      audit('授权查阅私稿',id,ticket+' · '+reason,actor);
      return {expires};
    },
    read(actor,id,action){
      const value=access(actor,id);
      audit(action,id,value.ticket+' · '+value.reason,actor);
      return {preview:value.preview};
    }
  };
}
