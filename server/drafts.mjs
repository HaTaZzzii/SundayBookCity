import {randomUUID} from 'node:crypto';
import {crc32, deflateRaw} from 'node:zlib';
import {promisify} from 'node:util';
import {setImmediate as yieldToRequests} from 'node:timers/promises';
import {recoverLegacyWork} from './legacy-manuscript.mjs';

const validId = id => typeof id==='string' && /^wr-[a-zA-Z0-9-]{1,120}$/.test(id);
const check=(condition,status,message)=>{if(!condition)throw Object.assign(new Error(message),{status});};
const validText=(v,max)=>typeof v==='string' && v.length<=max;
const limit=32*1024*1024;
const historyBudget=32*1024*1024, historyCount=20;
const draftQuota=1024*1024*1024;
const compress=promisify(deflateRaw);
const jpegPrefix='data:image/jpeg;base64,';
const maxPortraitBytes=128*1024;
function checkedCharacters(items) {
  if(items===undefined)return undefined;
  check(Array.isArray(items) && items.length<=12,400,'每部作品最多可收录 12 张人物图。');
  const seen=new Set();
  return items.map(item=>{
    check(item && validId(item.id) && !seen.has(item.id) && validText(item.prompt,1200) && item.prompt.trim() &&
      validText(item.image,jpegPrefix.length+4*Math.ceil(maxPortraitBytes/3)) &&
      /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(item.image),400,'人物图资料无效。');
    const image=Buffer.from(item.image.slice(jpegPrefix.length),'base64');
    check(image.length>=4 && image.length<=maxPortraitBytes && image.readUInt16BE(image.length-2)===0xffd9,400,'人物图不完整。');
    seen.add(item.id);
    return {id:item.id,prompt:item.prompt,image:item.image};
  });
}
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
  return {id,title:book.title,author:book.author,color:book.color,coverImage:book.coverImage,characters:checkedCharacters(book.characters),chapters,edited:book.edited,
    lastChapterId:ids.has(book.lastChapterId)?book.lastChapterId:(chapters[0]?.id||'')};
}

function checkedTrash(list,book){
  check(Array.isArray(list) && list.length<=16000,400,'章节回收记录无效。');
  const records=new Set(), chapters=new Set(book.chapters.map(c=>c.id));
  return list.map(t=>{
    const c=t?.item;
    check(validId(t?.id) && !records.has(t.id) && c && validId(c.id) && !chapters.has(c.id) &&
      Number.isSafeInteger(t.pos) && t.pos>=0 && Number.isSafeInteger(t.at) && t.at>=0 &&
      validText(c.title,512) && validText(c.body,limit),400,'章节回收记录无效。');
    records.add(t.id);chapters.add(c.id);
    return {id:t.id,pos:t.pos,at:t.at,item:{id:c.id,title:c.title,body:c.body}};
  });
}

