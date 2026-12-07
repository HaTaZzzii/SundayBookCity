import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const command = fileURLToPath(new URL('./migrate-database.mjs', import.meta.url));

function paths(t) {
  const dir = mkdtempSync(join(tmpdir(),'weekend-migrate-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  return {dir, source:join(dir,"老版本's 库.sqlite"), target:join(dir,'weekend.sqlite')};
}

function runMigration(source, target) {
  const child = spawnSync(process.execPath,[command,source],{
    encoding:'utf8', env:{...process.env,DB_PATH:target}
  });
  if (child.error) throw child.error;
  return child;
}

function oldDatabase(source) {
  const db = new DatabaseSync(source);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA wal_autocheckpoint=0;
    CREATE TABLE users(id TEXT PRIMARY KEY, name TEXT, salt TEXT, password TEXT, recovery TEXT,
                       enabled INTEGER, joined TEXT, active TEXT);
    CREATE TABLE sessions(token TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id), expires INTEGER);
    CREATE TABLE feedback(id TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id), event TEXT,
                          category TEXT, content TEXT, created TEXT, state TEXT, note TEXT);
    CREATE TABLE metrics(event TEXT PRIMARY KEY, kind TEXT, code TEXT, created TEXT);
    PRAGMA wal_checkpoint(TRUNCATE);
  `);
  return db;
}

test('从旧版 WAL 读取已提交记录、保留原文件并禁止覆盖迁移结果', t => {
  const {source,target} = paths(t);
  const db = oldDatabase(source);
  try {
    const before = readFileSync(source);
    db.exec(`
      INSERT INTO users(id,name) VALUES('u1','reader');
      INSERT INTO sessions VALUES('session1','u1',10000);
      INSERT INTO feedback(id,user_id,content) VALUES('f1','u1','来自 WAL 的反馈');
      INSERT INTO metrics(event,kind,code) VALUES('event1','import','ok');
    `);
    assert.deepEqual(readFileSync(source),before);
    assert.ok(statSync(source+'-wal').size > 32);
    const result = runMigration(source,target);
    assert.equal(result.status,0,result.stderr);
    assert.equal(statSync(target).mode & 0o777,0o600);
    const copy = new DatabaseSync(target);
    try {
      assert.equal(copy.prepare('SELECT name FROM users').get().name,'reader');
      assert.equal(copy.prepare('SELECT token FROM sessions').get().token,'session1');
      assert.equal(copy.prepare('SELECT content FROM feedback').get().content,'来自 WAL 的反馈');
      assert.equal(copy.prepare('SELECT code FROM metrics').get().code,'ok');
      copy.exec("UPDATE feedback SET content='新版保存'");
      assert.notEqual(runMigration(source,target).status,0);
      assert.equal(copy.prepare('SELECT content FROM feedback').get().content,'新版保存');
      assert.equal(db.prepare('SELECT content FROM feedback').get().content,'来自 WAL 的反馈');
    } finally {
      copy.close();
    }
  } finally {
    db.close();
  }
});

test('无效源库和残留旁车会停止迁移，排除问题后可以重试', t => {
  const {dir,source,target} = paths(t);
  assert.notEqual(runMigration(source,target).status,0);
  assert.ok(!existsSync(source));
  writeFileSync(source,'invalid sqlite');
  assert.notEqual(runMigration(source,target).status,0);
  assert.deepEqual(readdirSync(dir),[basename(source)]);
  unlinkSync(source);
  const unrelated = new DatabaseSync(source);
  unrelated.exec('CREATE TABLE unrelated (id INTEGER PRIMARY KEY)');
  unrelated.close();
  assert.notEqual(runMigration(source,target).status,0);
  assert.ok(!existsSync(target));
  unlinkSync(source);
  oldDatabase(source).close();
  for (const suffix of ['-wal','-shm','-journal']) {
    writeFileSync(target+suffix,'keep');
    assert.notEqual(runMigration(source,target).status,0);
    assert.ok(!existsSync(target));
    assert.equal(readFileSync(target+suffix,'utf8'),'keep');
    unlinkSync(target+suffix);
  }
  const retry = runMigration(source,target);
  assert.equal(retry.status,0,retry.stderr);
});
