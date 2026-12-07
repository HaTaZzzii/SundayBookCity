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
      const expires = sessions.get(requestKey(req));
      return expires > Date.now() ? expires : 0;
    },
    start(req) {
      sessions.delete(requestKey(req));
      const token = randomBytes(32).toString('hex');
      sessions.set(digest(token), Date.now() + lifetimeSeconds * 1000);
      return cookie(req, token, lifetimeSeconds);
    },
    end(req) {
      sessions.delete(requestKey(req));
      return cookie(req, '', 0);
    },
    prune(now) {
      for (const [key, expires] of sessions) if (expires <= now) sessions.delete(key);
    },
  };
}
