// Run the real shelf, archive and reading-sync scripts with independent download
// and position callbacks. No service, device storage or credentials are needed.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

async function verify(){
  const check=(ok,why)=>{if(!ok)throw Error(why);};
  const find=selector=>document.querySelector(selector);
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  async function until(test,why){
    for(let i=0;i<150;i++){if(test())return;await wait(10);}
    throw Error(why);
  }
  const id='a'.repeat(64), other='b'.repeat(64);
  const book={id:'archive',source:'import',digest:id,cloudKey:id,title:'旧城来信',author:'林',
    filename:'旧城来信.txt',format:'txt',size:230,original:true,revision:1};
  const pushed={...book,id:'assigned',source:'push',title:'山里人家',digest:other,cloudKey:other};
  const page=items=>({items,total:items.length,page:1,pageSize:20});
  const saved=new Map();
  let download,finishRestore,pushes=0,positions=0,feed=[];
  Object.assign(Android,{
    saveData(k,v){saved.set(k,v);return true;},loadData:k=>saved.get(k)||'',
    archiveRun(job,owner,action,info){
      if(action==='download' && JSON.parse(info).id===book.id)download=job;
    },
    readPage:(_,index)=>['初到旧城。','门口有一封信。'][index]
  });
  window.acApi=async(path,body)=>{
    if(path==='library?page=1')return page([book]);
    if(path==='library/pushes?page=1'){pushes++;return page(feed);}
    if(path==='reading-state'){
      if(body.book===id)return new Promise(resolve=>{finishRestore=resolve;});
      positions++;
      return {items:[],ack:[],cursor:0,more:false};
    }
    if(path==='social/friends')return {friends:[],incoming:[],outgoing:[]};
    return {items:[]};
  };
  acSwitch({base:acBase,id:'fixture',name:'reader',expires:Date.now()+60000});
  go('home');
  await until(()=>pushes && positions,'initial synchronization');
  find('.rdCloudLink').click();
  await until(()=>find('.rdCloudRow'),'archive catalog');
  find('.rdCloudRow').click();
  check(download && handleBack() && current==='home','return home before download finishes');
  const home=find('.rdHome'), count=()=>find('.rdLibraryHead small').textContent;
  check(count()==='0' && !find('.rdTile'),'archive appeared before download');
  check(find('#rd-shelf-notice').textContent.includes('正在取回'),'missing background download status');
  find('.rdSort').click();
  arResult(download,{id,kind:'TXT',pageCount:2,chapters:[{title:'旧城',start:0},{title:'来信',start:1}]},'');
  await until(()=>finishRestore,'missing per-book reading-state request');
  check(current==='home' && home.isConnected && rdState().books.length===1 && count()==='1' &&
    home.querySelectorAll('.rdTile').length===1 && find('.rdTile').dataset.id===id &&
    find('.rdTile strong').textContent===book.title,'download did not appear in place before reading-state');
  finishRestore({items:[{book:id,key:'pos',value:{page:1,anchor:0,progress:50},at:100,nonce:'remote'}],cursor:1,more:false});
  await until(()=>!arRestoring,'restore did not finish');
  check(find('#rd-shelf-notice').hidden && find('dialog.wkPicker[open]') && handleBack() &&
    document.activeElement===find('.rdSort'),'background update disturbed the sort picker or left a stale notice');
  check(current==='home' && home.isConnected && count()==='1' && find('.rdContinue').dataset.id===id &&
    find('.rdContinue').textContent.includes('继续阅读') && find('.rdFeature p').textContent==='来信' &&
    find('.rdFeatureFoot').textContent.includes('50%'),'restored progress did not update the current shelf');

  function pull(dx,dy,end='touchend'){
    function touch(type,x,y){
      const point=new Touch({identifier:1,target:home,clientX:60+x,clientY:80+y});
      const active=type==='touchstart'||type==='touchmove'?[point]:[];
      home.dispatchEvent(new TouchEvent(type,{bubbles:true,cancelable:true,touches:active,targetTouches:active,changedTouches:[point]}));
    }
    touch('touchstart',0,0);touch('touchmove',dx,dy);touch(end,dx,dy);
  }
  const beforePush=pushes,beforePos=positions;
  const bar=home.querySelector('.rdPull'),collapsed=()=>bar.getBoundingClientRect().height<1;
  home.scrollTop=50;
  check(home.scrollTop>0,'non-scrollable shelf fixture');
  pull(0,130);home.scrollTop=0;
  pull(0,22);pull(185,105);pull(0,130,'touchcancel');
  await wait(100);
  check(collapsed() && pushes===beforePush && positions===beforePos,'ignored or cancelled gesture triggered a refresh');
  feed=[pushed];
  pull(0,130);
  check(!collapsed() && bar.textContent.includes('正在刷新'),'missing pull feedback');
  pull(0,130); // A second release while busy must not start another request.
  await until(()=>pushes>beforePush && positions>beforePos && count()==='2','pull did not refresh both feeds');
  await until(()=>bar.textContent.includes('书架已刷新'),'missing refresh confirmation');
  await until(collapsed,'refresh indicator did not collapse');
  check(pushes===beforePush+1 && positions===beforePos+1 && home.isConnected &&
    home.querySelectorAll('.rdTile').length===2 && find('.rdTile[data-id="'+other+'"]'),'pull duplicated requests or lost a book');
  Object.defineProperty(navigator,'onLine',{configurable:true,value:false});
  pull(0,130);
  await until(()=>!collapsed() && bar.textContent.includes('离线'),'missing offline feedback');
  await until(collapsed,'offline pull did not rebound');
  check(pushes===beforePush+1 && positions===beforePos+1 && count()==='2','offline pull used network or removed books');
  delete navigator.onLine;
  find('.rdContinue').click();
  check(current==='reader' && find('.rdReadBody').dataset.book===id && find('.rdReadBody').dataset.first==='1' &&
    find('.rdTextBody').textContent.includes('门口有一封信。'),'continue opened the wrong chapter');
  handleBack();find('.rdCloudLink').click();
  find('.rdCloudSettings').click();
  check(current==='archiveSettings' && handleBack() && current==='cloudShelf','sync settings back route');
}

