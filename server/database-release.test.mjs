import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { adminCookie } from './test-support/admin.mjs';

const source = new URL('./',import.meta.url);
const event = () => randomBytes(16).toString('hex');

function temporaryDeployment(t) {
  const root = mkdtempSync(join(tmpdir(),'weekend-release-'));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const database = join(root,'persistent','weekend.sqlite');
  const env = { ...process.env, DB_PATH:database, HOST:'127.0.0.1', PORT:'0', ADMIN_PASSWORD:event() };
  function install(version) {
    const dir = join(root,'releases',version,'server');
    mkdirSync(dir,{recursive:true});
    for (const name of readdirSync(source)) {
      if ((name.endsWith('.mjs') && !name.endsWith('.test.mjs')) || name.endsWith('.html') || name==='brand-logo.png') {
        copyFileSync(new URL(name,source),join(dir,name));
      }
    }
    cpSync(new URL('admin-ui/',source),join(dir,'admin-ui'),{recursive:true});
    return dir;
  }
  const current = join(root,'current');
  function activate(dir) {
    symlinkSync(dir,current+'-next','dir');
    renameSync(current+'-next',current);
  }
  return {database,env,install,current,activate};
}

function cli(dir,env,args,shouldSucceed) {
  const result = spawnSync(process.execPath,[join(dir,'server.mjs'),...args],{cwd:dir,env,encoding:'utf8',timeout:5000});
  assert.ifError(result.error);
  assert.equal(result.signal,null);
  const output = result.stdout + result.stderr;
  assert.equal(result.status === 0,shouldSucceed,output);
  return output;
}

async function runRelease(dir,env,work) {
  const child = spawn(process.execPath,[join(dir,'server.mjs')],{cwd:dir,env,stdio:['ignore','pipe','pipe']});
  const closed = once(child,'close');
  const lines = createInterface({input:child.stdout});
  let diagnostic = '';
  child.stderr.setEncoding('utf8').on('data',chunk => { diagnostic += chunk; });
  // A startup failure must fail the test even if the child never emits a listening URL.
  const timeout = setTimeout(() => child.kill('SIGKILL'),8000);
  try {
    for await (const line of lines) {
      const address = line.match(/http:\/\/127\.0\.0\.1:\d+(?=\/admin)/)?.[0];
      if (address) {
        clearTimeout(timeout);
        return await work(address);
      }
    }
    assert.fail('服务未就绪 ' + diagnostic);
  } finally {
    clearTimeout(timeout);
    lines.close();
    child.kill('SIGTERM');
    await closed;
  }
}

async function api(base,path,{body,headers={},status=200}={}) {
  const response = await fetch(base+path,{
    method:body===undefined?'GET':'POST',
    headers:{'content-type':'application/json',...headers},body:JSON.stringify(body),
    signal:AbortSignal.timeout(4000)
  });
  assert.equal(response.status,status,path);
  return response.json();
}

test('正式启动复用代码目录外的 SQLite，发布和回退均保留账号、反馈及失败记录',async t => {
  const {database,env,install,current,activate} = temporaryDeployment(t);
  const first = install('a'), second = install('b');
  activate(first);
  assert.match(cli(current,env,[],false),/db:init|--init-db/);
  assert.equal(existsSync(database),false);
  cli(current,env,['--init-db'],true);

  const name = 'release_reader', password = event();
  let user;
  await runRelease(current,env,async base => {
    user = await api(base,'/api/register',{body:{name,password},status:201});
    const headers = {authorization:'Bearer '+user.token};
    await api(base,'/api/feedback',{headers,body:{category:'使用问题',content:'发布演练反馈',event:event()}});
    await api(base,'/api/metrics',{headers,body:{kind:'import',code:'io',event:event()}});
  });
  assert.equal(existsSync(join(first,'data','weekend.sqlite')),false);
  // Take release A entirely out of its original path, as when pruning old releases.
  const archived = first+'-archived';
  activate(second);
  renameSync(first,archived);
  await runRelease(current,env,async base => {
    const login = await api(base,'/api/login',{body:{name,password}});
    assert.equal(login.id,user.id);
    const headers = {cookie:await adminCookie(base,env.ADMIN_PASSWORD)};
    const data = await api(base,'/admin/operations',{headers});
    assert.equal(data.reports.length,1);
    assert.equal(data.reports[0].content,'发布演练反馈');
    assert.equal(data.errorsRecent[0].userId,user.id);
    assert.equal(data.errorsRecent[0].code,'io');
    await api(base,'/admin/feedback/'+data.reports[0].id,{headers,body:{state:'已处理',note:'新版已核对'}});
  });
  assert.equal(existsSync(join(second,'data','weekend.sqlite')),false);
  renameSync(archived,first);
  activate(first);
  await runRelease(current,env,async base => {
    const headers = {cookie:await adminCookie(base,env.ADMIN_PASSWORD)};
    const data = await api(base,'/admin/operations',{headers});
    assert.equal(data.reports[0].state,'已处理');
    assert.equal(data.reports[0].note,'新版已核对');
  });
});

test('检测到旧版发布目录的数据库时给出迁移指引，启动及初始化均不另建空库',t => {
  const {database,env,install} = temporaryDeployment(t);
  const dir = install('old');
  cli(dir,env,['--init-db'],true);
  mkdirSync(join(dir,'data'),{recursive:true});
  const old = join(dir,'data','weekend.sqlite');
  renameSync(database,old);
  for (const args of [[],['--init-db']]) {
    assert.match(cli(dir,env,args,false),/迁移|migrate-database/);
    assert.equal(existsSync(database),false);
    assert.equal(existsSync(old),true);
  }
});

test('拒绝代码目录、指向代码的软链接、相对路径和非业务数据库',t => {
  const {database,env,install} = temporaryDeployment(t);
  const dir = install('a');
  mkdirSync(dirname(database),{recursive:true});
  const alias = join(dirname(database),'release-alias');
  symlinkSync(dir,alias,'dir');
  for (const path of ['data/new.sqlite',join(dir,'new.sqlite'),join(alias,'new.sqlite')]) {
    assert.match(cli(dir,{...env,DB_PATH:path},['--init-db'],false),/DB_PATH/);
  }
  assert.equal(existsSync(join(dir,'new.sqlite')),false);
  writeFileSync(database,'');
  assert.match(cli(dir,env,[],false),/非空/);
  assert.equal(readFileSync(database).length,0);
  const unrelated = new DatabaseSync(database);
  unrelated.exec('CREATE TABLE other (id INTEGER)');
  unrelated.close();
  const before = readFileSync(database);
  assert.match(cli(dir,env,[],false),/周末读书数据库/);
  assert.deepEqual(readFileSync(database),before);
});
