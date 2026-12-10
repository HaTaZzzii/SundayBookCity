import {existsSync,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const filename='weekend-reader-1.0.9.apk';
const asset=new URL('./'+filename,import.meta.url);
const apk=existsSync(asset)?readFileSync(asset):null;
const sha256=apk && createHash('sha256').update(apk).digest('hex');
export const androidRelease={version:'1.0.9',code:15,packageName:'cn.aisunna.weekend.onlinetest',channel:'onlineTest',minSdk:26,targetSdk:36,
  certificateSha256:'18e7f6d56234e49fc65cc803145226d264a3afc84a600507008b0c5a0bcbee49',published:'2026-12-10',filename,sha256,size:apk?.length||0,
  changes:'消息中心、举报与屏蔽、反馈回复和版本检查',url:'https://api.aisunna.cn/api/app/download'};
export function deliverApk(req,res){
  if(!apk){res.writeHead(404);res.end();return;}
  res.writeHead(200,{'Content-Type':'application/vnd.android.package-archive','Content-Length':apk.length,
    'Content-Disposition':'attachment; filename="'+filename+'"','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'});
  res.end(req.method==='HEAD'?undefined:apk);
}
