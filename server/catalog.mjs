import {createHash,randomUUID} from 'node:crypto';
import {readSync} from 'node:fs';
import {posix} from 'node:path';
import {epubFiles} from './legacy-manuscript.mjs';

const MiB=1024*1024;
function check(ok,status,message) {
  if(!ok)throw Object.assign(new Error(message),{status});
}
function utf16Encoding(bytes) {
  if(bytes[0]===0xff && bytes[1]===0xfe)return 'UTF-16LE';
  if(bytes[0]===0xfe && bytes[1]===0xff)return 'UTF-16BE';
  // Match the Android importer for BOM-less, NUL-padded ASCII in UTF-16.
  const pairs=Math.floor(Math.min(bytes.length,4096)/2);
  let little=0,big=0;
  const printable=b=>(b>=32 && b<=126) || [9,10,12,13].includes(b);
  for(let i=0;i<pairs*2;i+=2) {
    const a=bytes[i],b=bytes[i+1];
    if(!a && !b)return '';
    if(!a && printable(b))big++;
    if(!b && printable(a))little++;
  }
  if(little && !big && little*3>=pairs*2)return 'UTF-16LE';
  if(big && !little && big*3>=pairs*2)return 'UTF-16BE';
  return '';
}
function xmlText(bytes) {
  const declared=/<\?xml[^?]{0,200}encoding\s*=\s*['"]([^'"]+)['"]/i.exec(bytes.subarray(0,256).toString('latin1'));
  const encoding=utf16Encoding(bytes) || declared?.[1] || 'UTF-8';
  return new TextDecoder(encoding,{fatal:true}).decode(bytes).replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>/g,'');
}
function attribute(tag,name) {
  const match=new RegExp('\\s'+name+'\\s*=\\s*(["\'])(.*?)\\1','is').exec(tag);
  return match?.[2].replace(/&(?:amp|quot|apos|lt|gt|#[0-9]+|#x[0-9a-fA-F]+);/g,s=>{
    if(s.startsWith('&#'))return String.fromCodePoint(s[2]==='x'?parseInt(s.slice(3,-1),16):Number(s.slice(2,-1)));
    return {'&amp;':'&','&quot;':'"','&apos;':"'",'&lt;':'<','&gt;':'>'}[s];
  });
}
// Use only entries inside the EPUB. Never serve arbitrary SVG, markup or external links.
export function epubCover(bytes) {
  const files=epubFiles(bytes,{maxBytes:48*MiB,maxExpanded:128*MiB,allowComment:true});
  const xml=xmlText(files.read('META-INF/container.xml',MiB));
  const root=xml.match(/<(?:[\w.-]+:)?rootfile\s[^>]*>/i);
  const path=attribute(root?.[0]||'','full-path');
  if(!path)return {};
  const opf=xmlText(files.read(path,MiB));
  let coverId;
  for(const [tag] of opf.matchAll(/<(?:[\w.-]+:)?meta\s[^>]*>/gi)) {
    if(attribute(tag,'name')?.toLowerCase()==='cover')coverId=attribute(tag,'content');
  }
  let best=0,entry='';
  for(const [tag] of opf.matchAll(/<(?:[\w.-]+:)?item\s[^>]*>/gi)) {
    const id=attribute(tag,'id'),href=attribute(tag,'href')?.split('#')[0];
    if(!href || !id || !attribute(tag,'media-type')?.startsWith('image/'))continue;
    const priority=attribute(tag,'properties')?.split(/\s+/).includes('cover-image')?3:
      id===coverId?2:/^cover(?:-?image)?$/i.test(id) || /(?:^|\/)cover\.[^/]+$/i.test(href)?1:0;
    if(priority<=best)continue;
    let decoded=href;
    try{decoded=decodeURIComponent(href);}catch{}
    const name=[decoded,href].map(value=>posix.join(posix.dirname(path),value)).find(files.has);
    if(name){entry=name;best=priority;}
  }
  if(!entry)return {};
  const image=files.read(entry,2*MiB);
  const type=image.subarray(0,3).toString('hex')==='ffd8ff'?'jpeg':
    image.subarray(0,8).toString('hex')==='89504e470d0a1a0a'?'png':
    image.toString('latin1',0,4)==='RIFF' && image.toString('latin1',8,12)==='WEBP'?'webp':'';
  if(type)return {image:'data:image/'+type+';base64,'+image.toString('base64')};
  // Recreate the app's built-in vector jacket with its original paper color.
  const color=/<rect width="360" height="510" fill="(#[a-f0-9]{6})"/i.exec(image.toString('utf8',0,1024))?.[1];
  return color?{color}:{};
}

