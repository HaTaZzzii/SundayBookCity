import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomUUID, createHash, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { checkedUsage, initializeOperations, reasons } from './operations.mjs';
import { createAdminSessions, sameAdminOrigin } from './admin-sessions.mjs';
import { createSocial } from './social.mjs';
import { createProfiles, profileBodyLimit } from './profiles.mjs';
import { createAi } from './ai.mjs';
import { createVoice } from './voice.mjs';
import { createDrafts } from './drafts.mjs';
import { createReadingState } from './reading-state.mjs';
import { createResources } from './resources.mjs';
import {
  assertReaderDatabase, checkLegacyDatabase, isMainModule,
  productionDatabasePath, publishDatabase, requireExistingDatabase
} from './database-path.mjs';

const derive = promisify(scrypt);
const appOrigin = 'https://appassets.androidplatform.net';
const feedbackStates = ['待处理','处理中','已处理'];
const localAndroidHost = '127.0.0.1:8787';
const loopback = new Set(['127.0.0.1','::1','::ffff:127.0.0.1']);
const hash = value => createHash('sha256').update(value).digest('hex');
const iso = () => new Date().toISOString();
const issue = (status, message) => Object.assign(new Error(message),{status});
function expect(condition, status, message) { if (!condition) throw issue(status,message); }
function fields(body, names) {
  expect(body && typeof body === 'object' && !Array.isArray(body) &&
    Object.keys(body).length === names.length && names.every(k => typeof body[k] === 'string'),400,'请求字段有误。');
}
function validateAccount({name,password}) {
  expect(/^[a-z0-9_]{4,24}$/.test(name) && !['constructor','__proto__','prototype'].includes(name) &&
    password.length >= 8 && password.length <= 96,400,'请核对账号格式与密码长度。');
}
async function proof(value, salt) { return (await derive(value,salt,32)).toString('hex'); }
function equal(a,b) { return timingSafeEqual(Buffer.from(hash(a)),Buffer.from(hash(b))); }
function send(res,status,body,headers = {}) {
  const html = typeof body === 'string';
  res.writeHead(status,{'Content-Type':html?'text/html; charset=utf-8':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY',...headers});
  res.end(html || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
async function json(req, limit=8192) {
  expect(req.headers['content-type']?.split(';')[0] === 'application/json',415,'请使用 JSON。');
  const chunks = []; let size = 0;
  for await (const chunk of req) {
    size += chunk.length; expect(size <= limit,413,'请求内容过长。'); chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw issue(400,'JSON 格式无效。'); }
}
function initializeSchema(db) {
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS users(
      id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, password TEXT NOT NULL, recovery TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1, joined TEXT NOT NULL, active TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS session_user ON sessions(user_id);
    CREATE TABLE IF NOT EXISTS erased_sessions(token TEXT PRIMARY KEY, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS feedback(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), event TEXT NOT NULL,
      category TEXT NOT NULL, content TEXT NOT NULL, created TEXT NOT NULL, state TEXT NOT NULL DEFAULT '待处理', note TEXT NOT NULL DEFAULT '',
      UNIQUE(user_id,event));
    CREATE TABLE IF NOT EXISTS metrics(user_id TEXT REFERENCES users(id), event TEXT NOT NULL,
      kind TEXT NOT NULL, code TEXT NOT NULL, created TEXT NOT NULL);
  `);
  return initializeOperations(db);
}

export function createService({file,adminPassword,allowLocalAndroid=false,existingDatabase=false,ark,voice}) {
  expect(typeof adminPassword === 'string' && adminPassword.length >= 12,400,'管理密码至少需要 12 位。');
  if (existingDatabase) requireExistingDatabase(file);
  else if (file !== ':memory:') mkdirSync(dirname(file),{recursive:true,mode:0o700});
  const db = new DatabaseSync(file);
  let operations, resources, social, drafts, reading, profiles, ai, speech;
  try {
    if (existingDatabase) assertReaderDatabase(db);
    operations = initializeSchema(db);
    profiles = createProfiles(db);
    ai = createAi(db,ark);
    speech = createVoice(db,voice);
    drafts = createDrafts(db);
    reading = createReadingState(db);
    resources = createResources(db,id=>social.isResourceReferenced(id));
    social = createSocial(db,{shareableResource:resources.shareableResource});
  } catch (error) {
    db.close();
    throw error;
  }
  const page = readFileSync(new URL('./admin.html',import.meta.url),'utf8');
  const loginPage = readFileSync(new URL('./admin-login.html',import.meta.url),'utf8');
  const brandLogo = readFileSync(new URL('./brand-logo.png',import.meta.url));
  const adminSessions = createAdminSessions();
  const get = (sql,...args) => db.prepare(sql).get(...args);
  const run = (sql,...args) => db.prepare(sql).run(...args);
  const all = (sql,...args) => db.prepare(sql).all(...args);
  function tx(fn) {
    db.exec('BEGIN IMMEDIATE');
    try { const value = fn(); db.exec('COMMIT'); return value; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  function touch(userId,at) {
    run('UPDATE users SET active=max(active,?) WHERE id=?',at,userId);
  }
  function record(userId,action,event=randomUUID(),at=iso()) {
    const inserted = run('INSERT INTO usage_events(user_id,event,action,at) VALUES(?,?,?,?) ON CONFLICT(user_id,event) DO NOTHING',userId,event,action,at);
    if (inserted.changes) touch(userId,at);
  }
  function login(user) {
    const token = randomBytes(32).toString('hex'), expires = Date.now()+30*86400000;
    run('DELETE FROM sessions WHERE expires <= ?',Date.now());
    run('INSERT INTO sessions VALUES (?,?,?)',hash(token),user.id,expires);
    run('UPDATE users SET active=? WHERE id=?',iso(),user.id);
    return {id:user.id,name:user.name,token,expires};
  }
  function authenticated(req) {
    const token = (req.headers.authorization || '').match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    const row = token && get('SELECT u.id,u.name,u.enabled,s.expires FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?',hash(token),Date.now());
    if (!row && token && get('SELECT 1 FROM erased_sessions WHERE token=? AND expires>?', hash(token),Date.now()))
      throw issue(410,'账号已注销。');
    expect(row,401,'登录已失效，请重新登录。'); expect(row.enabled,403,'账号已停用。');
    return {...row,token};
  }
  function stats(days) {
    const cutoff = new Date(Date.now()-days*86400000).toISOString();
    const stat = {imports:0,exports:0,rows:[]};
    for (const {kind,code,n} of all('SELECT kind,code,count(*) n FROM metrics WHERE created>=? GROUP BY kind,code ORDER BY kind DESC,n DESC',cutoff)) {
      stat[kind==='import'?'imports':'exports'] += n;
      if (code!=='ok') stat.rows.push([kind==='import'?'导入':'导出',reasons[code],n]);
    }
    return stat;
  }
  function dashboard() {
    return {users:all("SELECT id,name AS account,CASE enabled WHEN 1 THEN '正常' ELSE '停用' END state,joined,active FROM users ORDER BY joined DESC"),
      reports:all('SELECT f.id,u.name AS account,f.category AS type,f.content,f.created AS date,f.state,f.note FROM feedback f JOIN users u ON u.id=f.user_id ORDER BY f.created DESC'),
      stats:{7:stats(7),30:stats(30)}};
  }
  const attempts = new Map();
  function rateLimit(key,max) {
    const now = Date.now(); let window = attempts.get(key);
    if (!window || window.ends <= now) { window = {ends:now+60000,n:0}; attempts.set(key,window); }
    if (++window.n > max) throw issue(429,'请求过于频繁，请稍后再试。');
  }
  const sweep = setInterval(() => {
    adminSessions.prune(Date.now());
    for (const [key,w] of attempts) if (w.ends <= Date.now()) attempts.delete(key);
    run('DELETE FROM erased_sessions WHERE expires<=?',Date.now());
    run('DELETE FROM metrics WHERE user_id IS NOT NULL AND created < ?',new Date(Date.now()-31*86400000).toISOString());
    run('DELETE FROM usage_events WHERE at < ?',new Date(Date.now()-31*86400000).toISOString());
    run('DELETE FROM sessions WHERE expires <= ?',Date.now());
    resources.sweep();
    operations.pruneFlows();
  },60000).unref();
  const server = http.createServer({requestTimeout:300000,headersTimeout:10000},async (req,res) => {
    try {
      const url = new URL(req.url,'http://localhost');
      const path = url.pathname, method = req.method, origin = req.headers.origin;
      if (path === '/' || path === '/admin' || path.startsWith('/admin/')) {
        if (method !== 'GET') expect(sameAdminOrigin(req),403,'管理请求来源无效。');
        const redirect = location => send(res,303,'',{Location:location});
        if (method==='GET' && path==='/') return redirect('/admin');
        if (method==='GET' && path==='/admin/logo.png') return send(res,200,brandLogo,{'Content-Type':'image/png'});
        const expiresAt = adminSessions.expiresAt(req);
        if (path === '/admin/login') {
          if (method === 'GET') return expiresAt ? redirect('/admin') : send(res,200,loginPage);
          expect(method === 'POST',405,'登录请求方式无效。');
          const body = await json(req);
          fields(body,['username','password']);
          const key = 'admin-login:'+req.socket.remoteAddress;
          const window = attempts.get(key);
          if (window?.ends > Date.now() && window.n >= 10) {
            res.setHeader('Retry-After',String(Math.ceil((window.ends-Date.now())/1000)));
            throw issue(429,'尝试次数过多，请稍后再登录。');
          }
          if (!equal(body.password,adminPassword) || body.username !== 'admin') {
            rateLimit(key,10);
            throw issue(401,'账号或密码有误。');
          }
          attempts.delete(key);
          return send(res,200,{ok:true},{'Set-Cookie':adminSessions.start(req)});
        }
        if (method==='GET' && ['/admin','/admin/'].includes(path)) return expiresAt ? send(res,200,page) : redirect('/admin/login');
        if (method==='POST' && path==='/admin/logout') {
          fields(await json(req),[]);
          return send(res,200,{ok:true},{'Set-Cookie':adminSessions.end(req)});
        }
        expect(expiresAt,401,'请重新登录运营后台。');
        if(method==='GET' && path==='/admin/catalog')return send(res,200,resources.catalog.list(url.searchParams));
        if(method==='GET' && path==='/admin/catalog/users')return send(res,200,resources.catalog.users(url.searchParams));
        if(method==='POST' && path==='/admin/catalog/import'){
          const result=await resources.upload(req,null,url.searchParams,()=>expect(adminSessions.expiresAt(req),401,'请重新登录运营后台。'));
          return send(res,200,result);
        }
        const catalogRoute=path.match(/^\/admin\/catalog\/([a-f0-9-]{36})\/(download|push)$/);
        if(catalogRoute && catalogRoute[2]==='download' && method==='GET')
          return await resources.download(res,catalogRoute[1],null,null,true,true);
        if(catalogRoute && catalogRoute[2]==='push' && method==='POST'){
          const body=await json(req);
          fields(body,body?.redeliver===undefined?['userId']:['userId','redeliver']);
          expect(adminSessions.expiresAt(req),401,'请重新登录运营后台。');
          return send(res,200,tx(()=>resources.catalog.push(catalogRoute[1],body.userId,body.redeliver)));
        }
        if(method==='GET' && path==='/admin/books') return send(res,200,await drafts.sizes(resources.list(url.searchParams,true)));
        const adminBook=path.match(/^\/admin\/books\/([a-f0-9-]{36})\/download$/);
        if(method==='GET' && adminBook && await drafts.download(res,adminBook[1])) return;
        if(method==='GET' && adminBook) return await resources.download(res,adminBook[1],null,social.canDownload,true);
        if (method==='GET' && path==='/admin/session') return send(res,200,{ok:true,expiresAt,expiresInMs:Math.max(0,expiresAt-Date.now())});
        if (method==='GET' && path === '/admin/data') return send(res,200,dashboard());
        if (method==='GET' && path === '/admin/operations') return send(res,200,operations.overview(url.searchParams.get('days') ?? '7'));
        const detail = path.match(/^\/admin\/operations\/users\/([a-f0-9-]{36})$/);
        if (method==='GET' && detail) return send(res,200,operations.detail(url.searchParams.get('days') ?? '7',detail[1]));
        const route = path.match(/^\/admin\/(users|feedback)\/([a-f0-9-]{36})$/);
        expect(method==='POST' && route,404,'管理接口不存在。');
        const body = await json(req), id = route[2];
        expect(adminSessions.expiresAt(req),401,'请重新登录运营后台。');
        if (route[1]==='users') {
          fields(body,['state']); expect(['正常','停用'].includes(body.state),400,'账号状态无效。');
          tx(() => {
            expect(run('UPDATE users SET enabled=? WHERE id=?',Number(body.state==='正常'),id).changes,404,'账号不存在。');
            if (body.state==='停用') run('DELETE FROM sessions WHERE user_id=?',id);
          });
        } else {
          fields(body,['state','note']); expect(feedbackStates.includes(body.state) && body.note.length<=300,400,'处理记录有误。');
          expect(run('UPDATE feedback SET state=?,note=? WHERE id=?',body.state,body.note,id).changes,404,'反馈不存在。');
        }
        return send(res,200,{ok:true});
      }
      if (origin) {
        const local = allowLocalAndroid && origin==='http://'+localAndroidHost && req.headers.host===localAndroidHost && loopback.has(req.socket.remoteAddress);
        expect(origin===appOrigin || local,403,'请求来源无效。');
        res.setHeader('Access-Control-Allow-Origin',origin); res.setHeader('Vary','Origin');
      }
      expect(path.startsWith('/api/'),404,'接口不存在。');
      if (method === 'OPTIONS') {
        res.writeHead(204,{'Access-Control-Allow-Headers':'Content-Type, Authorization, X-Book-Metadata','Access-Control-Allow-Methods':'GET, POST, OPTIONS'}); return res.end();
      }
      if (['/api/register','/api/login','/api/recover'].includes(path) && method==='POST') {
        rateLimit('accounts:'+req.socket.remoteAddress,45);
        const body = await json(req), reset = path==='/api/recover';
        fields(body,reset?['name','password','recovery']:['name','password']); validateAccount(body);
        const {name,password} = body;
        const row = get('SELECT * FROM users WHERE name=?',name);
        if (path==='/api/register') {
          expect(!row,409,'这个账号已经存在。');
          const recovery = randomBytes(8).toString('hex').toUpperCase().match(/.{4}/g).join('-');
          const salt = randomBytes(16).toString('hex'), id = randomUUID(), created = iso();
          const [pw,rc] = await Promise.all([proof(password,salt),proof(recovery,salt)]);
          const data = tx(() => {
            expect(run('INSERT INTO users(id,name,salt,password,recovery,joined,active) VALUES(?,?,?,?,?,?,?) ON CONFLICT(name) DO NOTHING',id,name,salt,pw,rc,created,created).changes,409,'这个账号已经存在。');
            return login({id,name});
          });
          return send(res,201,{...data,recovery});
        }
        if (reset) expect(body.recovery.length<=24,400,'恢复码格式有误。');
        const candidate = await proof(reset?body.recovery.trim().toUpperCase():password,row?.salt || 'unregistered-account');
        const checked = get('SELECT * FROM users WHERE name=?', name);
        expect(checked && equal(candidate,reset?checked.recovery:checked.password),401,reset?'请核对账号和恢复码。':'账号或密码有误。');
        expect(checked.enabled,403,'账号已停用。');
        if (!reset) return send(res,200,tx(() => {
          const result = login(checked);
          record(checked.id,'auth_login');
          return result;
        }));
        const updated = await proof(password,checked.salt);
        tx(() => {
          expect(run('UPDATE users SET password=? WHERE id=? AND enabled=1',updated,checked.id).changes,403,'账号已停用。');
          run('DELETE FROM sessions WHERE user_id=?',checked.id);
          record(checked.id,'auth_recover');
        });
        return send(res,200,{ok:true});
      }
      const session = authenticated(req);
      if (path==='/api/ai/voices' && method==='GET') return send(res,200,{voices:speech.voices});
      if (path==='/api/ai/text' || path==='/api/ai/image' || path==='/api/ai/speech') {
        expect(method==='POST',405,'请使用 POST 提交 AI 请求。');
        const body=await json(req,path==='/api/ai/text'?200*1024:8192);
        authenticated(req);
        if (res.destroyed) return;
        const disconnect=new AbortController();
        const abort=()=>disconnect.abort();
        res.once('close',abort);
        try {
          const output=path==='/api/ai/speech'
            ? await speech.speak(session.id,body,disconnect.signal)
            : await ai.generate(session.id,path.endsWith('image')?'image':'text',body,disconnect.signal);
          if (res.destroyed) return;
          authenticated(req);
          return send(res,200,output);
        } finally { res.off('close',abort); }
      }
      if(path==='/api/profile'){
        if(method==='GET') return send(res,200,profiles.get(session.id));
        expect(method==='POST',405,'资料请求方式无效。');
        rateLimit('profile-write:'+session.id,30);
        const body=await json(req,profileBodyLimit);
        authenticated(req);
        return send(res,200,tx(()=>profiles.save(session.id,body)));
      }
      const avatar=path.match(/^\/api\/profiles\/([a-f0-9-]{36})\/avatar$/);
      if(avatar && method==='GET'){
        const image=profiles.avatar(avatar[1],url.searchParams.get('v'));
        return send(res,200,image,{'Content-Type':'image/jpeg','Content-Length':image.length});
      }
      if(path==='/api/library/pushes' && method==='GET')return send(res,200,resources.personalShelf(session.id,url.searchParams,true));
      const dismiss=path.match(/^\/api\/library\/pushes\/([a-f0-9-]{36})\/dismiss$/);
      if(dismiss && method==='POST'){
        fields(await json(req),[]);
        authenticated(req);
        return send(res,200,resources.catalog.dismiss(session.id,dismiss[1]));
      }
      if(path==='/api/library' && method==='GET') return send(res,200,resources.personalShelf(session.id,url.searchParams));
      if(path==='/api/reading-state' && method==='POST'){
        rateLimit('reading-state:'+session.id,180);
        const body=await json(req,256*1024);
        authenticated(req);
        return send(res,200,reading.sync(session.id,body));
      }
      if(path==='/api/drafts' && method==='GET') return send(res,200,drafts.list(session.id));
      const draft=path.match(/^\/api\/drafts\/(wr-[a-zA-Z0-9-]{1,120})$/);
      if(draft && method==='GET'){
        const result=url.searchParams.has('chapter')
          ? drafts.history(session.id,draft[1],url.searchParams.get('chapter'),url.searchParams.get('version'))
          : drafts.load(session.id,draft[1]);
        return send(res,200,result);
      }
      if(draft && method==='POST'){
        rateLimit('drafts:'+session.id,180);
        const body=await json(req,32*1024*1024);
        authenticated(req);
        return send(res,200,drafts.save(session.id,draft[1],body));
      }

      if (path==='/api/account/delete' && method==='POST') {
        rateLimit('close-account:'+session.id,8);
        const body=await json(req);
        fields(body,['name','password']);
        validateAccount(body);
        expect(body.name===session.name,400,'账号名称与当前登录账号不一致。');
        const row=get('SELECT salt,password FROM users WHERE id=?',session.id);
        expect(row,401,'登录已失效，请重新登录。');
        const secret=await proof(body.password,row.salt);
        tx(()=>{
          authenticated(req);
          const latest=get('SELECT password FROM users WHERE id=?',session.id);
          expect(latest && equal(secret,latest.password),403,'当前密码不正确。');
          const id=session.id;
          // Devices that miss the acknowledgement can still clear their own cached books.
          run('INSERT INTO erased_sessions SELECT token,expires FROM sessions WHERE user_id=?',id);
          run('DELETE FROM social_messages WHERE connection_id IN (SELECT id FROM social_connections WHERE low_user=? OR high_user=?)',id,id);
          run('DELETE FROM social_connections WHERE low_user=? OR high_user=?',id,id);
          resources.eraseOwner(id);
          ai.eraseOwner(id);
          speech.eraseOwner(id);
          for (const table of ['sessions','feedback','metrics','usage_events'])
            run('DELETE FROM '+table+' WHERE user_id=?',id);
          run('DELETE FROM users WHERE id=?',id);
        });
        return send(res,200,{ok:true});
      }
      if(path==='/api/resources' && method==='POST') {
        rateLimit('uploads:'+session.id,120);
        let metadata=url.searchParams;
        const envelope=req.headers['x-book-metadata'];
        if (envelope !== undefined) {
          expect(typeof envelope==='string' && envelope.length<=10000,400,'文件信息过长。');
          try {
            const value=JSON.parse(Buffer.from(envelope,'base64').toString('utf8'));
            expect(value && value.constructor===Object &&
              Object.values(value).every(v=>typeof v==='string'||typeof v==='number'),400,'文件信息无效。');
            metadata=new URLSearchParams(value);
          } catch { throw issue(400,'文件信息无效。'); }
        }
        const resource=await resources.upload(req,session.id,metadata,()=>authenticated(req));
        return send(res,200,{resource});
      }
      const prepareShare=path.match(/^\/api\/resources\/([a-f0-9-]{36})\/prepare-share$/);
      if(method==='POST' && prepareShare) {
        rateLimit('prepare-share:'+session.id,120);
        fields(await json(req),[]);
        authenticated(req);
        return send(res,200,{resource:resources.prepareShare(session.id,prepareShare[1])});
      }
      const cover=path.match(/^\/api\/resources\/([a-f0-9-]{36})\/cover$/);
      if(method==='GET' && cover) {
        rateLimit('book-cover:'+session.id,120);
        return send(res,200,resources.cover(cover[1],session.id,social.canDownload));
      }
      const download=path.match(/^\/api\/resources\/([a-f0-9-]{36})\/download$/);
      if(method==='GET' && download) return await resources.download(res,download[1],session.id,social.canDownload);
      if(path.startsWith('/api/social/')) {
        const search=path==='/api/social/search', invite=path==='/api/social/requests' && method==='POST';
        const posting=method==='POST' && path.endsWith('/messages');
        const group=search?'search':invite?'invite':posting?'messages':'social';
        rateLimit(group+':'+session.id,search?30:invite?12:posting?90:240);
        const body=method==='POST'?await json(req,16384):undefined;
        if(method==='POST') authenticated(req);
        return send(res,200,social.handle(method,url,session.id,body));
      }
      if (path==='/api/session' && method==='GET') {
        run('UPDATE users SET active=? WHERE id=?',iso(),session.id);
        return send(res,200,{id:session.id,name:session.name,expires:session.expires});
      }
      expect(method==='POST' && ['/api/logout','/api/feedback','/api/metrics','/api/usage','/api/flows'].includes(path),404,'接口不存在。');
      rateLimit((path==='/api/flows'?'flows:':path==='/api/usage'?'usage:':'events:')+session.id,180);
      const body = await json(req);
      // The body may have arrived after an administrator disabled the account.
      authenticated(req);
      if (path==='/api/logout') {
        fields(body,[]);
        tx(() => {
          run('DELETE FROM sessions WHERE token=?',hash(session.token));
          record(session.id,'auth_logout');
        });
      } else if (path==='/api/flows') {
        operations.recordFlow(session.id,body);
      } else if (path==='/api/usage') {
        fields(body,['event','action','at']);
        const at = checkedUsage(body);
        tx(() => record(session.id,body.action,body.event,at));
      } else if (path==='/api/feedback') {
        fields(body,['event','category','content']);
        expect(/^[0-9a-f]{32}$/.test(body.event) && ['使用问题','功能建议','其他'].includes(body.category) && body.content.trim() && body.content.length<=500,400,'反馈内容或类型有误。');
        tx(() => {
          const at = iso();
          const result = run('INSERT INTO feedback(id,user_id,event,category,content,created) VALUES(?,?,?,?,?,?) ON CONFLICT(user_id,event) DO NOTHING',randomUUID(),session.id,body.event,body.category,body.content.trim(),at);
          if (result.changes) touch(session.id,at);
        });
      } else {
        fields(body,['event','kind','code']);
        expect(/^[0-9a-f]{32}$/.test(body.event) && ['import','export'].includes(body.kind) && (body.code==='ok' || Object.hasOwn(reasons,body.code)),400,'任务分类无效。');
        tx(() => {
          const at = iso();
          const result = run(`INSERT INTO metrics(user_id,event,kind,code,created)
            SELECT ?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM metrics WHERE user_id IS NULL AND event=?)
            ON CONFLICT DO NOTHING`,session.id,body.event,body.kind,body.code,at,body.event);
          if (result.changes) touch(session.id,at);
        });
      }
      return send(res,200,{ok:true});
    } catch (err) {
      if (!err.status) console.error('Service error:',err.name,err.code || '');
      if (!res.headersSent) send(res,err.status || 500,{error:err.status ? err.message : '服务暂时无法处理请求。'});
    }
  });
  server.on('close',() => {clearInterval(sweep);db.close();});
  return server;
}
async function start() {
  const file = productionDatabasePath();
  if (process.argv[2] === '--init-db' && process.argv.length === 3) {
    checkLegacyDatabase();
    publishDatabase(file,tempFile=>{
      const db = new DatabaseSync(tempFile);
      try { initializeSchema(db); } finally { db.close(); }
    });
    console.log('正式数据库已创建：'+file);
    return;
  }
  if (process.argv[2] === '--prepare-legacy-exports' && process.argv.length === 3) {
    requireExistingDatabase(file);
    const db = new DatabaseSync(file);
    try {
      assertReaderDatabase(db);
      const count=await createDrafts(db).prepareLegacyExports();
      console.log('已补齐 '+count+' 部书稿的 EPUB，在架书稿均可供旧版下载。');
    } finally { db.close(); }
    return;
  }
  if (process.argv.length > 2) throw new Error('用法：node server.mjs [--init-db | --prepare-legacy-exports]');
  const host = process.env.HOST || '127.0.0.1', port = Number(process.env.PORT || 8787);
  const password = process.env.ADMIN_PASSWORD || randomBytes(18).toString('base64url');
  const service = createService({file,adminPassword:password,allowLocalAndroid:process.env.LOCAL_ANDROID==='1',existingDatabase:true});
  service.listen(port,host,() => {
    console.log('正式数据库：'+file);
    console.log('运营后台 http://'+host+':'+service.address().port+'/admin');
    if (!process.env.ADMIN_PASSWORD) console.log('本次运行的管理员账号为 admin，随机密码为 '+password);
  });
  process.once('SIGTERM',()=>service.close());
  process.once('SIGINT',()=>service.close());
}
if (isMainModule(import.meta.url)) {
  try { await start(); }
  catch (error) {
    const action=process.argv[2]==='--prepare-legacy-exports'?'书稿降级准备失败':'后台启动失败';
    console.error(action+'：'+error.message); process.exitCode = 1;
  }
}
