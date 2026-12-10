import {randomBytes,createHash,createHmac,createCipheriv,createDecipheriv,scryptSync,timingSafeEqual} from 'node:crypto';

function base32(bytes){
  const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits=0,buffer=0,text='';
  for(const byte of bytes){
    buffer=(buffer<<8)|byte;
    bits+=8;
    while(bits>=5){bits-=5;text+=alphabet[(buffer>>>bits)&31];}
  }
  if(bits)text+=alphabet[(buffer<<(5-bits))&31];
  return text;
}

export function totp(secret,step){
  const counter=Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest=createHmac('sha1',secret).update(counter).digest();
  return String((digest.readUInt32BE(digest[19]&15)&0x7fffffff)%1000000).padStart(6,'0');
}

export function createMfa(db,master){
  db.exec('CREATE TABLE IF NOT EXISTS admin_mfa(name TEXT PRIMARY KEY,secret TEXT NOT NULL,last_step INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS admin_recovery(name TEXT NOT NULL REFERENCES admin_mfa(name) ON DELETE CASCADE,proof TEXT NOT NULL,PRIMARY KEY(name,proof))');
  const key=scryptSync(master,'weekend-reader admin authenticator v1',32);
  const pending=new Map();
  const proof=(name,code)=>createHash('sha256').update(name+'|'+code).digest('hex');
  const lookup=name=>db.prepare('SELECT * FROM admin_mfa WHERE name=?').get(name);
  function stepFor(secret,code,last){
    if(!/^\d{6}$/.test(code))return;
    const now=Math.floor(Date.now()/30000);
    for(const step of [now,now-1,now+1]){
      if(step>last && timingSafeEqual(Buffer.from(totp(secret,step)),Buffer.from(code)))return step;
    }
  }
  function seal(name,secret){
    const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(Buffer.from(name));
    return Buffer.concat([iv,cipher.update(secret),cipher.final(),cipher.getAuthTag()]).toString('base64');
  }
  function open(name,sealed){
    const bytes=Buffer.from(sealed,'base64'),decipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));
    decipher.setAAD(Buffer.from(name));decipher.setAuthTag(bytes.subarray(-16));
    return Buffer.concat([decipher.update(bytes.subarray(12,-16)),decipher.final()]);
  }
  return {
    enabled:name=>!!lookup(name),
    begin(name){
      if(lookup(name))return;
      const secret=randomBytes(20);
      pending.set(name,{secret,expires:Date.now()+300000});
      return base32(secret);
    },
    confirm(name,code){
      const setup=pending.get(name);
      if(!setup || setup.expires<=Date.now() || lookup(name))return;
      const step=stepFor(setup.secret,code,-1);
      if(step===undefined)return;
      db.prepare('INSERT INTO admin_mfa VALUES(?,?,?)').run(name,seal(name,setup.secret),step);
      const codes=Array.from({length:8},()=>randomBytes(8).toString('hex'));
      for(const recovery of codes)db.prepare('INSERT INTO admin_recovery VALUES(?,?)').run(name,proof(name,recovery));
      pending.delete(name);
      return codes;
    },
    verify(name,code=''){
      const record=lookup(name);
      if(!record)return true;
      if(/^[a-f0-9]{16}$/.test(code))return !!db.prepare('DELETE FROM admin_recovery WHERE name=? AND proof=?').run(name,proof(name,code)).changes;
      if(!/^\d{6}$/.test(code))return false;
      let secret;try{secret=open(name,record.secret);}catch{return false;}
      const step=stepFor(secret,code,record.last_step);
      return step!==undefined && !!db.prepare('UPDATE admin_mfa SET last_step=? WHERE name=? AND last_step<?').run(step,name,step).changes;
    },
    clear(name){pending.delete(name);db.prepare('DELETE FROM admin_mfa WHERE name=?').run(name);}
  };
}
