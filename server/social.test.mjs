import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createProfiles } from './profiles.mjs';
import { createSocial } from './social.mjs';

function setup(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('PRAGMA foreign_keys=ON; CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE,enabled INTEGER NOT NULL DEFAULT 1)');
  const [a,b,c] = ['alice','bob_read','carol'].map(name => {
    const id=randomUUID();
    db.prepare('INSERT INTO users(id,name) VALUES(?,?)').run(id,name);
    return id;
  });
  createProfiles(db);
  const resources = new Map();
  const social = createSocial(db, {shareableResource(owner,id) {
    const found=resources.get(id);
    return found?.owner===owner ? found : null;
  }});
  function api(me,path,body) {
    return social.handle(body===undefined?'GET':'POST',new URL('/api/social/'+path,'http://localhost'),me,body);
  }
  function request(from,to) {
    api(from,'requests',{userId:to});
    return api(to,'friends').incoming.find(r=>r.id===from).requestId;
  }
  function connect(from,to) {
    const id=request(from,to);
    api(to,'requests/'+id+'/accept',{});
    return id;
  }
  const messages=peer=>'chats/'+peer+'/messages';
  return {db,a,b,c,api,request,connect,resources,social,messages};
}

test('requests are unique for either ordering and old approvals cannot reopen ended relationships', t => {
  const {a,b,c,api,request,db}=setup(t);
  const checkStatus = status => err=>err.status===status;
  assert.equal(api(a,'search?account=alic').user,null);
  assert.throws(()=>api(a,'search?account=al'),checkStatus(400));
  assert.deepEqual(api(a,'search?account=ALICE').user,{id:a,name:'alice',displayName:'alice',avatarVersion:'',relation:'self',requestId:null});
  assert.deepEqual(api(a,'search?account=bob_read').user,{id:b,name:'bob_read',displayName:'bob_read',avatarVersion:'',relation:'none',requestId:null});
  assert.throws(()=>api(a,'requests',{userId:a}),checkStatus(400));
  const first=request(a,b);
  api(a,'requests',{userId:b}); api(b,'requests',{userId:a});
  assert.equal(api(b,'friends').incoming.length,1);
  assert.deepEqual(api(a,'friends').outgoing,[{id:b,name:'bob_read',displayName:'bob_read',avatarVersion:'',requestId:first}]);
  assert.equal(api(a,'search?account=bob_read').user.relation,'outgoing');
  assert.equal(api(b,'search?account=alice').user.relation,'incoming');
  assert.throws(()=>api(c,'requests/'+first+'/accept',{}),checkStatus(404));
  assert.throws(()=>api(a,'requests/'+first+'/accept',{}),checkStatus(404));
  api(b,'requests/'+first+'/decline',{}); api(b,'requests/'+first+'/decline',{});
  assert.throws(()=>api(b,'requests/'+first+'/accept',{}),checkStatus(409));
  const next=request(b,a);
  assert.notEqual(next,first);
  api(a,'requests/'+next+'/accept',{}); api(a,'requests/'+next+'/accept',{});
  assert.deepEqual(api(a,'friends').friends,[{id:b,name:'bob_read',displayName:'bob_read',avatarVersion:'',lastMessage:null,unread:0}]);
  assert.equal(api(b,'friends').friends[0].id,a);
  assert.equal(api(a,'search?account=bob_read').user.relation,'friend');
  api(b,'friends/'+a+'/remove',{});
  assert.equal(api(a,'friends').friends.length,0);
  assert.throws(()=>api(a,'requests/'+next+'/accept',{}),checkStatus(409));
  db.prepare('UPDATE users SET enabled=0 WHERE id=?').run(b);
  assert.equal(api(a,'search?account=bob_read').user,null);
  assert.throws(()=>api(a,'requests',{userId:b}),checkStatus(404));
});

