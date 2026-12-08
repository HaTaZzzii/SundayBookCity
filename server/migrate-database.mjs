import { statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { assertReaderDatabase, isMainModule, productionDatabasePath, publishDatabase } from './database-path.mjs';

function checkIntegrity(db) {
  if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') {
    throw new Error('SQLite 完整性校验失败。请核对旧库或使用备份恢复。');
  }
  if (db.prepare('PRAGMA foreign_key_check').get()) {
    throw new Error('SQLite 外键校验失败。请核对旧库或使用备份恢复。');
  }
}

export function snapshotDatabase(source, target) {
  if (!isAbsolute(target)) throw new Error('请提供新备份文件的绝对路径。');
  if (!isAbsolute(source) || !statSync(source, {throwIfNoEntry:false})?.isFile()) {
    throw new Error('请提供已存在的旧 SQLite 主文件的绝对路径。');
  }

  publishDatabase(target, tempFile => {
    const db = new DatabaseSync(source, {readOnly:true});
    try {
      assertReaderDatabase(db);
      checkIntegrity(db);
      // Read the committed snapshot through SQLite, including any source WAL.
      db.prepare('VACUUM INTO ?').run(tempFile);
    } finally {
      db.close();
    }
    const snapshot = new DatabaseSync(tempFile, {readOnly:true});
    try {
      assertReaderDatabase(snapshot);
      checkIntegrity(snapshot);
    } finally {
      snapshot.close();
    }
  });
}

if (isMainModule(import.meta.url)) {
  try {
    const snapshot=process.argv[2]==='--snapshot';
    if (process.argv.length !== (snapshot?5:3)) throw new Error('用法：node migrate-database.mjs /旧库，或 npm run db:backup -- /源库 /新备份。');
    const target = snapshot?process.argv[4]:productionDatabasePath();
    snapshotDatabase(process.argv[snapshot?3:2], target);
    console.log((snapshot?'备份':'迁移')+'完成，已校验的数据库保存在 ' + target + '。');
  } catch (err) {
    console.error('数据库复制失败。' + err.message);
    process.exitCode = 1;
  }
}
