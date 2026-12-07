import {
  chmodSync, linkSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const serverDir = dirname(fileURLToPath(import.meta.url));
const projectDir = lstatSync(join(serverDir,'../settings.gradle'),{throwIfNoEntry:false}) ? dirname(serverDir) : serverDir;
const legacyDatabase = join(serverDir,'data','weekend.sqlite');
const sqliteFiles = ['','-wal','-shm','-journal'];
const entry = file => lstatSync(file,{throwIfNoEntry:false});

export function isMainModule(url) {
  return Boolean(process.argv[1] && entry(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(url));
}

// Resolve existing ancestors as well as files, including a symlink to a release directory.
function physicalPath(file) {
  if (entry(file)) return realpathSync(file);
  const parent = dirname(file);
  if (file === parent) throw new Error('找不到数据库所在的磁盘：'+file);
  return join(physicalPath(parent),basename(file));
}

function inProject(file) {
  const rel = relative(projectDir,file);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..'+sep);
}

export function productionDatabasePath() {
  const file = process.env.DB_PATH ?? (process.platform === 'linux'
    ? '/var/lib/weekend-reader/weekend.sqlite'
    : join(homedir(),'.weekend-reader','weekend.sqlite'));
  if (!isAbsolute(file)) throw new Error('DB_PATH 必须是代码目录之外的数据库绝对路径。');
  const normalized = resolve(file);
  const physical = physicalPath(normalized);
  if (inProject(normalized) || inProject(physical)) throw new Error('DB_PATH 位于项目目录内。请将旧库迁移到独立的数据目录。');
  return physical;
}

export function checkLegacyDatabase() {
  if (sqliteFiles.some(suffix=>entry(legacyDatabase+suffix))) {
    throw new Error('发现旧版数据库或其日志。请先停写并迁移旧库：node migrate-database.mjs "'+legacyDatabase+'"');
  }
}

// Check before schema upgrades so a mistyped path cannot turn another SQLite file into an empty reader database.
export function assertReaderDatabase(db) {
  const tables = {
    users:['id','name','salt','password','recovery','enabled','joined','active'],
    sessions:['token','user_id','expires'],
    feedback:['id','user_id','event','category','content','created','state','note'],
    metrics:['event','kind','code','created']
  };
  for (const [table,columns] of Object.entries(tables)) {
    const existing = new Set(db.prepare('PRAGMA table_info('+table+')').all().map(row=>row.name));
    if (!columns.every(name=>existing.has(name))) throw new Error('文件不是完整的周末读书数据库，请核对数据库路径。');
  }
}

export function requireExistingDatabase(file) {
  const info = statSync(file,{throwIfNoEntry:false});
  if (!info || !info.size) checkLegacyDatabase();
  if (!info) throw new Error('未找到正式数据库 '+file+'。请核对 DB_PATH 和磁盘挂载。全新安装运行 npm run db:init，有旧数据请先迁移。');
  if (!info.isFile() || info.size === 0) throw new Error('正式数据库不是有效的非空文件，请核对 '+file);
}

export function publishDatabase(file,build) {
  function requireUnusedTarget() {
    if (sqliteFiles.some(suffix=>entry(file+suffix))) throw new Error('目标数据库或其日志已存在，请核对 '+file+'。已保留现有文件。');
  }
  requireUnusedTarget();
  const parent = dirname(file);
  mkdirSync(parent,{recursive:true,mode:0o700});
  const tempDir = mkdtempSync(join(parent,'.weekend-db-'));
  try {
    const tempFile = join(tempDir,'weekend.sqlite');
    build(tempFile);
    chmodSync(tempFile,0o600);
    requireUnusedTarget();
    linkSync(tempFile,file); // Publish a closed database; fail if a concurrent command already created the destination.
  } finally {
    rmSync(tempDir,{recursive:true,force:true});
  }
}
