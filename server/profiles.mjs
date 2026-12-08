import { createHash } from 'node:crypto';

const imagePrefix = 'data:image/jpeg;base64,';
const maxAvatarBytes = 64 * 1024;
export const profileBodyLimit = 4 * Math.ceil(maxAvatarBytes / 3) + 1024;

function requireValue(condition, status, message) {
  if (!condition) throw Object.assign(new Error(message), {status});
}

function checkedName(value) {
  requireValue(typeof value === 'string' && !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(value),
    400, '展示名称包含无效字符。');
  const name = value.trim().normalize('NFC');
  requireValue([...name].length <= 24 && /[^\s\p{Default_Ignorable_Code_Point}]/u.test(name),
    400, '请输入 1 至 24 个字符的展示名称。');
  return name;
}

// The Android photo picker exports a bounded square JPEG. Inspect the frame
// before accepting it so that a tiny upload cannot claim a huge decoded bitmap.
function isAvatarFrame(bytes) {
  if (bytes.length < 12 || bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length-2) !== 0xffd9) return false;
  let frame = false, offset = 2;
  while (offset + 4 < bytes.length && bytes[offset++] === 0xff) {
    while (offset < bytes.length && bytes[offset] === 0xff) offset++;
    if (offset + 3 > bytes.length) return false;
    const marker = bytes[offset++], length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length-2) return false;
    if (marker === 0xc0 || marker === 0xc2) {
      if (frame || length < 11 || bytes[offset+2] !== 8) return false;
      const height = bytes.readUInt16BE(offset+3), width = bytes.readUInt16BE(offset+5);
      const components = bytes[offset+7];
      if (width < 1 || width > 256 || height !== width || ![1,3].includes(components) || length !== 8+3*components) return false;
      frame = true;
    }
    if (marker === 0xda) return frame && length >= 8 && offset + length < bytes.length-2;
    offset += length;
  }
  return false;
}

function checkedAvatar(value) {
  if (value === null) return null;
  requireValue(typeof value === 'string' && value.startsWith(imagePrefix),400,'请选择 JPEG 头像。');
  const encoded = value.slice(imagePrefix.length);
  requireValue(encoded.length <= 4*Math.ceil(maxAvatarBytes/3),413,'头像超过 64 KiB。');
  const bytes = Buffer.from(encoded,'base64');
  requireValue(bytes.length <= maxAvatarBytes,413,'头像超过 64 KiB。');
  requireValue(bytes.toString('base64') === encoded && isAvatarFrame(bytes),400,'头像无效，请从相册重新选择。');
  return bytes;
}

export function createProfiles(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS reader_profiles (
      owner TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      display_name TEXT, avatar_version TEXT, avatar BLOB
    );
    CREATE VIEW IF NOT EXISTS reader_directory AS
      SELECT u.id,u.name,u.enabled,coalesce(p.display_name,u.name) AS displayName,
        coalesce(p.avatar_version,'') AS avatarVersion
      FROM users u LEFT JOIN reader_profiles p ON p.owner=u.id;`);
  const lookup = db.prepare('SELECT id,name,displayName,avatarVersion FROM reader_directory WHERE id=? AND enabled=1');
  const setName = db.prepare('INSERT INTO reader_profiles(owner,display_name) VALUES(?,?) ON CONFLICT(owner) DO UPDATE SET display_name=excluded.display_name');
  const setAvatar = db.prepare('INSERT INTO reader_profiles(owner,avatar_version,avatar) VALUES(?,?,?) ON CONFLICT(owner) DO UPDATE SET avatar_version=excluded.avatar_version,avatar=excluded.avatar');
  const getAvatar = db.prepare(`SELECT p.avatar FROM reader_profiles p JOIN users u ON u.id=p.owner
    WHERE p.owner=? AND p.avatar_version=? AND u.enabled=1`);
  return {
    get(owner) { return lookup.get(owner); },
    // The caller wraps the entire patch in one transaction. Omitted fields
    // remain untouched when another device has just changed them.
    save(owner,body) {
      requireValue(body && typeof body==='object' && !Array.isArray(body),400,'资料字段有误。');
      const keys = Object.keys(body);
      requireValue(keys.length && keys.every(key=>key==='displayName'||key==='avatar'),400,'资料字段有误。');
      if (Object.hasOwn(body,'displayName')) setName.run(owner,checkedName(body.displayName));
      if (Object.hasOwn(body,'avatar')) {
        const bytes=checkedAvatar(body.avatar);
        setAvatar.run(owner,bytes && createHash('sha256').update(bytes).digest('hex'),bytes);
      }
      return lookup.get(owner);
    },
    avatar(owner,version) {
      const result = typeof version==='string' && /^[a-f0-9]{64}$/.test(version) && getAvatar.get(owner,version);
      requireValue(result,404,'头像不存在或已经更新。');
      return Buffer.from(result.avatar);
    }
  };
}
