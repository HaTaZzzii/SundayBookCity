import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {mkdtempSync,mkdirSync,rmSync,statfsSync,statSync,existsSync} from 'node:fs';
import {randomUUID} from 'node:crypto';

// This code runs in a separate process against the temporary restored DB only.
// Generate fresh accounts there so a drill never needs a reader's production password.
const exerciseRestore=`
import {createHash,randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {createService} from './server.mjs';
const file=process.argv[1], db=new DatabaseSync(file,{readOnly:true});
try {
  const sample=db.prepare('SELECT digest FROM archive_blobs ORDER BY random() LIMIT 1').get();
  if(sample){
    const hash=createHash('sha256');
    for(const part of db.prepare('SELECT bytes FROM archive_chunks WHERE digest=? ORDER BY seq').iterate(sample.digest))hash.update(part.bytes);
    if(hash.digest('hex')!==sample.digest)throw Error('样本摘要不一致');
  }
}finally{db.close();}
const server=createService({file,adminPassword:randomUUID()});
await new Promise(done=>server.listen(0,'127.0.0.1',done));
try {
  const base='http://127.0.0.1:'+server.address().port;
  const call=async(path,body,token)=>{
    const result=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});
    if(!result.ok)throw Error('隔离校验失败');
    return result.json();
  };
  const login={name:'drill_'+randomUUID().slice(0,8),password:randomUUID()};
  await call('/api/register',login);
  const {token}=await call('/api/login',login);
  const book={id:'wr-drill',title:'恢复演练',author:'测试',color:'teal',edited:1,chapters:[{id:'wr-one',title:'测试',body:'保存'}]};
  await call('/api/drafts/'+book.id,{book,base:0,deleted:false},token);
  book.chapters[0].body='续写';book.edited=2;
  await call('/api/drafts/'+book.id,{book,base:1,deleted:false},token);
  if((await call('/api/drafts/'+book.id,undefined,token)).book.chapters[0].body!=='续写')throw Error('隔离续写失败');
  const original=Buffer.from('用于演练的纯文本'),headers={authorization:'Bearer '+token};
  const upload=await fetch(base+'/api/resources?'+new URLSearchParams({kind:'import',key:'drill',filename:'drill.txt',title:'drill',format:'txt',revision:'1',original:'1'}),{method:'POST',headers:{...headers,'content-type':'application/octet-stream'},body:original});
  if(!upload.ok)throw Error('演练样本导入失败');
  const {resource}=await upload.json();
  const download=await fetch(base+'/api/resources/'+resource.id+'/download',{headers});
  if(!download.ok||!Buffer.from(await download.arrayBuffer()).equals(original))throw Error('演练原书校验失败');
} finally {await new Promise(done=>server.close(done));}`;

