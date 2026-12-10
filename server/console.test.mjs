import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createService} from './server.mjs';
import {adminCookie} from './test-support/admin.mjs';

test('管理角色、消息范围和服务开关联动',async t=>{
  const adminPassword=randomUUID();
  const srv=createService({file:':memory:',adminPassword});
  await new Promise(resolve=>srv.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>srv.close(resolve)));
  const base='http://127.0.0.1:'+srv.address().port;
  const owner={cookie:await adminCookie(base,adminPassword)};
  async function request(path,headers,body,status=200){
    const res=await fetch(base+path,{method:body?'POST':'GET',headers:{...headers,'content-type':'application/json'},body:body?JSON.stringify(body):undefined});
    assert.equal(res.status,status,path);
    return res;
  }
  const secret=randomUUID();
  await request('/admin/operator',owner,{name:'editor_a',role:'analyst',password:secret});
  const login=await request('/admin/login',{}, {username:'editor_a',password:secret});
  const analyst={cookie:login.headers.get('set-cookie').split(';')[0]};
  const data=await (await request('/admin/operations?days=7',analyst)).json();
  assert.equal(data.role,'analyst');
  for(const field of ['reports','users','control','errorsRecent'])assert.equal(data[field],undefined);
  await request('/admin/data',analyst,null,403);
  await request('/admin/books',analyst,null,403);
  await request('/admin/control',analyst,{action:'service',subject:'image',value:true,reason:'临时维护'},403);
  const readers=[];
  for(const name of ['reader_a','reader_b']){
    readers.push(await (await request('/api/register',{}, {name,password:randomUUID()},201)).json());
  }
  const auth=reader=>({authorization:'Bearer '+reader.token});
  const change=body=>request('/admin/control',owner,body);
  await change({action:'notice',subject:readers[0].id,value:'反馈回复',reason:'已处理'});
  assert.equal((await (await request('/api/inbox',auth(readers[0]))).json()).items.length,1);
  assert.equal((await (await request('/api/inbox',auth(readers[1]))).json()).items.length,0);
  await change({action:'service',subject:'speech',value:true,reason:'暂停测试'});
  const reply=await (await request('/api/ai/speech',auth(readers[0]),{text:'试读'},503)).json();
  assert.match(reply.error,/暂停/);
  await request('/admin/operator',owner,{name:'editor_a',role:'disabled',password:''});
  await request('/admin/operations',analyst,null,401);
});

test('后台启动后定时清理可在没有登录请求的情况下运行',async t=>{
  t.mock.timers.enable({apis:['setInterval']});
  const srv=createService({file:':memory:',adminPassword:randomUUID()});
  try{t.mock.timers.tick(60001);}finally{srv.close();}
});
