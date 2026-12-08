import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {recoverLegacyWork} from './legacy-manuscript.mjs';

// Produced with the Android 0.4.0 ManuscriptEpub writer.
const fixture=readFileSync(new URL('./test-support/legacy-manuscript.epub',import.meta.url));
const info={format:'epub',key:'wr-old-12',revision:1771000000000,title:'目录中的旧标题',author:'—'};
test('0.4.0 的 EPUB 恢复为可编辑作品，保留空章、空行、书衣和原始文字',()=>{
  const book=recoverLegacyWork(fixture,info);
  assert.equal(book.id,info.key); assert.equal(book.title,'溪边 <&>'); assert.equal(book.author,'小 & 林');
  assert.equal(book.color,'sand'); assert.equal(book.lastChapterId,book.chapters[0].id);
  assert.deepEqual(book.chapters.map(({title,body})=>[title,body]),[
    ['桥上 & 桥下','　河岸。\n\n\n<&> 与 &amp; 🌿\n'],['空白页','']
  ]);
  assert.deepEqual(recoverLegacyWork(fixture,info),book);
  assert.throws(()=>recoverLegacyWork(fixture,{...info,key:'wr-other'}),e=>e.status===422);
  assert.throws(()=>recoverLegacyWork(fixture.subarray(0,-6),info),e=>e.status===422);
});
test('没有章节结构的旧 TXT 逐字保存在可编辑正文中',()=>{
  const source='书名\n\n第一章\n\n <正文> ';
  const book=recoverLegacyWork(Buffer.from(source),{...info,format:'txt'});
  assert.deepEqual(book.chapters.map(c=>c.body),[source]);
});