test('messages preserve order across pages, retries, monotonic read receipts and independent conversations', t => {
  const {a,b,c,api,connect,messages}=setup(t);
  connect(a,b); connect(a,c);
  assert.throws(()=>api(b,messages(c)),err=>err.status===403);
  const posts=[];
  for (let i=0;i<121;i++) {
    const body={clientId:randomUUID(),text:'问候 '+i};
    const sent=api(a,messages(b),body).message;
    posts.push(sent);
    if (i===0) {
      assert.deepEqual(api(a,messages(b),body).message,sent);
      assert.throws(()=>api(a,messages(b),{...body,text:'不同内容'}),err=>err.status===409);
      assert.throws(()=>api(a,messages(c),body),err=>err.status===409);
      assert.equal(sent.resource,null);
    }
  }
  const peer={id:a,name:'alice',displayName:'alice',avatarVersion:''};
  assert.deepEqual(api(b,messages(a)),{peer,messages:posts.slice(-50),hasMore:true});
  assert.deepEqual(api(b,messages(a)+'?after='+posts[0].id),{peer,messages:posts.slice(1,51),hasMore:true});
  assert.deepEqual(api(b,messages(a)+'?before='+posts[20].id),{peer,messages:posts.slice(0,20),hasMore:false});
  assert.deepEqual(api(b,messages(a)+'?before='+posts[0].id),{peer,messages:[],hasMore:false});
  assert.throws(()=>api(b,messages(a)+'?before=1&after=2'),err=>err.status===400);
  assert.throws(()=>api(b,messages(a)+'?after=INVALID'),err=>err.status===400);
  assert.equal(api(b,'friends').friends[0].unread,121);
  assert.deepEqual(api(b,'friends').friends[0].lastMessage,posts.at(-1));
  api(b,'chats/'+a+'/read',{through:posts[120].id}); api(b,'chats/'+a+'/read',{through:posts[7].id});
  assert.equal(api(b,'friends').friends[0].unread,0);
  assert.throws(()=>api(c,'chats/'+a+'/read',{through:posts[10].id}),err=>err.status===400);
  assert.throws(()=>api(a,messages(b),{clientId:randomUUID(),text:'   '}),err=>err.status===400);
  assert.throws(()=>api(a,messages(b),{clientId:'hi',text:'早'}),err=>err.status===400);
  assert.throws(()=>api(a,messages(b),{clientId:randomUUID(),text:'长'.repeat(2001)}),err=>err.status===400);
  assert.throws(()=>api(a,messages(b),{clientId:randomUUID(),text:'日',senderId:c}),err=>err.status===400);
});

test('file grants follow a single friendship generation and a resource snapshot is readable only by the recipient', t => {
  const {db,a,b,c,api,connect,messages,resources,social}=setup(t);
  const id=randomUUID(), book={id,kind:'work',title:'新稿',author:'作者',filename:'新稿.txt',format:'TXT',size:23,revision:1};
  resources.set(id,{...book,owner:a,internalKey:'private'});
  const payload={clientId:randomUUID(),text:'这一版',resourceId:id};
  assert.throws(()=>api(a,messages(b),payload),err=>err.status===403);
  connect(a,b);
  assert.throws(()=>api(b,messages(a),payload),err=>err.status===404);
  assert.equal(social.canDownload(b,id),false);
  const sent=api(a,messages(b),payload).message;
  assert.deepEqual(sent.resource,book);
  assert.deepEqual(api(a,messages(b),payload).message,sent);
  resources.get(id).title='改名';
  assert.deepEqual(api(b,messages(a)).messages[0].resource,book);
  assert.equal(social.canDownload(c,id),false);
  assert.equal(social.canDownload(b,id),true);
  assert.equal(social.isResourceReferenced(id),true);
  db.prepare('UPDATE users SET enabled=0 WHERE id=?').run(b);
  assert.equal(social.canDownload(b,id),false);
  assert.equal(social.isResourceReferenced(id),true);
  assert.equal(api(a,'friends').friends.length,0);
  db.prepare('UPDATE users SET enabled=1 WHERE id=?').run(b);
  assert.equal(social.canDownload(b,id),true);
  api(b,'friends/'+a+'/remove',{});
  assert.equal(social.canDownload(b,id),false);
  assert.equal(social.isResourceReferenced(id),false);
  assert.throws(()=>api(b,messages(a)),err=>err.status===403);
  connect(b,a);
  assert.deepEqual(api(b,messages(a)).messages,[]);
  assert.equal(social.canDownload(b,id),false);
  assert.throws(()=>api(a,messages(b),payload),err=>err.status===409);
});

test('申请满七天失效，双方均可重发，旧请求不能同意新申请',t=>{
  const {a,b,db,api,request}=setup(t);
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-01T10:00:00Z')});
  const first=request(a,b);
  t.mock.timers.tick(7*86400000-1);
  assert.equal(api(b,'friends').incoming[0].requestId,first);
  t.mock.timers.tick(1);
  for(const user of [a,b]){
    const rows=api(user,'friends');
    assert.equal(rows.incoming.length+rows.outgoing.length,0);
    assert.equal(rows.expired[0].id,user===a?b:a);
  }
  assert.equal(api(b,'search?account=alice').user.relation,'none');
  for(const action of ['accept','decline'])
    assert.throws(()=>api(b,'requests/'+first+'/'+action,{}),/已过期/);
  const next=request(a,b);
  assert.notEqual(first,next);
  assert.throws(()=>api(b,'requests/'+first+'/accept',{}),{status:409});
  assert.equal(api(b,'friends').expired.length,0);
  t.mock.timers.tick(7*86400000);
  const reverse=request(b,a);
  api(a,'requests/'+reverse+'/accept',{});
  t.mock.timers.tick(8*86400000);
  assert.equal(api(a,'friends').friends.length,1);
  assert.equal(db.prepare("SELECT count(*) n FROM social_connections WHERE status='pending'").get().n,0);
});
