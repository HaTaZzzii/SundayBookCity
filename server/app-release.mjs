import {existsSync,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const filename='weekend-reader-1.1.0.apk';
const asset=new URL('./'+filename,import.meta.url);
const apk=existsSync(asset)?readFileSync(asset):null;
const sha256=apk && createHash('sha256').update(apk).digest('hex');
export const androidRelease={version:'1.1.0',code:17,packageName:'cn.aisunna.weekend.onlinetest',channel:'onlineTest',minSdk:26,targetSdk:36,
  certificateSha256:'18e7f6d56234e49fc65cc803145226d264a3afc84a600507008b0c5a0bcbee49',published:'2026-12-13',filename,sha256,size:apk?.length||0,
  changes:'全新图标、书架和周末选读。新增阅读日历、个人书单、摘录批注、阅读资料备份和听书定时。创作台支持字数目标与查找替换，优化好友和个人书房。',url:'https://api.aisunna.cn/api/app/download'};
export function deliverApk(req,res){
  if(!apk){res.writeHead(404);res.end();return;}
  res.writeHead(200,{'Content-Type':'application/vnd.android.package-archive','Content-Length':apk.length,
    'Content-Disposition':'attachment; filename="'+filename+'"','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'});
  res.end(req.method==='HEAD'?undefined:apk);
}
