import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createReadingState} from './reading-state.mjs';

test('跨设备阅读位置、离线书签合并、账户隔离与删除',t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id TEXT PRIMARY KEY); INSERT INTO users VALUES('a'),('b')");
  const service=createReadingState(db),book='a'.repeat(64),nonce='0'.repeat(32);
  const pos=(at,anchor)=>({book,key:'pos',at,nonce,value:{page:2,anchor,progress:20}});
  const mark=(at,value)=>({book,key:'m:2:12',at,nonce,value});
  const sync=(cursor,changes=[],owner='a')=>service.sync(owner,{cursor,changes});
  const first=sync(0,[pos(10,3),mark(11,{page:2,anchor:12,excerpt:'桥'})]);
  assert.equal(first.items.length,2);
  assert.equal(sync(0).items.length,2);
  assert.deepEqual(sync(0,[],'b').items,[]);
  const next=sync(first.cursor,[pos(30,1),mark(31,null)]);
  assert.equal(next.items[0].value.anchor,1); // Intentional backward reading.
  const conflict=sync(next.cursor,[pos(22,50),mark(21,{page:2,anchor:12})]);
  assert.deepEqual(conflict.items,[]);
  assert.equal(conflict.ack[0].value.anchor,1);
  assert.equal(conflict.ack[1].value,null);
  const repeated=sync(next.cursor,[pos(30,1)]);
  assert.equal(repeated.cursor,next.cursor);
  const work='wr__wr-work',chapter='wr-chapter';
  sync(0,[{book:work,key:'c:'+chapter+':5',value:{chapter,anchor:5},nonce,at:80}]);
  assert.equal(service.sync('a',{book:work,cursor:0,changes:[]}).items.length,1);
  const changes=Array.from({length:112},(_,i)=>({book,key:'m:1:'+i,value:{page:1,anchor:i},at:60,nonce}));
  sync(0,changes.slice(0,60));sync(0,changes.slice(60));
  const page=sync(0);
  assert.equal(page.items.length,100);assert.equal(page.more,true);
  assert.equal(sync(page.cursor).items.length,15);
  assert.throws(()=>sync(0,[pos(100,7),{book:'__proto__',key:'pos'}]));
  assert.equal(sync(0).items.find(e=>e.key==='pos').value.anchor,1);
  db.exec("DELETE FROM users WHERE id='a'");
  assert.equal(db.prepare('SELECT count(*) n FROM reading_state').get().n,0);
});
