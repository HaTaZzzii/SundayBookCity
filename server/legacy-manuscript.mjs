import { createHash } from 'node:crypto';
import { crc32, inflateRawSync } from 'node:zlib';

const MiB = 1024 * 1024;
const utf8 = new TextDecoder('utf-8', {fatal:true});
function valid(ok) {
  if (!ok) throw Object.assign(new Error('这份旧作品的阅读文件无法还原为可编辑书稿，原文件仍保留在书库。'), {status:422});
}

// ManuscriptEpub writes a single ZIP disk, without comments or ZIP64. The central
// directory gives the lengths even when Java wrote a data descriptor after the entry.
export function epubFiles(bytes, {maxBytes=32*MiB, maxExpanded=64*MiB, maxEntries=4096, allowComment=false} = {}) {
  valid(bytes.length >= 22 && bytes.length <= maxBytes);
  let end = bytes.length - 22;
  if (allowComment) {
    const first=Math.max(0,end-65535);
    while(end>=first && (bytes.readUInt32LE(end)!==0x06054b50 || end+22+bytes.readUInt16LE(end+20)!==bytes.length)) end--;
    valid(end>=first);
  }
  valid(bytes.readUInt32LE(end) === 0x06054b50 && bytes.readUInt32LE(end+4) === 0 && end+22+bytes.readUInt16LE(end+20) === bytes.length);
  const count = bytes.readUInt16LE(end+10), start = bytes.readUInt32LE(end+16);
  valid(count === bytes.readUInt16LE(end+8) && count <= maxEntries && start+bytes.readUInt32LE(end+12) === end);
  const entries = new Map();
  let offset = start, expanded = 0;
  for (let i=0; i<count; i++) {
    valid(offset+46 <= end && bytes.readUInt32LE(offset) === 0x02014b50);
    const flags = bytes.readUInt16LE(offset+8), method = bytes.readUInt16LE(offset+10);
    const checksum = bytes.readUInt32LE(offset+16), compressed = bytes.readUInt32LE(offset+20), size = bytes.readUInt32LE(offset+24);
    const length = bytes.readUInt16LE(offset+28), local = bytes.readUInt32LE(offset+42);
    const next = offset+46+length+bytes.readUInt16LE(offset+30)+bytes.readUInt16LE(offset+32);
    valid(next <= end && local+30 <= start && bytes.readUInt32LE(local) === 0x04034b50);
    const name = utf8.decode(bytes.subarray(offset+46,offset+46+length));
    const localNameLength = bytes.readUInt16LE(local+26);
    const data = local+30+localNameLength+bytes.readUInt16LE(local+28);
    expanded += size;
    valid((flags & 1) === 0 && (method === 0 || method === 8) && !entries.has(name) &&
      data+compressed <= start && expanded <= maxExpanded && bytes.readUInt16LE(local+8) === method &&
      utf8.decode(bytes.subarray(local+30,local+30+localNameLength)) === name);
    entries.set(name,{method,compressed,size,checksum,data});
    offset = next;
  }
  valid(offset === end);
  function read(name,limit) {
    const item = entries.get(name);
    valid(item && item.size <= limit);
    const input = bytes.subarray(item.data,item.data+item.compressed);
    const plain = item.method === 0 ? input : inflateRawSync(input,{maxOutputLength: Math.max(1,item.size)});
    valid(plain.length === item.size && crc32(plain) === item.checksum);
    return plain;
  }
  return {has:name=>entries.has(name), read, text:(name,limit)=>utf8.decode(read(name,limit))};
}

function unescapeText(s) {
  valid(!s.includes('<'));
  return s.replace(/&(amp|lt|gt|apos|quot);/g,(_,v)=>({amp:'&',lt:'<',gt:'>',apos:"'",quot:'"'})[v]);
}
function between(source,start,end) {
  const a = source.indexOf(start);
  const b = a < 0 ? -1 : source.indexOf(end,a+start.length);
  valid(a >= 0 && b >= 0);
  return source.slice(a+start.length,b);
}
function chapterId(bookId, name) {
  return 'wr-'+createHash('sha256').update(bookId+'/'+name).digest('hex').slice(0,32);
}
function epubWork(bytes,book) {
  const files = epubFiles(bytes);
  valid(files.text('mimetype',64) === 'application/epub+zip');
  const opf = files.text('book.opf',MiB);
  valid(unescapeText(between(opf,'<dc:identifier id="work">','</dc:identifier>')) === book.id);
  book.title = unescapeText(between(opf,'<dc:title>','</dc:title>'));
  book.author = unescapeText(between(opf,'<dc:creator>','</dc:creator>'));
  const refs = between(opf,'<spine>','</spine>');
  const pattern = /<itemref idref="(chapter-[1-9][0-9]{0,3})"\/>/gy;
  const seen = new Set();
  let pos=0;
  while(pos < refs.length) {
    const match = pattern.exec(refs);
    valid(match && !seen.has(match[1]) && seen.size < 4000);
    seen.add(match[1]); pos = pattern.lastIndex;
    const source = files.text(match[1]+'.xhtml',32*MiB);
    const title = unescapeText(between(source,'<body><h1>','</h1><p>'));
    const body = unescapeText(between(source,'</h1><p>','</p></body>').replaceAll('</p><p>','\n'));
    book.chapters.push({id:chapterId(book.id,match[1]),title,body});
  }
  valid(book.chapters.length && book.title.trim());
  if(files.has('cover.jpg')) {
    const jpg = files.read('cover.jpg',128*1024);
    valid(jpg.length>3 && jpg[0]===0xff && jpg[1]===0xd8 && jpg[2]===0xff);
    book.coverImage='data:image/jpeg;base64,'+jpg.toString('base64');
  } else if(files.has('cover.svg')) {
    const fill = /<rect width="360" height="510" fill="(#[a-fA-F0-9]{6})"\/>/.exec(files.text('cover.svg',128*1024))?.[1];
    if(fill==='#ba9c65')book.color='sand';
    else if(fill==='#a16a59')book.color='clay';
  }
}

// These are reading copies produced by our previous app, never arbitrary user-imported EPUBs.
export function recoverLegacyWork(bytes,{key,title,author,revision,format}) {
  try {
    valid(typeof key==='string' && /^wr-[a-zA-Z0-9-]+$/.test(key));
    const source=Buffer.isBuffer(bytes)?bytes:Buffer.from(bytes);
    valid(source.length>0 && source.length<=32*MiB);
    const book={id:key,title,author,color:'teal',edited:revision,chapters:[]};
    if(format==='epub') epubWork(source,book);
    else {
      valid(format==='txt');
      // Historical plain text has no reliable chapter boundaries. Preserve it verbatim.
      book.chapters.push({id:chapterId(key,'text'),title:'全文',body:utf8.decode(source)});
    }
    book.lastChapterId=book.chapters[0].id;
    return book;
  } catch { valid(false); }
}
