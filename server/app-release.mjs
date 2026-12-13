import {existsSync,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const filename='weekend-reader-1.1.1.apk';
const asset=new URL('./'+filename,import.meta.url);
const apk=existsSync(asset)?readFileSync(asset):null;
const sha256=apk && createHash('sha256').update(apk).digest('hex');
export const androidRelease={version:'1.1.1',code:18,packageName:'cn.aisunna.weekend.onlinetest',channel:'onlineTest',minSdk:26,targetSdk:36,
  certificateSha256:'18e7f6d56234e49fc65cc803145226d264a3afc84a600507008b0c5a0bcbee49',published:'2026-12-13',filename,sha256,size:apk?.length||0,
  changes:'简化登录页和启动流程。书架顶部常驻导入图书入口，全屏阅读的上下边缘随纸张变色。调整退出登录的位置、写作工具栏和读者预览目录。',url:'https://api.aisunna.cn/api/app/download'};
export function deliverApk(req,res){
  if(!apk){res.writeHead(404);res.end();return;}
  res.writeHead(200,{'Content-Type':'application/vnd.android.package-archive','Content-Length':apk.length,
    'Content-Disposition':'attachment; filename="'+filename+'"','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'});
  res.end(req.method==='HEAD'?undefined:apk);
}
