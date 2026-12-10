import { randomUUID } from 'node:crypto';

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const prefix = '/api/social/';
const pageSize = 50;
const requestLifetime = 7 * 24 * 60 * 60 * 1000;
function expiredRequest(row,now=Date.now()) {
  return row?.status==='pending' && Date.parse(row.created)+requestLifetime<=now;
}

function requireValue(condition, status, message) {
  if (!condition) throw Object.assign(new Error(message), { status });
}

function checkBody(body, keys) {
  requireValue(body && typeof body === 'object' && !Array.isArray(body) &&
    Object.keys(body).every(key => keys.includes(key)), 400, '请求字段有误。');
}

function cursor(search, name) {
  if (!search.has(name)) return null;
  const value = search.get(name);
  requireValue(/^\d{1,16}$/.test(value) && Number.isSafeInteger(Number(value)), 400, '消息页码无效。');
  return Number(value);
}

function message(row) {
  return {
    id: row.message_id, senderId: row.sender_id, clientId: row.client_id,
    text: row.body, resource: row.resource_json ? JSON.parse(row.resource_json) : null,
    created: row.sent_at
  };
}

export function createSocial(db, {shareableResource}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS social_blocks(
      owner TEXT REFERENCES users(id) ON DELETE CASCADE,peer TEXT REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY(owner,peer));
    CREATE TABLE IF NOT EXISTS social_connections (
      id TEXT PRIMARY KEY,
      low_user TEXT NOT NULL REFERENCES users(id), high_user TEXT NOT NULL REFERENCES users(id),
      requester TEXT NOT NULL REFERENCES users(id),
      status TEXT NOT NULL CHECK(status IN ('pending','friend','declined','removed')),
      created TEXT NOT NULL, low_read INTEGER NOT NULL DEFAULT 0, high_read INTEGER NOT NULL DEFAULT 0,
      CHECK(low_user < high_user AND requester IN (low_user, high_user))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS social_active_pair ON social_connections(low_user, high_user)
      WHERE status IN ('pending','friend');
    CREATE INDEX IF NOT EXISTS social_low ON social_connections(low_user, status);
    CREATE INDEX IF NOT EXISTS social_high ON social_connections(high_user, status);
    CREATE TABLE IF NOT EXISTS social_messages (
      message_id INTEGER PRIMARY KEY AUTOINCREMENT,
      connection_id TEXT NOT NULL REFERENCES social_connections(id), sender_id TEXT NOT NULL REFERENCES users(id),
      client_id TEXT NOT NULL, body TEXT NOT NULL, resource_id TEXT, resource_json TEXT, sent_at TEXT NOT NULL,
      UNIQUE(sender_id,client_id)
    );
    CREATE INDEX IF NOT EXISTS social_chat_messages ON social_messages(connection_id,message_id);
    CREATE TABLE IF NOT EXISTS share_holds(message INTEGER PRIMARY KEY REFERENCES social_messages(message_id) ON DELETE CASCADE,until INTEGER NOT NULL,reason TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS social_shared_files ON social_messages(resource_id,connection_id) WHERE resource_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS shared_book_receipts(
      message_id INTEGER PRIMARY KEY REFERENCES social_messages(message_id) ON DELETE CASCADE,
      recipient TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sent_at TEXT NOT NULL, shelved INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS shared_book_period ON shared_book_receipts(sent_at);
  `);

  const statements = new Map();
  function query(sql) {
    if (!statements.has(sql)) statements.set(sql, db.prepare(sql));
    return statements.get(sql);
  }
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); db.exec('COMMIT'); return result; }
    catch (err) { db.exec('ROLLBACK'); throw err; }
  }
  function enabled(id) {
    return query('SELECT id,name FROM users WHERE id=? AND enabled=1').get(id);
  }
  function connection(me, peer) {
    const low = me < peer ? me : peer, high = me < peer ? peer : me;
    return query("SELECT * FROM social_connections WHERE low_user=? AND high_user=? AND status IN ('pending','friend')").get(low,high);
  }
  function conversation(me,peer) {
    const link = connection(me,peer);
    requireValue(link?.status === 'friend' && enabled(peer), 403, '请先成为好友再打开对话。');
    return link;
  }
  function findUser(me, account) {
    const name = String(account ?? '').trim().toLowerCase();
    requireValue(/^[a-z0-9_]{4,24}$/.test(name), 400, '请输入完整账号（4 至 24 位字母、数字或下划线）。');
    const user = query('SELECT id,name,displayName,avatarVersion FROM reader_directory WHERE name=? AND enabled=1').get(name);
    if (!user) return {user:null};
    const link = connection(me,user.id);
    let relation = 'none';
    if (user.id === me) relation = 'self';
    else if (expiredRequest(link)) return {user:{...user,relation:'none',expired:true,requestId:null}};
    else if (link?.status === 'friend') relation = 'friend';
    else if (link) relation = link.requester === me ? 'outgoing' : 'incoming';
    return {user:{...user,relation,requestId:link?.status === 'pending' ? link.id : null}};
  }
  function listFriends(me) {
    const rows = query(`SELECT c.id AS request_id,c.created,c.status,c.requester,u.id,u.name,u.displayName,u.avatarVersion,m.*,
        (SELECT COUNT(*) FROM social_messages unread
         WHERE unread.connection_id=c.id AND unread.message_id > CASE WHEN c.low_user=? THEN c.low_read ELSE c.high_read END
           AND unread.sender_id != ?) AS unread
      FROM social_connections c JOIN reader_directory u ON u.id=CASE WHEN c.low_user=? THEN c.high_user ELSE c.low_user END
      LEFT JOIN social_messages m ON m.message_id=(SELECT MAX(message_id) FROM social_messages WHERE connection_id=c.id)
      WHERE (c.low_user=? OR c.high_user=?) AND c.status IN ('pending','friend') AND u.enabled=1
      ORDER BY m.message_id DESC,c.created DESC,u.name`).all(me,me,me,me,me);
    const friends=[], incoming=[], outgoing=[], expired=[], now=Date.now();
    for (const row of rows) {
      const reader = {id:row.id,name:row.name,displayName:row.displayName,avatarVersion:row.avatarVersion};
      if (row.status === 'friend') {
        friends.push({...reader,lastMessage:row.message_id ? message(row) : null,unread:row.unread});
      } else if (expiredRequest(row,now)) {
        expired.push(reader);
      } else {
        const list = row.requester === me ? outgoing : incoming;
        list.push({...reader,requestId:row.request_id});
      }
    }
    const blocked=query('SELECT d.id,d.name,d.displayName FROM reader_directory d JOIN social_blocks b ON d.id=b.peer WHERE b.owner=? ORDER BY d.name').all(me);
    return blocked.length?{friends,incoming,outgoing,expired,blocked}:{friends,incoming,outgoing,expired};
  }
  function requestFriend(me, body) {
    checkBody(body,['userId']);
    const peer = body.userId;
    requireValue(typeof peer === 'string' && uuid.test(peer) && peer !== me, 400, '请选择其他用户。');
    return transaction(() => {
      requireValue(enabled(peer),404,'未找到此账号。');
      requireValue(!query('SELECT 1 FROM social_blocks WHERE (owner=? AND peer=?) OR (owner=? AND peer=?)').get(me,peer,peer,me),403,'当前无法添加该好友。');
      // Opposing requests leave the first invitation pending for explicit acceptance.
      // Retire an expired invitation atomically. A stale approval cannot accept its replacement.
      const link=connection(me,peer);
      if (expiredRequest(link)) query("UPDATE social_connections SET status='removed' WHERE id=?").run(link.id);
      else if (link) return {ok:true};
      query(`INSERT INTO social_connections(id,low_user,high_user,requester,status,created)
          VALUES(?,?,?,?,'pending',?)`).run(randomUUID(), ...[me,peer].sort(), me, new Date().toISOString());
      return {ok:true};
    });
  }
  function respond(me, id, action) {
    return transaction(() => {
      const row=query('SELECT * FROM social_connections WHERE id=? AND (low_user=? OR high_user=?) AND requester != ?').get(id,me,me,me);
      requireValue(row && enabled(row.requester),404,'好友申请不存在。');
      requireValue(!expiredRequest(row),409,'好友申请已过期，请重新申请。');
      const next = action === 'accept' ? 'friend' : 'declined';
      requireValue(row.status === 'pending' || row.status === next,409,'这条好友申请已处理。');
      if (row.status === 'pending') query('UPDATE social_connections SET status=? WHERE id=?').run(next,id);
      return {ok:true};
    });
  }
  function removeFriend(me,peer) {
    return transaction(() => {
      const link=connection(me,peer);
      if (link?.status === 'friend') query("UPDATE social_connections SET status='removed' WHERE id=?").run(link.id);
      return {ok:true};
    });
  }
  function history(me,peer,search) {
    const chat=conversation(me,peer), before=cursor(search,'before'), after=cursor(search,'after');
    requireValue(before === null || after === null,400,'一次只能选择一个翻页方向。');
    const rows=after !== null
      ? query('SELECT * FROM social_messages WHERE connection_id=? AND message_id>? ORDER BY message_id LIMIT ?').all(chat.id,after,pageSize+1)
      : query('SELECT * FROM social_messages WHERE connection_id=? AND message_id<? ORDER BY message_id DESC LIMIT ?').all(chat.id,before ?? Number.MAX_SAFE_INTEGER,pageSize+1);
    const hasMore=rows.length > pageSize;
    if (hasMore) rows.pop();
    if (after === null) rows.reverse();
    const profile=query('SELECT id,name,displayName,avatarVersion FROM reader_directory WHERE id=?').get(peer);
    return {messages:rows.map(message),hasMore,peer:{...profile}};
  }
  function postMessage(me,peer,body) {
    checkBody(body,['clientId','text','resourceId']);
    const {clientId,text='',resourceId=null} = body;
    requireValue(typeof clientId === 'string' && uuid.test(clientId),400,'消息标识无效。');
    requireValue(typeof text === 'string' && [...text].length <= 2000 &&
      (resourceId === null || (typeof resourceId === 'string' && uuid.test(resourceId))) &&
      (text.trim() || resourceId),400,'请输入 1 至 2000 字的消息或选择文件。');
    return transaction(() => {
      const chat=conversation(me,peer);
      const sent=query('SELECT * FROM social_messages WHERE sender_id=? AND client_id=?').get(me,clientId);
      if (sent) {
        requireValue(sent.connection_id===chat.id && sent.resource_id===resourceId && sent.body===text,409,'消息标识已用于另一条消息。');
        return {message:message(sent)};
      }
      let resource=null;
      if (resourceId) {
        const item=shareableResource(me,resourceId);
        requireValue(item && item.id===resourceId,404,'该文件尚未上传或无法分享。');
        resource=Object.fromEntries(['id','kind','title','author','filename','format','size','revision'].map(key=>[key,item[key]]));
      }
      const sentAt=new Date().toISOString();
      const inserted=query(`INSERT INTO social_messages(connection_id,sender_id,client_id,body,resource_id,resource_json,sent_at)
        VALUES(?,?,?,?,?,?,?) RETURNING *`).get(chat.id,me,clientId,text,resourceId,resource && JSON.stringify(resource),sentAt);
      if (resource && ((resource.format==='txt' && resource.size<=16*1024*1024) ||
          (resource.format==='epub' && resource.size<=48*1024*1024))) {
        query('INSERT INTO shared_book_receipts(message_id,recipient,sent_at) VALUES(?,?,?)').run(inserted.message_id,peer,sentAt);
      }
      return {message:message(inserted)};
    });
  }
  function markRead(me,peer,body) {
    checkBody(body,['through']);
    requireValue(Number.isSafeInteger(body.through) && body.through>0,400,'已读位置无效。');
    return transaction(() => {
      const chat=conversation(me,peer);
      requireValue(query('SELECT 1 FROM social_messages WHERE connection_id=? AND message_id=?').get(chat.id,body.through),400,'消息未出现在此对话中。');
      const column = chat.low_user===me ? 'low_read' : 'high_read';
      query(`UPDATE social_connections SET ${column}=max(${column},?) WHERE id=?`).run(body.through,chat.id);
      return {ok:true};
    });
  }
  function canDownload(userId,resourceId) {
    return !!query(`SELECT 1 FROM social_messages m JOIN social_connections c ON c.id=m.connection_id
      JOIN users sender ON sender.id=m.sender_id JOIN users recipient ON recipient.id=?
      WHERE m.resource_id=? AND NOT EXISTS(SELECT 1 FROM share_holds h WHERE h.message=m.message_id AND h.until>unixepoch('subsec')*1000) AND c.status='friend' AND recipient.id IN (c.low_user,c.high_user)
      AND m.sender_id<>recipient.id AND sender.enabled=1 AND recipient.enabled=1 LIMIT 1`).get(userId,resourceId);
  }
  function isResourceReferenced(resourceId) {
    return !!query(`SELECT 1 FROM social_messages m JOIN social_connections c ON c.id=m.connection_id
      WHERE m.resource_id=? AND c.status='friend' LIMIT 1`).get(resourceId);
  }
  function handle(method,url,userId,body) {
    requireValue(url.pathname.startsWith(prefix),404,'好友接口不存在。');
    const [route,id,action,...rest]=url.pathname.slice(prefix.length).split('/');
    requireValue(!rest.length,404,'好友接口不存在。');
    if (method==='GET' && route==='search' && id===undefined) return findUser(userId,url.searchParams.get('account'));
    if (method==='GET' && route==='friends' && id===undefined) return listFriends(userId);
    if (method==='POST' && route==='requests' && id===undefined) return requestFriend(userId,body);
    requireValue(id && uuid.test(id),404,'好友接口不存在。');
    if (method==='POST' && route==='requests' && ['accept','decline'].includes(action)) {
      checkBody(body,[]);
      return respond(userId,id,action);
    }
    if(method==='POST' && route==='friends' && ['block','unblock'].includes(action)){
      checkBody(body,[]);
      if(action==='unblock'){
        query('DELETE FROM social_blocks WHERE owner=? AND peer=?').run(userId,id);
        return {ok:true};
      }
      return transaction(()=>{
        requireValue(id!==userId && enabled(id),404,'未找到该账号。');
        query('INSERT OR IGNORE INTO social_blocks VALUES(?,?)').run(userId,id);
        const link=connection(userId,id);
        if(link)query("UPDATE social_connections SET status='removed' WHERE id=?").run(link.id);
        return {ok:true};
      });
    }
    if (method==='POST' && route==='friends' && action==='remove') {
      checkBody(body,[]);
      return removeFriend(userId,id);
    }
    if (route==='chats' && action==='messages') {
      if (method==='GET') return history(userId,id,url.searchParams);
      if (method==='POST') return postMessage(userId,id,body);
    }
    if (method==='POST' && route==='chats' && action==='read') return markRead(userId,id,body);
    requireValue(false,404,'好友接口不存在。');
  }
  return {handle,canDownload,isResourceReferenced};
}