function applyPatch(original,patch){
  check(original && patch && typeof patch==='object' && !Array.isArray(patch),400,'缺少书稿修改记录。');
  const book={...original};
  for(const key of ['title','author','color','coverImage','characters','edited','lastChapterId']) {
    if(Object.hasOwn(patch,key))book[key]=key==='coverImage' && patch[key]===null?undefined:patch[key];
  }
  const chapters=new Map(original.chapters.map(c=>[c.id,c]));
  check(Array.isArray(patch.chapters) && patch.chapters.length<=4000,400,'章节修改无效。');
  for(const c of patch.chapters){
    check(c && validId(c.id),400,'章节修改无效。');
    if(!c.splice){chapters.set(c.id,c);continue;}
    const before=chapters.get(c.id)?.body;
    const {at,remove,text}=c.splice;
    check(typeof before==='string' && Number.isSafeInteger(at) && Number.isSafeInteger(remove) && at>=0 && remove>=0 &&
      at+remove<=before.length && validText(text,limit) && before.length-remove+text.length<=limit,400,'章节修改位置无效。');
    chapters.set(c.id,{id:c.id,title:c.title,body:before.slice(0,at)+text+before.slice(at+remove)});
  }
  const order=patch.order??original.chapters.map(c=>c.id);
  check(Array.isArray(order) && order.length<=4000,400,'章节顺序无效。');
  book.chapters=order.map(id=>chapters.get(id));
  return book;
}
const xml=s=>s.replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu,'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
// EPUB stores the mimetype first and uncompressed. All entry names here are generated ASCII names.
async function zip(parts) {
  const local=[], directory=[]; let offset=0;
  for (const [index,[path,data]] of parts.entries()) {
    const name=Buffer.from(path), bytes=Buffer.isBuffer(data)?data:Buffer.from(data);
    const packed=index?await compress(bytes,{level:1}):bytes, header=Buffer.alloc(30), central=Buffer.alloc(46);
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
async function epub(book) {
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
    if(i%16===0)await yieldToRequests();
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
  // Older servers insert the 13 columns of cloud_drafts positionally. Keep its schema stable.
  db.exec(`CREATE TABLE IF NOT EXISTS cloud_draft_details(
    owner TEXT NOT NULL,local_key TEXT NOT NULL,chapter_trash TEXT NOT NULL DEFAULT '[]',epub_size INTEGER,
    PRIMARY KEY(owner,local_key),
    FOREIGN KEY(owner,local_key) REFERENCES cloud_drafts(owner,local_key) ON DELETE CASCADE);`);
  db.exec(`CREATE TABLE IF NOT EXISTS cloud_chapter_history(
    owner TEXT NOT NULL,work TEXT NOT NULL,chapter TEXT NOT NULL,version INTEGER NOT NULL,
    title TEXT NOT NULL,body TEXT NOT NULL,bytes INTEGER NOT NULL,saved INTEGER NOT NULL,
    PRIMARY KEY(owner,work,chapter,version),
    FOREIGN KEY(owner,work) REFERENCES cloud_drafts(owner,local_key) ON DELETE CASCADE);
    CREATE INDEX IF NOT EXISTS cloud_history_age ON cloud_chapter_history(owner,saved);`);
  const joined=' FROM cloud_drafts d LEFT JOIN cloud_draft_details x USING(owner,local_key)';
  const row=(owner,key)=>db.prepare("SELECT version,deleted,legacy,snapshot,revision,coalesce(chapter_trash,'[]') chapter_trash"+joined+' WHERE d.owner=? AND d.local_key=?').get(owner,key);
  const usage='SELECT coalesce(sum(octet_length(snapshot)+octet_length(coalesce(chapter_trash,\'[]\'))),0) n,coalesce(sum(length(epub)),0) cache,count(*) books'+joined+' WHERE d.owner=?';
  function put(owner,book,deleted,version,legacy,chapterTrash=[]){
    const snapshot=JSON.stringify(book),trash=JSON.stringify(chapterTrash);
    const recordSize=Buffer.byteLength(snapshot)+Buffer.byteLength(trash);
    check(recordSize<=limit,413,'这本书稿和回收章节已超过 32 MB。');
    const other=db.prepare(usage+' AND d.local_key<>?').get(owner,book.id);
    check(other.books<12000 && other.n+recordSize<=draftQuota,413,'账号的云端书稿空间已满。');
    if(other.n+other.cache+recordSize>draftQuota)
      db.prepare("UPDATE cloud_drafts SET epub=x'' WHERE owner=? AND length(epub)>0").run(owner);
    const stmt=db.prepare(`INSERT INTO cloud_drafts(owner,local_key,id,version,deleted,legacy,snapshot,title,author,revision,preview,epub,created) VALUES(?,?,?,?,?,?,?,?,?,?,?,x'',?)
      ON CONFLICT(owner,local_key) DO UPDATE SET version=excluded.version,deleted=excluded.deleted,
      legacy=excluded.legacy,snapshot=excluded.snapshot,title=excluded.title,author=excluded.author,
      revision=excluded.revision,preview=excluded.preview,epub=excluded.epub,created=excluded.created`);
    stmt.run(owner,book.id,randomUUID(),version,Number(deleted),Number(legacy),snapshot,book.title,book.author,book.edited,
      (book.chapters.find(c=>c.body.trim())?.body||'').slice(0,240),new Date().toISOString());
    db.prepare('INSERT INTO cloud_draft_details(owner,local_key,chapter_trash) VALUES(?,?,?) ON CONFLICT(owner,local_key) DO UPDATE SET chapter_trash=excluded.chapter_trash,epub_size=NULL').run(owner,book.id,trash);
  }
  function remember(owner,book,before,version){
    const current=new Map(book.chapters.map(c=>[c.id,c]));
    const now=Date.now();
    const insert=db.prepare('INSERT INTO cloud_chapter_history(owner,work,chapter,version,title,body,bytes,saved) VALUES(?,?,?,?,?,?,?,?)');
    const trim=db.prepare('DELETE FROM cloud_chapter_history WHERE owner=? AND work=? AND chapter=? AND version <= (SELECT version FROM cloud_chapter_history WHERE owner=? AND work=? AND chapter=? ORDER BY version DESC LIMIT 1 OFFSET ?)');
    let changed=false;
    for(const c of before.chapters){
      const next=current.get(c.id);
      if(next && next.title===c.title && next.body===c.body)continue;
      insert.run(owner,book.id,c.id,version,c.title,c.body,Buffer.byteLength(c.title)+Buffer.byteLength(c.body)+128,now);
      trim.run(owner,book.id,c.id,owner,book.id,c.id,historyCount);
      changed=true;
    }
    if(changed){
      let total=db.prepare('SELECT sum(bytes) n FROM cloud_chapter_history WHERE owner=?').get(owner).n;
      if(total>historyBudget){
        const rows=db.prepare('SELECT rowid,bytes FROM cloud_chapter_history WHERE owner=? ORDER BY saved,rowid').all(owner);
        const erase=db.prepare('DELETE FROM cloud_chapter_history WHERE rowid=?');
        for(const r of rows){if(total<=historyBudget)break;erase.run(r.rowid);total-=r.bytes;}
      }
    }
  }
  function history(owner,key,chapter,version){
    check(validId(chapter),400,'章节编号无效。');
    check(db.prepare('SELECT 1 FROM cloud_drafts WHERE owner=? AND local_key=?').get(owner,key),404,'找不到这本作品。');
    if(version===null || version===undefined){
      return {items:db.prepare('SELECT version,title,saved FROM cloud_chapter_history WHERE owner=? AND work=? AND chapter=? ORDER BY version DESC').all(owner,key,chapter)};
    }
    const number=Number(version);
    check(Number.isSafeInteger(number) && number>0,400,'历史版本无效。');
    const c=db.prepare('SELECT title,body,saved FROM cloud_chapter_history WHERE owner=? AND work=? AND chapter=? AND version=?').get(owner,key,chapter,number);
    check(c,404,'此历史版本已过期。');
    return {chapter:c};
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
    return {items:rows,chapterSync:1};
  }
  function transaction(fn){
    db.exec('SAVEPOINT draft_write');
    try{const result=fn();db.exec('RELEASE draft_write');return result;}
    catch(error){db.exec('ROLLBACK TO draft_write');db.exec('RELEASE draft_write');throw error;}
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
    return {book:JSON.parse(value.snapshot),chapterTrash:JSON.parse(value.chapter_trash),version:value.version,deleted:!!value.deleted,legacy:!!value.legacy};
  }
  function save(owner,key,body){
    check(body && Number.isSafeInteger(body.base) && body.base>=0 && typeof body.deleted==='boolean',400,'书稿版本无效。');
    return transaction(()=>{
      const prior=row(owner,key);
      const before=prior && JSON.parse(prior.snapshot);
      if(body.patch)check(prior && prior.version===body.base,409,'云端已有其他设备保存的版本。');
      const book=checkedBook(body.patch?applyPatch(before,body.patch):body.book,key);
      // Old app versions can send a whole manuscript without the gallery field.
      // An explicit empty array from a current version removes the last illustration.
      if(book.characters===undefined && before?.characters)book.characters=before.characters;
      let trash=prior?JSON.parse(prior.chapter_trash):[];
      if(Object.hasOwn(body,'chapterTrash'))trash=checkedTrash(body.chapterTrash,book);
      else if(before){
        // Older clients send only live chapters. Preserve deletions and recognize later restorations.
        const live=new Set(book.chapters.map(c=>c.id));
        trash=trash.filter(t=>!live.has(t.item.id));
        before.chapters.forEach((c,pos)=>{if(!live.has(c.id))trash.unshift({id:'wr-'+randomUUID(),pos,at:Date.now(),item:c});});
      }
      if(prior && !prior.legacy && !!prior.deleted===body.deleted && prior.snapshot===JSON.stringify(book) && prior.chapter_trash===JSON.stringify(trash))return {version:prior.version};
      check((prior?.version||0)===body.base || (prior?.legacy && body.base===0 && book.edited>=before.edited),409,'云端已有其他设备保存的版本。');
      const next=(prior?.version||0)+1;
      put(owner,book,body.deleted,next,false,trash);
      if(before)remember(owner,book,before,prior.version);
      return {version:next};
    });
  }
  // Serialize cache misses to keep compression memory bounded across simultaneous dashboard requests.
  let exportQueue=Promise.resolve();
  function exported(id,forDowngrade=false){
    if(!db.prepare('SELECT 1 FROM cloud_drafts WHERE id=? AND deleted=0').get(id))return Promise.resolve(null);
    const task=exportQueue.then(async()=>{
      const r=db.prepare('SELECT owner,local_key,version,title,epub FROM cloud_drafts WHERE id=? AND deleted=0').get(id);
      if(!r || r.epub.length)return r;
      const snapshot=db.prepare('SELECT snapshot FROM cloud_drafts WHERE id=?').get(id).snapshot;
      const data=await epub(JSON.parse(snapshot));
      // A concurrent save may have advanced this work. Never attach stale bytes to the new revision.
      const live=db.prepare('SELECT version FROM cloud_drafts WHERE id=? AND deleted=0').get(id);
      if(!live)return null;
      if(live.version===r.version){
        const space=forDowngrade?null:db.prepare(usage).get(r.owner);
        if(forDowngrade || space.n+space.cache+data.length<=draftQuota)
          db.prepare('UPDATE cloud_drafts SET epub=? WHERE id=? AND version=?').run(data,id,r.version);
        db.prepare('INSERT INTO cloud_draft_details(owner,local_key,epub_size) VALUES(?,?,?) ON CONFLICT(owner,local_key) DO UPDATE SET epub_size=excluded.epub_size')
          .run(r.owner,r.local_key,data.length);
      }
      return {title:r.title,epub:data};
    });
    exportQueue=task.then(()=>{},()=>{});
    return task;
  }
  async function sizes(page){
    for(const item of page.items){
      if(item.size==null){
        const result=await exported(item.id);
        if(result)item.size=result.epub.length;
      }
    }
    return page;
  }
  async function prepareLegacyExports(){
    const pending=" FROM cloud_drafts WHERE deleted=0 AND length(epub)=0";
    const rows=db.prepare('SELECT id'+pending+' ORDER BY rowid').all();
    // Commit each export independently. A restart after disk exhaustion resumes at the first missing file.
    for(const row of rows)await exported(row.id,true);
    if(db.prepare('SELECT count(*) AS n'+pending).get().n)
      throw Error('仍有书稿缺少 EPUB。请确认已经停写，再重试准备命令。');
    return rows.length;
  }
  async function download(res,id){
    const r=await exported(id);
    if(!r)return false;
    const filename=encodeURIComponent(r.title.toWellFormed().replace(/[/\\\p{Cc}]/gu,'_')+'.epub').replace(/'/g,'%27');
    res.writeHead(200,{'Content-Type':'application/epub+zip','Content-Length':r.epub.length,
      'Content-Disposition':"attachment; filename=\"manuscript.epub\"; filename*=UTF-8''"+filename,
      'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(r.epub);return true;
  }
  return {list,load,save,download,history,sizes,prepareLegacyExports};
}
