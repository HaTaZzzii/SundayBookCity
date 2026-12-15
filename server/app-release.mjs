import {existsSync,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const version='1.2.0';
const filename='weekend-reader-'+version+'.apk';
const asset=new URL('./'+filename,import.meta.url);
const apk=existsSync(asset)?readFileSync(asset):null;
const sha256=apk && createHash('sha256').update(apk).digest('hex');
export const androidRelease={version,code:19,packageName:'cn.aisunna.weekend.onlinetest',channel:'onlineTest',minSdk:26,targetSdk:36,
  certificateSha256:'18e7f6d56234e49fc65cc803145226d264a3afc84a600507008b0c5a0bcbee49',published:'2026-12-15',filename,sha256,size:apk?.length||0,
  changes:'书架、选读和创作台换新。六篇随身短篇可离线阅读，书签支持跨书检索。写作时可以设定每日目标，向「周末先生」查询本地征稿资料，按清单核对投稿条件。',url:'https://api.aisunna.cn/api/app/download'};
export function deliverApk(req,res){
  if(!apk){res.writeHead(404);res.end();return;}
  res.writeHead(200,{'Content-Type':'application/vnd.android.package-archive','Content-Length':apk.length,
    'Content-Disposition':'attachment; filename="'+filename+'"','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'});
  res.end(req.method==='HEAD'?undefined:apk);
}
