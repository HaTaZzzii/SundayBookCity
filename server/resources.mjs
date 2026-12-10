import { createHash, randomUUID } from 'node:crypto';
import { readSync } from 'node:fs';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { createCatalog, epubCover } from './catalog.mjs';

const MiB = 1024 * 1024;
const chunkSize = 256 * 1024;
const reservationMs = 24 * 60 * 60 * 1000;
const limits = {import:48 * MiB, work:32 * MiB, file:32 * MiB};
const columns = 'r.id,r.kind,r.title,r.author,r.filename,r.format,r.size,r.revision,r.original,r.preview,r.created';
const idPattern = /^[a-f0-9-]{36}$/;
function check(ok, status, message) { if (!ok) throw Object.assign(new Error(message),{status}); }
function metadata(params) {
  function value(key, max, optional=false) {
    const s = (params.get(key) || '').trim();
    check((optional || s.length > 0) && Array.from(s).length <= max && !/[\u0000-\u001f\u007f]/.test(s),400,'资源信息无效：'+key);
    return s;
  }
  const kind=value('kind',6), key=value('key',128), format=value('format',12);
  const title=value('title',180), author=value('author',180,true), filename=value('filename',180);
  const revision=Number(value('revision',16)), original=params.get('original') ?? '1';
  const encoding=params.get('encoding')||'';
  check(!encoding || (kind==='import' && format==='txt' && ['UTF-8','UTF-16LE','UTF-16BE','GB18030'].includes(encoding)),400,'文字编码无效。');
  const pin=params.get('pin') ?? '0';
  check(pin==='0' || pin==='1',400,'附件保留参数无效。');
  const preview=Array.from((params.get('preview')||'').replace(/\r\n?/g,'\n')).slice(0,240).join('');
  check(Object.hasOwn(limits,kind) && /^[a-zA-Z0-9_-]+$/.test(key) && !/[/\\]/.test(filename) && filename!=='.' && filename!=='..',400,'资源标识或文件名无效。');
  check((kind==='file' ? ['file','txt','epub'] : ['txt','epub']).includes(format),400,'资源格式无效。');
  check(kind==='file' || filename.toLowerCase().endsWith('.'+format),400,'书籍扩展名与格式不符。');
  check(Number.isSafeInteger(revision) && revision>=0 && (original==='0'||original==='1'),400,'资源版本无效。');
  return {kind,key,format,title,author,filename,revision,original:Number(original),preview,encoding,pin:pin==='1'};
}
export function createResources(db, isShared) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS archive_blobs(digest TEXT PRIMARY KEY, size INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS archive_chunks(digest TEXT NOT NULL REFERENCES archive_blobs ON DELETE CASCADE,
       seq INTEGER NOT NULL, bytes BLOB NOT NULL, PRIMARY KEY(digest,seq)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS archive_resources(id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id),
       kind TEXT NOT NULL, local_key TEXT NOT NULL, title TEXT NOT NULL, author TEXT NOT NULL,
       filename TEXT NOT NULL, format TEXT NOT NULL, size INTEGER NOT NULL, digest TEXT NOT NULL REFERENCES archive_blobs,
       revision INTEGER NOT NULL, original INTEGER NOT NULL, preview TEXT NOT NULL, created TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS archive_owner ON archive_resources(owner,kind,local_key);
    CREATE INDEX IF NOT EXISTS archive_digest ON archive_resources(digest);
    CREATE TABLE IF NOT EXISTS archive_heads(owner TEXT NOT NULL, kind TEXT NOT NULL, local_key TEXT NOT NULL,
       id TEXT UNIQUE NOT NULL REFERENCES archive_resources(id) ON DELETE CASCADE, PRIMARY KEY(owner,kind,local_key));
    CREATE TABLE IF NOT EXISTS archive_encodings(
       resource_id TEXT PRIMARY KEY REFERENCES archive_resources(id) ON DELETE CASCADE, encoding TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS archive_share_reservations(
       resource_id TEXT PRIMARY KEY REFERENCES archive_resources(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
  `);
  const catalog=createCatalog(db);
  db.exec(`DELETE FROM archive_blobs WHERE NOT EXISTS
    (SELECT 1 FROM archive_resources r WHERE r.digest=archive_blobs.digest) AND NOT EXISTS
    (SELECT 1 FROM system_books b WHERE b.digest=archive_blobs.digest)`);
  const get=(sql,...args)=>db.prepare(sql).get(...args);
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  const active = new Map(), reading = new Map();
  let receiving = 0;
  function shareableResource(userId,id) {
    return get('SELECT '+columns+' FROM archive_resources r WHERE r.owner=? AND r.id=?',userId,id) || null;
  }
  function commitResource(owner,id,pin) {
    const resource=shareableResource(owner,id);
    check(resource,404,'文件不存在或无法分享。');
    if (pin) run(`INSERT INTO archive_share_reservations(resource_id,expires) VALUES(?,?)
      ON CONFLICT(resource_id) DO UPDATE SET expires=max(expires,excluded.expires)`,id,Date.now()+reservationMs);
    db.exec('COMMIT');
    return resource;
  }
  function prepareShare(owner,id) {
    db.exec('BEGIN IMMEDIATE');
    try { return commitResource(owner,id,true); }
    catch(error) { db.exec('ROLLBACK'); throw error; }
  }
  function retained(id) {
    return isShared(id) || !!get('SELECT 1 FROM archive_share_reservations WHERE resource_id=? AND expires>?',id,Date.now());
  }
  function pruneBlob(digest) {
    if (!reading.has(digest)) run('DELETE FROM archive_blobs WHERE digest=? AND NOT EXISTS (SELECT 1 FROM archive_resources WHERE digest=?)',digest,digest);
  }
  function drop(id,digest) {
    run('DELETE FROM archive_resources WHERE id=?',id);
    pruneBlob(digest);
  }
  function eraseOwner(owner) {
    const blobs=db.prepare('SELECT DISTINCT digest FROM archive_resources WHERE owner=?').all(owner);
    run('DELETE FROM archive_resources WHERE owner=?',owner);
    for (const {digest} of blobs) pruneBlob(digest);
  }
  function sweep() {
    run('DELETE FROM archive_share_reservations WHERE expires<=?',Date.now());
    const old = new Date(Date.now()-86400000).toISOString();
    const rows = db.prepare(`SELECT r.id,r.digest FROM archive_resources r LEFT JOIN archive_heads h ON h.id=r.id
      WHERE h.id IS NULL OR (r.kind='file' AND r.created < ?)`).all(old);
    for (const r of rows) if (!retained(r.id)) drop(r.id,r.digest);
  }
  function housekeeping(applyToken=null){
    const cutoff=new Date(Date.now()-86400000).toISOString();
    const unused=db.prepare(`SELECT id,digest,size FROM archive_resources r WHERE r.kind='file' AND r.created<?
      AND NOT EXISTS(SELECT 1 FROM social_messages m WHERE m.resource_id=r.id)
      AND NOT EXISTS(SELECT 1 FROM archive_share_reservations s WHERE s.resource_id=r.id AND s.expires>?)
      ORDER BY r.id LIMIT 100`).all(cutoff,Date.now()).filter(r=>!reading.has(r.digest) && !retained(r.id));
    const orphans=db.prepare(`SELECT digest,size FROM archive_blobs b WHERE NOT EXISTS(SELECT 1 FROM archive_resources r WHERE r.digest=b.digest)
      AND NOT EXISTS(SELECT 1 FROM system_books s WHERE s.digest=b.digest) ORDER BY digest LIMIT 100`).all().filter(b=>!reading.has(b.digest));
    const token=createHash('sha256').update(JSON.stringify([unused.map(r=>r.id),orphans.map(r=>r.digest)])).digest('hex');
    const result={files:unused.length,logicalBytes:unused.reduce((sum,r)=>sum+r.size,0),orphanCount:orphans.length,token};
    if(applyToken===null)return result;
    check(token===applyToken,409,'候选对象已变化，请重新预演。');
    const before=get('SELECT coalesce(sum(size),0) bytes FROM archive_blobs').bytes;
    for(const r of unused)drop(r.id,r.digest);
    for(const b of orphans)pruneBlob(b.digest);
    return {...result,released:before-get('SELECT coalesce(sum(size),0) bytes FROM archive_blobs').bytes};
  }
  async function upload(req, userId, params, recheck) {
    const admin=userId===null;
    if(admin) {
      const filename=params.get('filename') || '', ext=/\.(epub|txt)$/i.exec(filename);
      check(ext,400,'请选择 EPUB 或 TXT 书籍。');
      params=new URLSearchParams({filename,format:ext[1].toLowerCase(),title:params.get('title')||filename.slice(0,-ext[0].length),
        author:params.get('author')||'',kind:'import',key:'catalog',revision:'1',original:'1'});
    }
    const m=metadata(params), limit=admin && m.format==='txt' ? 16*MiB : limits[m.kind];
    check(req.headers['content-type']?.split(';')[0]==='application/octet-stream',415,'请上传原始文件。');
    if (req.headers['content-length']) check(Number(req.headers['content-length']) <= limit,413,'文件超过大小上限。');
    check(receiving<10 && (active.get(userId)||0)<3,429,'同时上传的文件过多，请稍后重试。');
    receiving++; active.set(userId,(active.get(userId)||0)+1);
    let dir, file, size=0;
    try {
      dir=await mkdtemp(join(tmpdir(),'weekend-upload-'));
      file=await open(join(dir,'body'),'wx+',0o600);
      const hash=createHash('sha256');
      for await (const piece of req) {
        size+=piece.length; check(size<=limit,413,'文件超过大小上限。');
        hash.update(piece);
        await file.writeFile(piece);
      }
      check(size>0,400,'文件为空。');
      const digest=hash.digest('hex');
      // Re-read our bounded staging file in chunks. The SQLite transaction below is synchronous,
      // so another request cannot observe a partial publication or change the active account mid-commit.
      if(admin) Object.assign(m,catalog.inspect(file.fd,size,m.format));
      recheck();
      if(admin) {
        db.exec('BEGIN IMMEDIATE');
        try {
          storeBlob(file.fd,digest,size);
          const result=catalog.record(m,digest,size,'admin');
          db.exec('COMMIT');
          return result;
        } catch(error) {db.exec('ROLLBACK');throw error;}
      }
      return publish(file.fd,m,userId,digest,size);
    } finally {
      receiving--; const n=active.get(userId)-1; if(n) active.set(userId,n); else active.delete(userId);
      try { if(file) await file.close(); } finally { if(dir) await rm(dir,{recursive:true,force:true}); }
    }
  }
  function storeBlob(fd,digest,size) {
    if(!get('SELECT size FROM archive_blobs WHERE digest=?',digest)) {
      run('INSERT INTO archive_blobs VALUES(?,?)',digest,size);
      const buffer=Buffer.allocUnsafe(Math.min(chunkSize,size)), insert=db.prepare('INSERT INTO archive_chunks VALUES(?,?,?)');
      for(let offset=0,seq=0;offset<size;seq++) {
        const count=readSync(fd,buffer,0,Math.min(buffer.length,size-offset),offset);
        check(count>0,500,'暂存文件读取失败。');
        insert.run(digest,seq,buffer.subarray(0,count)); offset+=count;
      }
    }
  }
  function publish(fd,m,owner,digest,size) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const head=get('SELECT r.* FROM archive_heads h JOIN archive_resources r ON h.id=r.id WHERE h.owner=? AND h.kind=? AND h.local_key=?',owner,m.kind,m.key);
      const oldOriginal=head && m.kind==='import' && head.original>m.original;
      if (head && ((!m.pin && oldOriginal) || (head.digest===digest && head.title===m.title && head.author===m.author && head.original===m.original && head.filename===m.filename && head.format===m.format))) {
        if (!oldOriginal && m.revision>head.revision) run('UPDATE archive_resources SET revision=? WHERE id=?',m.revision,head.id);
        if (m.encoding && !oldOriginal && m.revision>=head.revision) {
          run('INSERT OR REPLACE INTO archive_encodings VALUES(?,?)',head.id,m.encoding);
          run('UPDATE system_books SET encoding=coalesce(encoding,?) WHERE digest=?',m.encoding,head.digest);
        }
        return commitResource(owner,head.id,m.pin);
      }
      // A selected book may finish uploading after autosync advanced the library.
      // Retain its exact bytes for the conversation without rolling back the current book.
      const newOriginal=head && m.kind==='import' && m.original>head.original;
      const historical=head && (oldOriginal || (!newOriginal && m.revision<=head.revision));
      if(historical) {
        check(m.pin,409,'服务器已有不同的较新版本，请保留本机副本。');
        const saved=get(`SELECT id FROM archive_resources WHERE owner=? AND kind=? AND local_key=? AND digest=?
          AND revision=? AND original=? AND filename=? AND format=? AND title=? AND author=? LIMIT 1`,
          owner,m.kind,m.key,digest,m.revision,m.original,m.filename,m.format,m.title,m.author);
        if(saved) return commitResource(owner,saved.id,true);
      }
      if(head && !historical) run('DELETE FROM archive_heads WHERE id=?',head.id);
      const dropOld=head && !historical && !retained(head.id);
      if(dropOld) run('DELETE FROM archive_resources WHERE id=?',head.id);
      const usage=get('SELECT coalesce(sum(size),0) bytes,count(*) n FROM archive_resources WHERE owner=?',owner);
      check(usage.bytes+size<=1024*MiB && usage.n<12000,413,'此账号的书库与附件存储已满。');
      storeBlob(fd,digest,size);
      if(m.kind==='import' || m.kind==='work')catalog.record(m,digest,size,'user');
      const id=randomUUID(), created=new Date().toISOString();
      run('INSERT INTO archive_resources VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',id,owner,m.kind,m.key,m.title,m.author,m.filename,m.format,size,digest,m.revision,m.original,m.preview,created);
      if(m.encoding) run('INSERT INTO archive_encodings VALUES(?,?)',id,m.encoding);
      if(!historical) run('INSERT INTO archive_heads VALUES(?,?,?,?)',owner,m.kind,m.key,id);
      if(dropOld) pruneBlob(head.digest);
      return commitResource(owner,id,m.pin);
    } catch(error) { db.exec('ROLLBACK'); throw error; }
  }
  function list(params, includeDrafts=false) {
    const kind=params.get('kind')||'', q=(params.get('q')||'').trim(), user=params.get('user')||'';
    const page=Number(params.get('page')||1);
    check(['','import','work'].includes(kind) && q.length<=180 && (!user||idPattern.test(user)) && Number.isSafeInteger(page)&&page>0&&page<=1000000,400,'筛选条件无效。');
    const where=["r.kind IN ('import','work')"], args=[];
    if(kind) {where.push('r.kind=?');args.push(kind);}
    if(user) {where.push('r.owner=?');args.push(user);}
    if(q) {where.push('(instr(lower(r.title),lower(?))>0 OR instr(lower(r.author),lower(?))>0 OR instr(lower(u.name),lower(?))>0)');args.push(q,q,q);}
    const stored='SELECT '+columns+',r.owner FROM archive_heads h JOIN archive_resources r ON r.id=h.id';
    const source=includeDrafts ? stored+` WHERE h.kind!='work' OR NOT EXISTS
      (SELECT 1 FROM cloud_drafts d WHERE d.local_key=h.local_key AND d.owner=h.owner AND (d.legacy=0 OR d.revision>=r.revision))
      UNION ALL SELECT id,'work' AS kind,title,author,title||'.epub' AS filename,'epub' AS format,
      coalesce(nullif(length(epub),0),(SELECT x.epub_size FROM cloud_draft_details x WHERE x.owner=d.owner AND x.local_key=d.local_key)) AS size,
      revision,1 AS original,preview,created,owner FROM cloud_drafts d WHERE deleted=0 AND (legacy=0 OR NOT EXISTS
      (SELECT 1 FROM archive_heads h JOIN archive_resources ar ON ar.id=h.id WHERE h.kind='work' AND h.owner=d.owner
       AND h.local_key=d.local_key AND ar.revision>d.revision))` : stored;
    const from=' FROM ('+source+') r JOIN users u ON u.id=r.owner WHERE '+where.join(' AND ');
    const total=get('SELECT count(*) n'+from,...args).n;
    const pageSize=25, actual=Math.min(page,Math.max(1,Math.ceil(total/pageSize)));
    const items=db.prepare('SELECT '+columns.replace(',r.preview','')+',u.name account,r.owner AS userId'+from+' ORDER BY r.created DESC,r.id DESC LIMIT ? OFFSET ?').all(...args,pageSize,(actual-1)*pageSize);
    return {items,total,page:actual,pageSize};
  }
  function personalShelf(owner,params,pushesOnly=false) {
    const page=Number(params.get('page')||1), pageSize=40;
    check(Number.isSafeInteger(page) && page>=1 && page<=1000000,400,'书架页码无效。');
    let source=catalog.deliverySelect, args=[owner];
    if(!pushesOnly) {
      source=`SELECT r.id,r.local_key AS cloudKey,r.digest,r.title,r.author,r.filename,r.format,r.size,r.original,
        r.revision,e.encoding,'import' AS source,CAST(unixepoch(r.created,'subsec')*1000 AS INTEGER) AS pushedAt
        FROM archive_heads h JOIN archive_resources r ON r.id=h.id
        LEFT JOIN archive_encodings e ON e.resource_id=r.id WHERE h.owner=? AND h.kind='import'
        UNION ALL `+source+` AND NOT EXISTS (SELECT 1 FROM archive_heads h JOIN archive_resources r ON r.id=h.id
          WHERE h.owner=p.owner AND h.kind='import' AND r.digest=b.digest)`;
      args=[owner,owner];
    }
    const total=get('SELECT count(*) n FROM ('+source+')',...args).n;
    const actual=Math.min(page,Math.max(1,Math.ceil(total/pageSize)));
    const items=db.prepare('SELECT * FROM ('+source+') ORDER BY pushedAt DESC,id DESC LIMIT ? OFFSET ?').all(...args,pageSize,(actual-1)*pageSize);
    return {items,total,page:actual,pageSize};
  }
  const covers=new Map();
  function cover(id,userId,canDownload) {
    const row=get("SELECT owner,digest,size FROM archive_resources WHERE id=? AND format='epub'",id);
    check(row && (row.owner===userId || canDownload(userId,id)),404,'文件不存在或无权访问。');
    return cachedCover(row);
  }
  function catalogCover(id){
    const row=get("SELECT digest,size FROM system_books WHERE id=? AND format='epub' AND (source='admin' OR EXISTS(SELECT 1 FROM desk_catalog_origins o WHERE o.book=system_books.id AND origin='后台导入'))",id)
      || (catalog.isAuthorized(id) && get("SELECT digest,size FROM system_books WHERE id=? AND format='epub'",id));
    return row?cachedCover(row):{};
  }
  function cachedCover(row){
    if(covers.has(row.digest))return covers.get(row.digest);
    const bytes=Buffer.alloc(row.size);
    let offset=0;
    for(const part of db.prepare('SELECT bytes FROM archive_chunks WHERE digest=? ORDER BY seq').iterate(row.digest)){
      bytes.set(part.bytes,offset);offset+=part.bytes.length;
    }
    let result={};
    try{result=epubCover(bytes);}catch{/* A missing or corrupt jacket should not prevent sharing. */}
    if(covers.size>=12)covers.delete(covers.keys().next().value);
    covers.set(row.digest,result);
    return result;
  }
  async function download(res,id,userId,canDownload,admin=false,systemBook=false) {
    let row;
    if(systemBook) row=catalog.download(null,id);
    else {
      row=get('SELECT * FROM archive_resources WHERE id=?',id);
      if(row)check(admin ? row.kind!=='file' : row.owner===userId || canDownload(userId,id),404,'文件不存在或无权访问。');
      else if(!admin)row=catalog.download(userId,id);
    }
    check(row,404,'文件不存在或无权访问。');
    const {digest}=row;
    reading.set(digest,(reading.get(digest)||0)+1);
    try {
      const escaped=encodeURIComponent(row.filename).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16));
      res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':String(row.size),
        'Content-Disposition':"attachment; filename=\"book-download\"; filename*=UTF-8''"+escaped,
        'X-Content-Type-Options':'nosniff','Cache-Control':'private, no-store','Content-Security-Policy':"default-src 'none'","Referrer-Policy":"no-referrer"});
      const query=db.prepare('SELECT bytes FROM archive_chunks WHERE digest=? AND seq=?');
      for(let offset=0,seq=0;offset<row.size;seq++) {
        const part=query.get(digest,seq);
        if(!part?.bytes.length) throw new Error('Incomplete stored resource');
        if(res.destroyed) break;
        if(!res.write(part.bytes)) {
          const abort=new AbortController(), closed=()=>abort.abort();
          res.once('close',closed);
          try { await once(res,'drain',{signal:abort.signal}); } finally {res.off('close',closed);}
        }
        offset+=part.bytes.length;
      }
      res.end();
    } catch(e) { if(!res.destroyed) res.destroy(e); }
    finally {
      const n=reading.get(digest)-1;
      if(n) reading.set(digest,n);
      else { reading.delete(digest); pruneBlob(digest); }
    }
  }
  return {catalog,catalogCover,housekeeping,upload,shareableResource,prepareShare,list,personalShelf,cover,download,sweep,eraseOwner};
}