const assets=new URL('../app/src/main/assets/',import.meta.url);
const chrome=process.env.CHROME_BIN || (process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'google-chrome');
const dir=mkdtempSync(join(tmpdir(),'weekend-shelf-'));
try{
  const bootstrap=`<base href="${assets.href}"><meta http-equiv="Content-Security-Policy" content="connect-src 'none'">
    <script>window.Android={ready(){},apiBase:()=>'https://fixture.invalid',setBarsDark(){},useLibrary(){},setReadingImmersive(){},saveData(){return true},loadData(){return ''}};</script>`;
  const run=`<script>window.addEventListener('load',async()=>{try{await (${verify.toString()})();document.title='PASS';}catch(e){document.title='FAILED '+e.message;}});</script>`;
  const page=join(dir,'test.html');
  writeFileSync(page,readFileSync(new URL('index.html',assets),'utf8').replace('<head>','<head>'+bootstrap).replace('</body>',run+'</body>'));
  const result=spawnSync(chrome,['--headless','--disable-gpu','--no-first-run','--disable-background-networking',
    '--host-resolver-rules=MAP * ~NOTFOUND','--allow-file-access-from-files','--force-prefers-reduced-motion','--window-size=360,510',
    '--user-data-dir='+join(dir,'profile'),'--virtual-time-budget=8000','--dump-dom',pathToFileURL(page).href],{encoding:'utf8',timeout:45000});
  if(result.error)throw result.error;
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stdout.match(/<title>(.*?)<\/title>/)?.[1],'PASS');
  console.log('Shelf verified: delayed download, restored progress, pull gestures, offline recovery and sync settings.');
}finally{rmSync(dir,{recursive:true,force:true});}