function inspect(fd,size,format) {
  const bytes=Buffer.allocUnsafe(size);
  for(let off=0;off<size;) {
    const n=readSync(fd,bytes,off,size-off,off);
    check(n>0,500,'暂存文件未能读取。');
    off+=n;
  }
  return inspectBytes(bytes,format);
}
function inspectBytes(bytes,format) {
  if(format==='txt') {
    const wide=utf16Encoding(bytes);
    const encodings=wide?[wide]:['UTF-8','GB18030'];
    for(const encoding of encodings) {
      let plain;
      try { plain=new TextDecoder(encoding,{fatal:true}).decode(bytes); } catch {continue;}
      if(plain.trim() && !/[\x00-\x07\x0e-\x1a\x1c-\x1f]/.test(plain))return {encoding};
    }
    check(false,400,'TXT 文件没有可读取的文字，或编码不受支持。');
  }
  try {
    const files=epubFiles(bytes,{maxBytes:48*MiB,maxExpanded:128*MiB,maxEntries:4096,allowComment:true});
    if(files.has('META-INF/encryption.xml')) {
      const rights=xmlText(files.read('META-INF/encryption.xml',MiB));
      for(const [tag] of rights.matchAll(/<(?:[\w.-]+:)?EncryptionMethod\b[^>]*>/gi)) {
        const algorithm=attribute(tag,'Algorithm');
        check(['http://www.idpf.org/2008/embedding','http://ns.adobe.com/pdf/enc#RC'].includes(algorithm),
          400,'这本 EPUB 受 DRM 保护，无法导入。');
      }
    }
    const xml=xmlText(files.read('META-INF/container.xml',MiB));
    const root=/<(?:[\w.-]+:)?rootfile\s[^>]*>/i.exec(xml);
    const path=attribute(root?.[0]||'','full-path');
    if(!path)throw Error();
    const opf=xmlText(files.read(path,MiB));
    const manifest=new Map(), ids=new Set();
    for(const [tag] of opf.matchAll(/<(?:[\w.-]+:)?item\s[^>]*>/gi)) {
      const id=attribute(tag,'id'), href=attribute(tag,'href');
      if(!id || ids.has(id))throw Error();
      ids.add(id);
      const type=attribute(tag,'media-type')||'';
      if(id && href && ['application/xhtml+xml','text/html','application/xml'].includes(type.toLowerCase())) {
        const raw=href.split('#')[0];
        let decoded=raw;
        try {decoded=decodeURIComponent(raw);} catch {}
        manifest.set(id,files.has(posix.join(posix.dirname(path),decoded)) || files.has(posix.join(posix.dirname(path),raw)));
      }
    }
    let readable=false;
    for(const [tag] of opf.matchAll(/<(?:[\w.-]+:)?itemref\s[^>]*>/gi)) {
      const ref=attribute(tag,'idref');
      if(!ids.has(ref))throw Error();
      if(manifest.get(ref))readable=true;
    }
    if(!readable)throw Error();
    return {};
  } catch(error) {
    if(error.status===400)throw error;
    check(false,400,'EPUB 缺少可读取的章节目录，或文件已损坏。');
  }
}

const fields='id,title,author,filename,format,size,created,source';
const activeRights=book=>`coalesce((SELECT status='已授权' AND (expiry IS NULL OR expiry>unixepoch('subsec')*1000)
  FROM desk_rights WHERE book=${book} ORDER BY version DESC LIMIT 1),1)`;
const inScope=(book,owner)=>`(NOT EXISTS(SELECT 1 FROM desk_grant_recipients s WHERE s.book=${book}
  AND s.version=(SELECT MAX(version) FROM desk_rights WHERE book=${book})) OR EXISTS(
  SELECT 1 FROM desk_grant_recipients s WHERE s.book=${book} AND s.owner=${owner}
  AND s.version=(SELECT MAX(version) FROM desk_rights WHERE book=${book})))`;
const deliverySelect=`SELECT p.id,b.digest AS cloudKey,b.digest,b.title,b.author,b.filename,b.format,b.size,
  b.original,p.pushed_at AS revision,b.encoding,'push' AS source,p.pushed_at AS pushedAt
  FROM catalog_pushes p JOIN system_books b ON p.book_id=b.id WHERE p.owner=? AND p.dismissed=0 AND ${activeRights('b.id')} AND ${inScope('b.id','p.owner')}`;
