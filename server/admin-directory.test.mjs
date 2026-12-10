import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createService} from './server.mjs';
import {adminCookie} from './test-support/admin.mjs';

test('overview is separate from paged directories; support diagnostics follow live ticket assignment',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'reader-directory-')),file=join(dir,'reader.db');
  const adminPassword=randomUUID(),server=createService({file,adminPassword}),db=new DatabaseSync(file);
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  t.after(async()=>{await new Promise(done=>server.close(done));db.close();rmSync(dir,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+server.address().port,owner=await adminCookie(base,adminPassword);
  async function get(path,cookie=owner,status=200,body){
    const response=await fetch(base+'/admin/'+path,{method:body?'POST':'GET',headers:{cookie,'content-type':'application/json'},body:body?JSON.stringify(body):undefined});
    const data=await response.json();
    assert.equal(response.status,status,path+' '+(data.error||''));
    return data;
  }
  const accounts=[],tickets=[];
  for(let i=0;i<25;i++){
    const id=randomUUID(),ticket=randomUUID(),now=new Date(Date.now()+i).toISOString();
    db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?,?,?)').run(id,'reader_'+i,'s','p','r',1,now,now);
    db.prepare('INSERT INTO feedback VALUES(?,?,?,?,?,?,?,?)').run(ticket,id,'e','反馈','前'.repeat(90)+'完整反馈正文',now,'待处理','');
    accounts.push(id);tickets.push(ticket);
  }
  const pw=randomUUID();
  await get('operator',owner,200,{name:'support_a',role:'support',password:pw});
  const login=await fetch(base+'/admin/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:'support_a',password:pw})});
  const support=login.headers.get('set-cookie').split(';')[0];
  const overview=await get('overview?days=7');
  for(const key of ['users','reports','billing','models','errorsRecent'])assert.equal(overview[key],undefined);
  assert.equal(JSON.stringify(overview).includes('完整反馈正文'),false);
  const page1=await get('operations/users?page=1&pageSize=20'),page2=await get('operations/users?page=2&pageSize=20');
  assert.equal(page1.total,25);assert.equal(page2.items.length,5);
  assert.equal(new Set([...page1.items,...page2.items].map(x=>x.id)).size,25);
  const legacy=await get('operations');
  assert.ok(legacy.users.length<25 && legacy.reports.length<25);
  db.prepare('INSERT INTO desk_tickets VALUES(?,?,?,?,?)').run(tickets[1],'other','紧急',1,Date.now()-10000);
  const queue=await get('operations/feedback?pageSize=50',support);
  assert.equal(queue.total,24);
  assert.equal(queue.items.some(x=>'content' in x || x.id===tickets[1]),false);
  assert.equal(queue.items[0].preview.length,80);
  const filtered=await get('operations/feedback?ticketDue=1&ticketPriority='+encodeURIComponent('紧急'));
  assert.deepEqual(filtered.items.map(x=>x.id),[tickets[1]]);
  assert.equal((await get('operations/feedback?q='+tickets[1])).items[0].id,tickets[1]);
  const detail='operations/users/'+accounts[0];
  await get('operations/users',support,403);
  await get(detail,support,403);
  await get('operations/users/'+accounts[2]+'?ticket='+tickets[0],support,403);
  const allowed=await get(detail+'?ticket='+tickets[0],support);
  assert.equal(allowed.support,true);
  assert.equal(allowed.diagnosis.sessions,undefined);
  assert.equal(allowed.diagnosis.drafts,undefined);
  await get('desk/tickets/'+tickets[1],support,403);
  db.prepare("UPDATE feedback SET state='已处理' WHERE id=?").run(tickets[0]);
  await get(detail+'?ticket='+tickets[0],support,403);
});
