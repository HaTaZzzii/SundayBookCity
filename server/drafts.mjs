import {randomUUID} from 'node:crypto';
import {crc32, deflateRawSync} from 'node:zlib';
import {recoverLegacyWork} from './legacy-manuscript.mjs';

const validId = id => typeof id==='string' && /^wr-[a-zA-Z0-9-]{1,120}$/.test(id);
const check=(condition,status,message)=>{if(!condition)throw Object.assign(new Error(message),{status});};
const validText=(v,max)=>typeof v==='string' && v.length<=max;
const limit=32*1024*1024;
function checkedBook(book,id) {
  check(book && validId(id) && book.id===id && validText(book.title,512) && book.title.trim() &&
    validText(book.author,512) && ['teal','clay','sand'].includes(book.color) &&
    Number.isSafeInteger(book.edited) && book.edited>=0 && book.edited<=8640000000000000 &&
    Array.isArray(book.chapters) && book.chapters.length<=4000,400,'作品信息不完整。');
  const ids=new Set();
  const chapters=book.chapters.map(c=>{
    check(c && validId(c.id) && !ids.has(c.id) && validText(c.title,512) && validText(c.body,limit),400,'章节信息有误。');
    ids.add(c.id);
    return {id:c.id,title:c.title,body:c.body};
  });
  if(book.coverImage!==undefined) check(validText(book.coverImage,175000) &&
    /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(book.coverImage),400,'作品封面无效。');
  return {id,title:book.title,author:book.author,color:book.color,coverImage:book.coverImage,chapters,edited:book.edited,
    lastChapterId:ids.has(book.lastChapterId)?book.lastChapterId:(chapters[0]?.id||'')};
}
const xml=s=>s.replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu,'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
// EPUB stores the mimetype first and uncompressed. All entry names here are generated ASCII names.
function zip(parts) {
  const local=[], directory=[]; let offset=0;
  for (const [index,[path,data]] of parts.entries()) {
    const name=Buffer.from(path), bytes=Buffer.isBuffer(data)?data:Buffer.from(data);
    const packed=index?deflateRawSync(bytes,{level:1}):bytes, header=Buffer.alloc(30), central=Buffer.alloc(46);
    header.writeUInt32LE(0x04034b50);header.writeUInt16LE(20,4);header.writeUInt16LE(index?8:0,8);
    header.writeUInt16LE(33,12);header.writeUInt32LE(crc32(bytes),14);
    header.writeUInt32LE(packed.length,18);header.writeUInt32LE(bytes.length,22);header.writeUInt16LE(name.length,26);
    central.writeUInt32LE(0x02014b50);central.writeUInt16LE(20,4);header.copy(central,6,4,30);
    central.writeUInt32LE(offset,42);
    local.push(header,name,packed);directory.push(central,name);offset+=header.length+name.length+packed.length;
  }
  const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(parts.length,8);end.writeUInt16LE(parts.length,10);
  end.writeUInt32LE(directory.reduce((n,p)=>n+p.length,0),12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...local,...directory,end]);
}
function epub(book) {
  const xhtml='http://www.w3.org/1999/xhtml', t=xml(book.title), a=xml(book.author);
  const parts=[['mimetype','application/epub+zip'],['META-INF/container.xml','<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>']];
  const photo=!!book.coverImage, jacket=photo?'cover.jpg':'cover.svg';
  const colors={teal:'#77908a',sand:'#ba9c65',clay:'#a16a59'};
  parts.push([jacket,photo?Buffer.from(book.coverImage.split(',')[1],'base64'):
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 510"><rect width="360" height="510" fill="'+colors[book.color]+'"/><text x="25" y="105" font-size="30" fill="#fff7e4">'+t+'</text><text x="25" y="470" font-size="18" fill="#fff7e4">'+a+'</text></svg>']);
  const items=['<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '<item id="cover" href="'+jacket+'" media-type="'+(photo?'image/jpeg':'image/svg+xml')+'" properties="cover-image"/>'], spine=[], toc=[];
  const chapters=book.chapters.length?book.chapters:[{title:book.title,body:book.author}];
  for(const [i,c] of chapters.entries()){
    const name='chapter-'+(i+1), file=name+'.xhtml', title=xml(c.title);
    items.push('<item id="'+name+'" href="'+file+'" media-type="application/xhtml+xml"/>');
    spine.push('<itemref idref="'+name+'"/>');toc.push('<li><a href="'+file+'">'+title+'</a></li>');
    parts.push([file,'<html xmlns="'+xhtml+'" xml:lang="zh-CN"><head><title>'+title+'</title></head><body><h1>'+title+'</h1><p>'+xml(c.body).replace(/\r\n?|\n/g,'</p><p>')+'</p></body></html>']);
  }
  parts.push(['nav.xhtml','<html xmlns="'+xhtml+'" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>目录</title></head><body><nav epub:type="toc"><ol>'+toc.join('')+'</ol></nav></body></html>']);
  parts.push(['book.opf','<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="work"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="work">'+book.id+'</dc:identifier><dc:title>'+t+'</dc:title><dc:creator>'+a+'</dc:creator><dc:language>zh-CN</dc:language><meta property="dcterms:modified">'+new Date(book.edited).toISOString().replace(/\.\d{3}Z$/,'Z')+'</meta></metadata><manifest>'+items.join('')+'</manifest><spine>'+spine.join('')+'</spine></package>']);
  return zip(parts);
}

export function createDrafts(db){
  db.exec(`CREATE TABLE IF NOT EXISTS cloud_drafts(
    owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, local_key TEXT NOT NULL, id TEXT UNIQUE NOT NULL,
    version INTEGER NOT NULL, deleted INTEGER NOT NULL, legacy INTEGER NOT NULL, snapshot TEXT NOT NULL,
    title TEXT NOT NULL,author TEXT NOT NULL,revision INTEGER NOT NULL, preview TEXT NOT NULL,
    epub BLOB NOT NULL,created TEXT NOT NULL,PRIMARY KEY(owner,local_key));`);
  const row=(owner,key)=>db.prepare('SELECT version,deleted,legacy,snapshot,revision FROM cloud_drafts WHERE owner=? AND local_key=?').get(owner,key);
  function put(owner,book,deleted,version,legacy){
    const snapshot=JSON.stringify(book), bytes=epub(book);
    const other=db.prepare('SELECT coalesce(sum(octet_length(snapshot)+length(epub)),0) n,count(*) books FROM cloud_drafts WHERE owner=? AND local_key<>?').get(owner,book.id);
    check(other.books<12000 && other.n+Buffer.byteLength(snapshot)+bytes.length<=1024*1024*1024,413,'账号的云端书稿空间已满。');
    const stmt=db.prepare(`INSERT INTO cloud_drafts VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(owner,local_key) DO UPDATE SET version=excluded.version,deleted=excluded.deleted,
      legacy=excluded.legacy,snapshot=excluded.snapshot,title=excluded.title,author=excluded.author,
      revision=excluded.revision,preview=excluded.preview,epub=excluded.epub,created=excluded.created`);
    stmt.run(owner,book.id,randomUUID(),version,Number(deleted),Number(legacy),snapshot,book.title,book.author,book.edited,
      (book.chapters.find(c=>c.body.trim())?.body||'').slice(0,240),bytes,new Date().toISOString());
  }
  const oldHeads=`FROM archive_heads h JOIN archive_resources r ON r.id=h.id WHERE h.kind='work' AND h.owner=?`;
  function list(owner){
    // A device still using 0.4.0 can update an archive after another device merely viewed it.
    // Until the first structured edit, expose any newer legacy revision for conversion.
    const rows=db.prepare(`SELECT d.local_key id,
        CASE WHEN d.legacy=1 AND r.revision>d.revision THEN 0 ELSE d.version END version,d.deleted,d.legacy,
        CASE WHEN d.legacy=1 AND r.revision>d.revision THEN r.revision ELSE d.revision END revision
      FROM cloud_drafts d LEFT JOIN archive_heads h ON h.owner=d.owner AND h.local_key=d.local_key AND h.kind='work'
      LEFT JOIN archive_resources r ON r.id=h.id WHERE d.owner=?
      UNION ALL SELECT h.local_key,0,0,1,r.revision ${oldHeads}
      AND h.local_key GLOB 'wr-*' AND NOT EXISTS(SELECT 1 FROM cloud_drafts d WHERE d.owner=h.owner AND d.local_key=h.local_key)`).all(owner,owner);
    return {items:rows};
  }
  function transaction(fn){
    db.exec('BEGIN IMMEDIATE');
    try{const result=fn();db.exec('COMMIT');return result;}
    catch(error){db.exec('ROLLBACK');throw error;}
  }
  function load(owner,key){
    let value=row(owner,key);
    const old=(!value || value.legacy) && db.prepare("SELECT r.digest,r.title,r.author,r.revision,r.format "+oldHeads+" AND h.local_key=?").get(owner,key);
    check(value || old,404,'找不到这本作品。');
    if(old && (!value || old.revision>value.revision)){
      const bytes=Buffer.concat(db.prepare('SELECT bytes FROM archive_chunks WHERE digest=? ORDER BY seq').all(old.digest).map(c=>c.bytes));
      const book=checkedBook(recoverLegacyWork(bytes,{...old,key}),key);
      value=transaction(()=>{
        const existing=row(owner,key);
        if(existing && (!existing.legacy || existing.revision>=old.revision))return existing;
        put(owner,book,false,(existing?.version||0)+1,true);return row(owner,key);
      });
    }
    return {book:JSON.parse(value.snapshot),version:value.version,deleted:!!value.deleted,legacy:!!value.legacy};
  }
  function save(owner,key,body){
    check(body && Number.isSafeInteger(body.base) && body.base>=0 && typeof body.deleted==='boolean',400,'书稿版本无效。');
    const book=checkedBook(body.book,key);
    return transaction(()=>{
      const prior=row(owner,key);
      if(prior && !prior.legacy && !!prior.deleted===body.deleted && prior.snapshot===JSON.stringify(book))return {version:prior.version};
      check((prior?.version||0)===body.base || (prior?.legacy && body.base===0 && book.edited>=JSON.parse(prior.snapshot).edited),409,'云端已有其他设备保存的版本。');
      const next=(prior?.version||0)+1;
      put(owner,book,body.deleted,next,false);
      return {version:next};
    });
  }
  function download(res,id){
    const r=db.prepare('SELECT epub,title FROM cloud_drafts WHERE id=? AND deleted=0').get(id);
    if(!r)return false;
    const filename=encodeURIComponent(r.title.toWellFormed().replace(/[/\\\p{Cc}]/gu,'_')+'.epub').replace(/'/g,'%27');
    res.writeHead(200,{'Content-Type':'application/epub+zip','Content-Length':r.epub.length,
      'Content-Disposition':"attachment; filename=\"manuscript.epub\"; filename*=UTF-8''"+filename,
      'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(r.epub);return true;
  }
  return {list,load,save,download};
}
