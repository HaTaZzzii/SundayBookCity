import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {androidRelease} from './app-release.mjs';
import {createService} from './server.mjs';
import {adminCookie} from './test-support/admin.mjs';

test('公开版本、下载文件、Android 工程和运营台版本记录一致',async t=>{
  const password=randomUUID(),srv=createService({file:':memory:',adminPassword:password});
  await new Promise(resolve=>srv.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>srv.close(resolve)));
  const base='http://127.0.0.1:'+srv.address().port;
  const release=await (await fetch(base+'/api/app/version')).json();
  const gradle=readFileSync(new URL('../app/build.gradle',import.meta.url),'utf8');
  assert.equal(release.version,gradle.match(/^\s*versionName\s+['"]([^'"]+)['"]/m)[1]);
  assert.equal(release.code,Number(gradle.match(/^\s*versionCode\s+(\d+)/m)[1]));
  assert.equal(release.channel,'onlineTest');
  assert.equal(release.packageName,'cn.aisunna.weekend.onlinetest');
  assert.equal(release.filename,'weekend-reader-'+release.version+'.apk');
  assert.equal(release.url,'https://api.aisunna.cn/api/app/download');
  const bytes=readFileSync(new URL(release.filename,import.meta.url));
  assert.equal(release.size,bytes.length);
  assert.equal(release.sha256,createHash('sha256').update(bytes).digest('hex'));
  for(const method of ['HEAD','GET']){
    const res=await fetch(base+'/api/app/download',{method});
    assert.equal(res.status,200);
    assert.equal(res.headers.get('content-type'),'application/vnd.android.package-archive');
    assert.equal(res.headers.get('content-length'),String(bytes.length));
    assert.equal(res.headers.get('content-disposition'),'attachment; filename="'+release.filename+'"');
    assert.equal(res.headers.get('cache-control'),'no-cache');
    const body=Buffer.from(await res.arrayBuffer());
    assert.ok(method==='HEAD'?body.length===0:body.equals(bytes));
  }
  const cookie=await adminCookie(base,password);
  const board=await (await fetch(base+'/admin/overview?view=notices',{headers:{cookie}})).json();
  assert.deepEqual(board.control.rollout.ledger,[release]);
  assert.equal(board.control.rollout.sha256,release.sha256);
});

test('官网提供当前 Android 版本、官方下载地址和新版工作台预览',()=>{
  const site=new URL('../website/',import.meta.url);
  const html=readFileSync(new URL('index.html',site),'utf8');
  assert.ok(html.includes('v'+androidRelease.version));
  assert.ok(html.includes('href="'+androidRelease.url+'"'));
  assert.ok(html.includes('href="https://admin.aisunna.cn/admin"'));
  for(const view of ['console','editions']){
    const shot='assets/'+view+'-'+androidRelease.version+'.webp';
    assert.ok(html.includes('src="'+shot+'"'));
    assert.equal(readFileSync(new URL(shot,site)).toString('ascii',8,12),'WEBP');
  }
});