const runChild=promisify(execFile);
const day=86400000;
export function createBackupDesk({db,file,audit,tx}){
  db.exec(`CREATE TABLE IF NOT EXISTS desk_backup_jobs(id TEXT PRIMARY KEY,action TEXT NOT NULL,
    status TEXT NOT NULL,started INTEGER NOT NULL,finished INTEGER,bytes INTEGER NOT NULL DEFAULT 0,
    filename TEXT,detail TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS desk_storage_points(day TEXT NOT NULL,kind TEXT NOT NULL,bytes INTEGER NOT NULL,PRIMARY KEY(day,kind));`);
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  const one=(sql,...args)=>db.prepare(sql).get(...args);
  const rows=(sql,...args)=>db.prepare(sql).all(...args);
  const live=file!==':memory:', base=live?dirname(resolve(file)):null;
  const store=live?join(base,'.weekend-snapshots'):null;
  const script=fileURLToPath(new URL('./migrate-database.mjs',import.meta.url));
  let busy=false,closed=false, scheduleNext;
  // A killed process can leave a job row. A new service never presents it as a successful snapshot.
  run("UPDATE desk_backup_jobs SET status='中断',finished=? WHERE status='执行中'",Date.now());
  const latest=action=>one("SELECT * FROM desk_backup_jobs WHERE action=? AND status='成功' ORDER BY finished DESC LIMIT 1",action);
  function disk(){
    if(!live)return null;
    const stats=statfsSync(base);
    return {free:stats.bavail*stats.bsize,total:stats.blocks*stats.bsize};
  }
  function sampleStorage(){
    const date=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
    const kinds=rows(`SELECT kind,coalesce(sum(size),0) bytes FROM archive_resources GROUP BY kind
      UNION ALL SELECT 'drafts',coalesce(sum(octet_length(snapshot)+length(epub)),0) FROM cloud_drafts
      UNION ALL SELECT 'history',coalesce(sum(bytes),0) FROM cloud_chapter_history
      UNION ALL SELECT 'dedup',coalesce(sum(size),0) FROM archive_blobs`);
    for(const r of kinds)run('INSERT OR REPLACE INTO desk_storage_points VALUES(?,?,?)',date,r.kind,r.bytes);
    run("DELETE FROM desk_storage_points WHERE day<date(?,'-35 days')",date);
  }
  function health(){
    const storage=disk(), snapshot=latest('snapshot'),drill=latest('drill');
    const available=snapshot && existsSync(join(store,snapshot.filename));
    const jobs=rows('SELECT id,action,status,started,finished,bytes,detail FROM desk_backup_jobs ORDER BY started DESC LIMIT 20');
    const alerts=[];
    if(!available)alerts.push('尚无可读的本机快照');
    else if(Date.now()-snapshot.finished>2*day)alerts.push('本机快照已超过 48 小时');
    if(!drill || Date.now()-drill.finished>30*day)alerts.push('近 30 天没有成功的隔离演练');
    if(storage && storage.free/storage.total<0.1)alerts.push('磁盘可用空间低于 10%');
    if(['失败','中断'].includes(jobs[0]?.status))alerts.push('最近一次备份任务未成功');
    const growth=rows(`WITH dates AS (SELECT max(day) stop,min(day) start FROM desk_storage_points WHERE day >= date((SELECT max(day) FROM desk_storage_points),'-7 days')),
      kinds AS (SELECT DISTINCT kind FROM desk_storage_points WHERE day IN (SELECT stop FROM dates UNION SELECT start FROM dates))
      SELECT kind,start,stop,coalesce((SELECT bytes FROM desk_storage_points p WHERE p.kind=k.kind AND p.day=stop),0)-
      coalesce((SELECT bytes FROM desk_storage_points p WHERE p.kind=k.kind AND p.day=start),0) delta FROM kinds k,dates WHERE start<stop ORDER BY delta DESC`);
    return {disk:storage,growth,jobs,alerts,offsite:false,backupEnabled:live,latestSnapshot:available?snapshot.finished:null,latestDrill:drill?.finished||null};
  }
  function start(action,actor){
    const reject=(message,status)=>{throw Object.assign(new Error(message),{status});};
    if(!['snapshot','drill'].includes(action))reject('备份操作无效。',400);
    if(!live)reject('当前数据库不在磁盘上。',409);
    if(busy)reject('已有任务执行中。',409);
    const id=randomUUID(), before=latest('snapshot');
    if(action==='drill' && (!before || !existsSync(join(store,before.filename))))reject('请先创建本机快照。',409);
    const info=disk(), pages=one('PRAGMA page_count').page_count, size=one('PRAGMA page_size').page_size;
    if(info.free<Math.max(pages*size,before?.bytes||0)*1.2+64*1024*1024)reject('可用磁盘空间不足。',507);
    mkdirSync(store,{recursive:true,mode:0o700});
    tx(()=>{run('INSERT INTO desk_backup_jobs(id,action,status,started) VALUES(?,?,?,?)',id,action,'执行中',Date.now());audit(action==='drill'?'隔离恢复演练':'创建本机快照',id,'开始执行',actor);});
    busy=true;
    const execute=async()=>{
      let temporary;
      try{
        const source=action==='snapshot'?resolve(file):join(store,before.filename);
        if(action==='drill')temporary=mkdtempSync(join(store,'.drill-'));
        const name=id+'.sqlite',target=temporary?join(temporary,'isolated.sqlite'):join(store,name);
        await runChild(process.execPath,[script,'--snapshot',source,target],{timeout:30*60*1000,maxBuffer:16384});
        if(temporary)await runChild(process.execPath,['--input-type=module','-e',exerciseRestore,target],
          {cwd:dirname(script),timeout:120000,maxBuffer:16384});
        if(closed)return;
        const bytes=statSync(target).size;
        run("UPDATE desk_backup_jobs SET status='成功',finished=?,bytes=?,filename=?,detail=? WHERE id=?",Date.now(),bytes,temporary?null:name,temporary?'隔离恢复通过：完整性、外键、账号登录、书稿续写、原书下载及样本摘要':'完整性和外键校验通过',id);
        if(!temporary){
          sampleStorage();
          const old=rows("SELECT id,filename FROM desk_backup_jobs WHERE action='snapshot' AND status='成功' AND filename IS NOT NULL ORDER BY finished DESC LIMIT -1 OFFSET 3");
          for(const job of old){
            if(job.filename!==job.id+'.sqlite')continue;
            rmSync(join(store,job.filename),{force:true});run('UPDATE desk_backup_jobs SET filename=NULL WHERE id=?',job.id);
          }
        }
      }catch{
        if(!closed)run("UPDATE desk_backup_jobs SET status='失败',finished=?,detail='任务失败，请核对磁盘空间与服务日志。' WHERE id=?",Date.now(),id);
      }finally{
        if(temporary)rmSync(temporary,{recursive:true,force:true});
        busy=false;
        if(!closed && action==='snapshot' && latest('snapshot')?.id===id)scheduleNext?.();
      }
    };
    void execute();return {id,status:'执行中'};
  }
  let timer,initial;
  if(live && process.env.DB_PATH && resolve(process.env.DB_PATH)===resolve(file)){
    const tick=()=>{
      if(closed || busy)return;
      try{
        const snapshot=latest('snapshot'),drill=latest('drill');
        if(!snapshot || Date.now()-snapshot.finished>=day)start('snapshot','system');
        else if(!drill || Date.now()-drill.finished>=7*day)start('drill','system');
      }catch(error){console.error('本机备份任务未启动：',error.message);}
    };
    scheduleNext=()=>{clearTimeout(initial);initial=setTimeout(tick,1000).unref();};
    initial=setTimeout(tick,60_000).unref();
    timer=setInterval(tick,15*60_000).unref();
  }
  return {health,start,close(){closed=true;clearTimeout(initial);clearInterval(timer);}};
}