export function createCatalog(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS system_books (
      id TEXT PRIMARY KEY, digest TEXT NOT NULL UNIQUE REFERENCES archive_blobs(digest),
      title TEXT NOT NULL, author TEXT NOT NULL, filename TEXT NOT NULL, format TEXT NOT NULL,
      size INTEGER NOT NULL, created TEXT NOT NULL, source TEXT NOT NULL, original INTEGER NOT NULL, encoding TEXT
    );
    CREATE TABLE IF NOT EXISTS desk_rights(
      book TEXT NOT NULL REFERENCES system_books(id) ON DELETE CASCADE, version INTEGER NOT NULL,
      status TEXT NOT NULL, holder TEXT NOT NULL, basis TEXT NOT NULL, expiry INTEGER, edition TEXT NOT NULL,
      actor TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY(book,version));
    CREATE TABLE IF NOT EXISTS catalog_pushes (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      book_id TEXT NOT NULL REFERENCES system_books(id), pushed_at INTEGER NOT NULL,
      dismissed INTEGER NOT NULL DEFAULT 0, UNIQUE(owner,book_id)
    );
    CREATE TABLE IF NOT EXISTS desk_grant_recipients(book TEXT NOT NULL REFERENCES system_books(id) ON DELETE CASCADE,
      version INTEGER NOT NULL,owner TEXT NOT NULL,PRIMARY KEY(book,version,owner));
    CREATE TABLE IF NOT EXISTS desk_catalog_origins(book TEXT NOT NULL REFERENCES system_books(id) ON DELETE CASCADE,
      origin TEXT NOT NULL,created TEXT NOT NULL,PRIMARY KEY(book,origin));
    CREATE TABLE IF NOT EXISTS desk_catalog_checks(book TEXT PRIMARY KEY REFERENCES system_books(id) ON DELETE CASCADE,
      verified TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS desk_catalog_details(book TEXT PRIMARY KEY REFERENCES system_books(id) ON DELETE CASCADE,
      category TEXT NOT NULL,description TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS catalog_feed ON catalog_pushes(owner,dismissed,pushed_at DESC,id DESC);
    CREATE INDEX IF NOT EXISTS catalog_date ON system_books(created DESC,id DESC);
    -- A rollback to the previous service still runs its older orphan-chunk cleanup.
    CREATE TRIGGER IF NOT EXISTS catalog_keep_blob BEFORE DELETE ON archive_blobs
      WHEN EXISTS (SELECT 1 FROM system_books WHERE digest=OLD.digest)
      BEGIN SELECT RAISE(IGNORE); END;
    INSERT OR IGNORE INTO system_books
      SELECT r.id,r.digest,r.title,r.author,r.filename,r.format,r.size,r.created,'user',r.original,e.encoding
      FROM archive_resources r LEFT JOIN archive_encodings e ON r.id=e.resource_id
      WHERE r.kind IN ('import','work') AND NOT EXISTS (SELECT 1 FROM system_books b WHERE b.digest=r.digest)
      ORDER BY r.original DESC,r.created,r.id;
  `);
  const get=(sql,...args)=>db.prepare(sql).get(...args);
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  function record(m,digest,size,source) {
    const existing=get('SELECT id FROM system_books WHERE digest=?',digest);
    if(existing) {
      // A fallback text copy can later be replaced by its byte-identical TXT original.
      if(m.original)run('UPDATE system_books SET original=1,encoding=coalesce(encoding,?) WHERE id=?',m.encoding||null,existing.id);
    } else {
      run('INSERT INTO system_books VALUES(?,?,?,?,?,?,?,?,?,?,?)',randomUUID(),digest,m.title,m.author,m.filename,m.format,
        size,new Date().toISOString(),source,m.original,m.encoding||null);
    }
    const book=get('SELECT '+fields+' FROM system_books WHERE digest=?',digest);
    run('INSERT OR IGNORE INTO desk_catalog_origins VALUES(?,?,?)',book.id,source==='admin'?'后台导入':m.kind==='work'?'私人作品':'私人归档',new Date().toISOString());
    if(source==='admin')run('INSERT OR REPLACE INTO desk_catalog_checks VALUES(?,?)',book.id,new Date().toISOString());
    return {book,duplicate:!!existing};
  }
  function verifyFile(id){
    const book=get('SELECT digest,size,format FROM system_books WHERE id=?',id);
    check(book && book.size>0 && book.size<=48*MiB,400,'书目文件不存在或超出可核验范围。');
    const bytes=Buffer.allocUnsafe(book.size);
    let off=0;
    for(const row of db.prepare('SELECT bytes FROM archive_chunks WHERE digest=? ORDER BY seq').iterate(book.digest)){
      check(off+row.bytes.length<=bytes.length,400,'书目归档长度不一致。');
      bytes.set(row.bytes,off);off+=row.bytes.length;
    }
    check(off===bytes.length && createHash('sha256').update(bytes).digest('hex')===book.digest,400,'归档文件摘要校验失败。');
    inspectBytes(bytes,book.format);
    run('INSERT OR REPLACE INTO desk_catalog_checks VALUES(?,?)',id,new Date().toISOString());
  }
  const authorized=`coalesce((SELECT allowed FROM distribution_grants WHERE book=system_books.id),0) AND ${activeRights('system_books.id')}`;
  function isAuthorized(id,owner=null) {
    if(owner===null)return Boolean(get('SELECT 1 FROM system_books WHERE id=? AND '+authorized,id));
    return Boolean(get('SELECT 1 FROM system_books WHERE id=? AND '+authorized+' AND '+inScope('system_books.id','?'),id,owner));
  }
  function list(params,authorizedOnly=false) {
    const q=(params.get('q')||'').trim(), page=Number(params.get('page')||1), pageSize=25;
    check(q.length<=180 && Number.isSafeInteger(page) && page>=1 && page<=1000000,400,'书库筛选条件无效。');
    const where=' FROM system_books WHERE (instr(lower(title),lower(?)) OR instr(lower(author),lower(?)) OR instr(lower(filename),lower(?)))'+(authorizedOnly?' AND '+authorized:'');
    const args=[q,q,q], total=get('SELECT count(*) n'+where,...args).n;
    const actual=Math.min(page,Math.max(1,Math.ceil(total/pageSize)));
    const items=db.prepare('SELECT '+fields+',('+authorized+') AS allowed'+where+' ORDER BY created DESC,id DESC LIMIT ? OFFSET ?').all(...args,pageSize,(actual-1)*pageSize);
    return {items,total,page:actual,pageSize};
  }
  function users(params) {
    const q=(params.get('q')||'').trim();
    check(q.length<=180,400,'搜索条件过长。');
    return {items:db.prepare(`SELECT d.id,d.name account,d.displayName FROM reader_directory d JOIN users u ON u.id=d.id
      WHERE d.enabled=1 AND (d.id=? OR instr(lower(d.name),lower(?)) OR instr(lower(d.displayName),lower(?)))
      ORDER BY (d.id=? OR lower(d.name)=lower(?)) DESC,u.joined DESC,d.id LIMIT 25`).all(q,q,q,q,q)};
  }
  function push(book,owner,redeliver) {
    check(typeof owner==='string' && owner.length===36,400,'请选择接收用户。');
    check(get('SELECT 1 FROM users WHERE id=? AND enabled=1',owner),404,'接收账号不存在或已停用。');
    check(get('SELECT 1 FROM system_books WHERE id=?',book),404,'所选书籍不存在。');
    check(isAuthorized(book,owner),403,'此书尚未授权向该账号分发。');
    const previous=get('SELECT id,dismissed FROM catalog_pushes WHERE owner=? AND book_id=?',owner,book);
    if(redeliver!==undefined) {
      check(typeof redeliver==='string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(redeliver),400,'重新推送的记录无效。');
      if(previous && !previous.dismissed)return {duplicate:true,dismissed:false};
      // Rotate the delivery id so a device with an offline dismissal cannot erase this new edition.
      const updated=run(`UPDATE catalog_pushes SET id=?,pushed_at=max(?,pushed_at+1),dismissed=0
        WHERE owner=? AND book_id=? AND id=? AND dismissed=1`,randomUUID(),Date.now(),owner,book,redeliver);
      check(updated.changes,409,'这次推送状态已经改变，请重新选择读者并确认。');
    } else if(previous) {
      return previous.dismissed ? {duplicate:true,dismissed:true,dismissedId:previous.id} : {duplicate:true,dismissed:false};
    } else {
      run('INSERT INTO catalog_pushes(id,owner,book_id,pushed_at) VALUES(?,?,?,?)',randomUUID(),owner,book,Date.now());
    }
    return {duplicate:false,dismissed:false};
  }
  function dismiss(owner,id) {
    check(run('UPDATE catalog_pushes SET dismissed=1 WHERE owner=? AND id=?',owner,id).changes,404,'未找到这本推送的藏书。');
    return {ok:true};
  }
  function download(owner,id) {
    return owner===null?get('SELECT digest,size,filename FROM system_books WHERE id=?',id):
      get(deliverySelect+' AND p.id=?',owner,id);
  }
  return {inspect,record,list,verifyFile,isAuthorized,users,push,dismiss,download,deliverySelect};
}
