// One current value per reading position or bookmark. A deleted bookmark keeps
// its timestamp so an older offline device cannot bring it back on reconnect.
const validBook = /^(?:[a-f0-9]{64}|wr__wr-[a-zA-Z0-9-]{1,120}|sample-(?:mountain|ferry|clock))$/;
const markKey = /^m:\d{1,10}:\d{1,10}(?::\d{1,10})?$/;
const chapterKey=/^c:wr-[a-zA-Z0-9-]{1,120}:\d{1,10}$/;
const integer = (value, max=2147483647) => Number.isSafeInteger(value) && value >= 0 && value <= max;
function requireField(condition) {
  if (!condition) throw Object.assign(Error('阅读记录格式有误。'), {status:400});
}
function normalize(row) {
  requireField(row && typeof row.book==='string' && validBook.test(row.book) &&
    typeof row.key==='string' && (row.key==='pos' || (row.book.startsWith('wr__')?chapterKey:markKey).test(row.key)) &&
    typeof row.nonce==='string' && /^(?:legacy|[a-f0-9]{32})$/.test(row.nonce) &&
    integer(row.at, Date.now()+86400000));
  const {book,key,at,nonce,value}=row;
  if(value===null){requireField(key!=='pos');return {book,key,at,nonce,value};}
  requireField(value && typeof value==='object' && integer(value.anchor??0));
  const clean={anchor:value.anchor??0};
  if(book.startsWith('wr__')){
    requireField(typeof value.chapter==='string' && /^wr-[a-zA-Z0-9-]{1,120}$/.test(value.chapter));
    clean.chapter=value.chapter;
  }else{
    requireField(integer(value.page));
    clean.page=value.page;
    if(value.offset!==undefined){requireField(integer(value.offset));clean.offset=value.offset;}
  }
  if(value.quote!==undefined){
    requireField(typeof value.edition==='string' && validBook.test(value.edition) &&
      typeof value.quote==='string' && value.quote.length<=64 && integer(value.pivot,value.quote.length));
    clean.edition=value.edition;clean.quote=value.quote;clean.pivot=value.pivot;
  }
  if(key==='pos' && value.progress!==undefined){requireField(integer(value.progress,100));clean.progress=value.progress;}
  if(key!=='pos' && value.excerpt!==undefined){requireField(typeof value.excerpt==='string' && value.excerpt.length<=200);clean.excerpt=value.excerpt;}
  return {book,key,at,nonce,value:clean};
}
export function createReadingState(db){
  db.exec(`CREATE TABLE IF NOT EXISTS reading_state(
    seq INTEGER PRIMARY KEY AUTOINCREMENT,owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    book TEXT NOT NULL,key TEXT NOT NULL,at INTEGER NOT NULL,nonce TEXT NOT NULL,value TEXT NOT NULL,
    UNIQUE(owner,book,key));
    CREATE INDEX IF NOT EXISTS reading_state_owner_seq ON reading_state(owner,seq);`);
  const get=db.prepare('SELECT book,key,at,nonce,value FROM reading_state WHERE owner=? AND book=? AND key=?');
  const count=db.prepare('SELECT COUNT(*) AS n FROM reading_state WHERE owner=?');
  const put=db.prepare('INSERT OR REPLACE INTO reading_state(owner,book,key,at,nonce,value) VALUES(?,?,?,?,?,?)');
  const recent=db.prepare('SELECT seq,book,key,at,nonce,value FROM reading_state WHERE owner=? AND seq>? ORDER BY seq LIMIT 101');
  const forBook=db.prepare('SELECT seq,book,key,at,nonce,value FROM reading_state WHERE owner=? AND book=? AND seq>? ORDER BY seq LIMIT 101');
  function sync(owner,payload){
    requireField(payload && integer(payload.cursor,Number.MAX_SAFE_INTEGER) && Array.isArray(payload.changes) && payload.changes.length<=80);
    const single=payload.book!==undefined;
    if(single)requireField(typeof payload.book==='string' && validBook.test(payload.book) && !payload.changes.length);
    const changes=payload.changes.map(normalize),ack=[];
    db.exec('BEGIN IMMEDIATE');
    try{
      let total=changes.length?count.get(owner).n:0;
      for(const entry of changes){
        const {book,key,at,nonce,value}=entry;
        const previous=get.get(owner,book,key);
        if(!previous && ++total>50000)throw Object.assign(Error('账号阅读记录已达到上限。'),{status:413});
        if(previous && (previous.at>at || (previous.at===at && previous.nonce>=nonce))){
          ack.push({...previous,value:JSON.parse(previous.value)});
        }else{
          put.run(owner,book,key,at,nonce,JSON.stringify(value));ack.push(entry);
        }
      }
      const rows=single?forBook.all(owner,payload.book,payload.cursor):recent.all(owner,payload.cursor),more=rows.length>100;
      const page=rows.slice(0,100),cursor=page.at(-1)?.seq??payload.cursor;
      const items=page.map(({seq,...row})=>({...row,value:JSON.parse(row.value)}));
      db.exec('COMMIT');
      return {ack,items,cursor,more};
    }catch(error){db.exec('ROLLBACK');throw error;}
  }
  return {sync};
}
