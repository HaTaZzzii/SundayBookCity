import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createMfa,totp} from './admin-mfa.mjs';

function decode(text){
  const bits=[...text].map(c=>'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5,'0')).join('');
  return Buffer.from(bits.match(/[01]{8}/g).map(v=>parseInt(v,2)));
}
test('动态码互通、绑定验证、禁止重放及单次恢复',()=>{
  assert.equal(totp(Buffer.from('12345678901234567890'),1),'287082');
  const db=new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON');
  try{
    const mfa=createMfa(db,'test-only-in-memory');
    const secret=decode(mfa.begin('admin'));
    assert.equal(mfa.confirm('other','123456'),undefined);
    const step=Math.floor(Date.now()/30000),code=totp(secret,step);
    const recovery=mfa.confirm('admin',code);
    assert.equal(recovery.length,8);assert.equal(mfa.begin('admin'),undefined);
    assert.equal(mfa.verify('admin',code),false);
    const next=totp(secret,step+1);
    assert.equal(mfa.verify('admin',next),true);assert.equal(mfa.verify('admin',next),false);
    const restarted=createMfa(db,'rotated-password');
    assert.equal(restarted.verify('admin',recovery[0]),true);
    assert.equal(restarted.verify('admin',recovery[0]),false);
    restarted.clear('admin');assert.equal(restarted.enabled('admin'),false);
    assert.equal(db.prepare('SELECT count(*) n FROM admin_recovery').get().n,0);
  }finally{db.close();}
});
