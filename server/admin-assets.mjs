import {createHash} from 'node:crypto';
import {readFileSync,realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import manifest from './admin-ui/manifest.json' with {type:'json'};

const mime={
  css:'text/css; charset=utf-8',
  js:'text/javascript; charset=utf-8',
  webp:'image/webp',
  woff2:'font/woff2'
};

// Only the release bundler replaces the file list with an embedded name -> base64 map.
// Resolve files from this module once, never from a request path or the working directory.
const allowedName=/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*\.(?:css|js|webp|woff2)$/;
const embedded=!Array.isArray(manifest);
const assets=new Map();
for(const name of embedded?Object.keys(manifest):manifest){
  const path='/admin/ui/'+name;
  if(typeof name!=='string'||!allowedName.test(name)||assets.has(path))
    throw new Error('后台资源清单无效。');
  let bytes;
  if(embedded) bytes=Buffer.from(manifest[name],'base64');
  else{
    const file=fileURLToPath(new URL('./admin-ui/'+name,import.meta.url));
    if(realpathSync(file)!==file)throw new Error('后台资源不能使用符号链接。');
    bytes=readFileSync(file);
  }
  if(!bytes.length)throw new Error('后台资源为空：'+name);
  const etag='"'+createHash('sha256').update(bytes).digest('hex')+'"';
  assets.set(path,{bytes,etag,type:mime[name.split('.').at(-1)]});
}

export function serveAdminAsset(req,res){
  const path=req.url.split('?',1)[0];
  const file=assets.get(path);
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Cache-Control','no-cache');
  if(!file){res.writeHead(404);res.end();return;}
  if(!['GET','HEAD'].includes(req.method)){res.writeHead(405,{Allow:'GET, HEAD'});res.end();return;}
  res.setHeader('ETag',file.etag);
  const tags=req.headers['if-none-match']?.split(',').map(t=>t.trim().replace(/^W\//,''));
  if(tags?.includes('*')||tags?.includes(file.etag)){res.writeHead(304);res.end();return;}
  res.writeHead(200,{'Content-Type':file.type,'Content-Length':file.bytes.length});
  res.end(req.method==='HEAD'?undefined:file.bytes);
}
