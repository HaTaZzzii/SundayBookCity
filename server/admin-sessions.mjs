import { createHash, randomBytes } from 'node:crypto';

const cookieName = 'weekend_admin';
const lifetimeSeconds = 8 * 60 * 60;
const localHost = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i;
const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function secureTransport(req) {
  // Public deployments preserve the external Host at the HTTPS reverse proxy.
  // Only a direct loopback connection can use the local HTTP exception.
  return Boolean(req.socket.encrypted) ||
    !loopback.has(req.socket.remoteAddress) || !localHost.test(req.headers.host || '') ||
    req.headers['x-forwarded-proto'] === 'https';
}

export function sameAdminOrigin(req) {
  if (['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])) return false;
  if (req.headers.origin === undefined) return true;
  const protocol = secureTransport(req) ? 'https:' : 'http:';
  return req.headers.origin === protocol + '//' + req.headers.host;
}

function cookie(req, token, seconds) {
  return cookieName + '=' + token + '; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=' +
    seconds + (secureTransport(req) ? '; Secure' : '');
}

function requestKey(req) {
  const value = (req.headers.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith(cookieName + '='));
  const token = value?.slice(cookieName.length + 1);
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return undefined;
  return digest(token);
}

function digest(token) {
  return createHash('sha256').update(token).digest('hex');
}

export function createAdminSessions() {
  const sessions = new Map();
  return {
    expiresAt(req) {
      const expires = sessions.get(requestKey(req))?.expires;
      return expires > Date.now() ? expires : 0;
    },
    identity(req) {
      return sessions.get(requestKey(req))?.name;
    },
    revoke(name) {
      for(const [key,session] of sessions) if(session.name===name)sessions.delete(key);
    },
    list(name,req){
      return Array.from(sessions).filter(([,s])=>s.name===name && s.expires>Date.now())
        .map(([key,s])=>({id:s.id,expires:s.expires,device:s.device,current:key===requestKey(req)}));
    },
    revokeOthers(name,req){
      for(const [key,s] of sessions)if(s.name===name && key!==requestKey(req))sessions.delete(key);
    },
    remove(name,id,req){
      for(const [key,s] of sessions)if(s.name===name && s.id===id && key!==requestKey(req))return sessions.delete(key);
      return false;
    },
    start(req,name='admin') {
      sessions.delete(requestKey(req));
      const token = randomBytes(32).toString('hex');
      sessions.set(digest(token), {name,id:randomBytes(12).toString('hex'),device:(req.headers['user-agent']||'未知设备').slice(0,120),expires:Date.now() + lifetimeSeconds * 1000});
      return cookie(req, token, lifetimeSeconds);
    },
    end(req) {
      sessions.delete(requestKey(req));
      return cookie(req, '', 0);
    },
    prune(now) {
      for (const [key, session] of sessions) if (session.expires <= now) sessions.delete(key);
    },
  };
}
