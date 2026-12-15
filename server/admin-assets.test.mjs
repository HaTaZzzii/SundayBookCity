import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createService} from './server.mjs';
import manifest from './admin-ui/manifest.json' with {type:'json'};

test('登录页可加载清单里的后台静态资源，管理接口仍需登录',async t=>{
  const srv=createService({file:':memory:',adminPassword:randomUUID()});
  await new Promise(resolve=>srv.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>srv.close(resolve)));
  const base='http://127.0.0.1:'+srv.address().port+'/admin';
  const expected={css:'text/css',js:'text/javascript',woff2:'font/woff2',webp:'image/webp'};
  assert.ok(manifest.length);
  for(const name of manifest){
    const url=base+'/ui/'+name;
    const source=readFileSync(new URL('./admin-ui/'+name,import.meta.url));
    const res=await fetch(url+'?v=1.2.0');
    assert.equal(res.status,200,name);
    assert.equal(res.headers.get('content-type').split(';')[0],expected[name.split('.').at(-1)]);
    assert.equal(res.headers.get('x-content-type-options'),'nosniff');
    assert.equal(res.headers.get('cache-control'),'no-cache');
    assert.equal(res.headers.get('set-cookie'),null);
    assert.ok(Buffer.from(await res.arrayBuffer()).equals(source),name);
    const etag=res.headers.get('etag');
    assert.ok(etag);
    const head=await fetch(url,{method:'HEAD'});
    assert.equal(head.status,200);
    assert.equal(head.headers.get('etag'),etag);
    assert.equal(head.headers.get('content-length'),String(source.length));
    assert.equal((await head.arrayBuffer()).byteLength,0);
    const fresh=await fetch(url,{headers:{'if-none-match':etag}});
    assert.equal(fresh.status,304);
  }
  for(const name of ['','manifest.json','host-OFL.txt','unlisted.css','layout//layout.css']){
    assert.equal((await fetch(base+'/ui/'+name)).status,404,name);
  }
  assert.equal((await fetch(base+'/ui/'+manifest[0],{method:'POST'})).status,405);
  assert.equal((await fetch(base+'/overview')).status,401);
  assert.equal((await fetch(base,{redirect:'manual'})).headers.get('location'),'/admin/login');
});
