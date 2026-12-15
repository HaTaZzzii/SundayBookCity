// Run the same packaged pages as the WebView with an in-memory, offline device.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

async function verify(){
  const check=(ok,why)=>{if(!ok)throw Error(current+' — '+why);};
  const el=q=>document.querySelector(q),all=q=>Array.from(document.querySelectorAll(q));
  const click=q=>{const node=el(q);check(node&&!node.disabled,'missing '+q);node.click();};
  const back=route=>{check(handleBack()&&current===route,'expected back to '+route);};
  const fits=(q='#screen')=>{
    const node=el(q);
    check(node&&node.scrollWidth<=node.clientWidth+1,'overflow '+q);
  };
  const enter=(q,v)=>{const node=el(q);node.value=v;node.dispatchEvent(new Event('input',{bubbles:true}));};
  const user={base:'',name:'spring'},other={base:'',name:'summer'};
  acSwitch(user);go('home');
  el('#screen').style.width='320px';
  check(wkShorts.length===6&&new Set(wkShorts.map(b=>b.id)).size===6,'distinct editions');
  for(const book of wkShorts){
    check(rsBookPattern.test(book.id),'unsyncable short story');
    check(book.chapters.length&&rdText(book,0).length>10,'book opening');
    const cover=new Image();
    await new Promise((resolve,reject)=>{
      cover.onload=resolve;cover.onerror=()=>reject(Error('Missing cover '+book.id));cover.src=wkShortCover(book.id);
    });
    check(cover.naturalWidth>=300,'low-res cover');
  }
  go('discover');fits('.wkExplore');
  check(all('.wkShorts button').length===3&&el('.wkShorts b').textContent==='雾中岛','initial short set');
  click('.wkPaperMinor');check(el('.wkShorts b').textContent==='山窗来信','classic short set');
  click('.wkPaperSea');click('.wkSetHead button');fits('.wkPaperBody');
  check(wkPaperSaved('sea'),'save selection');click('.wkVolume');
  check(rdCurrentBook().title==='雾中岛'&&current==='reader','open a new story');
  rdToggleTools();rdToggleMark();back('paperSelection');back('discover');
  click('[aria-label="搜索选读"]');enter('#wkPaperQuery','沈知南');
  check(all('.wkVolume').length===1,'author search');click('.wkVolume');
  check(rdCurrentBook().title==='旷野来风','open search hit');back('paperSearch');
  check(el('#wkPaperQuery').value==='沈知南','return to search');back('discover');
  click('.wkAsk');fits('.wkPaperBody');
  check(!all('.wkTurn').length,'no invented chat activity');
  const send=q=>{enter('#wkChatInput',q);el('.wkChatFoot form').requestSubmit();};
  send('这篇 5800 字的散文能投稿吗？');
  check(el('.wkTurn strong').textContent.includes('在建议范围内'),'genre range');
  send('如果写到 1.1 万字呢？');
  check(el('.wkTurn:last-child strong').textContent.includes('高于建议上限'),'genre context');
  send('发在个人博客上能投吗？');check(el('.wkTurn:last-child').textContent.includes('不符合'),'publication rule');
  click('.wkTurn:last-child .wkAnswerCard button');fits('.wkPaperBody');fits('.wkPaperActions');
  click('[aria-label="收藏征稿"]');click('.wkRequire');click('.wkPaperActions button:last-child');
  check(Android.ref==='court'&&wkPaperSaved('court')&&wkPaperSaved('court-0'),'call, ticks, reference');
  const save=Android.saveData;Android.saveData=()=>false;click('.wkRequire');
  check(!el('#paperError').hidden&&wkPaperSaved('court-0'),'rollback');Android.saveData=save;
  back('paperChat');send('鲁迅文学奖短篇小说');check(all('.wkPrizeRows li').length===5,'award records');
  send('<img src=x onerror=alert(1)>');check(!el('.wkQuestion img'),'untrusted HTML');
  click('[aria-label="本次提问"]');click('.wkPaperItem');check(current==='paperChat','history jump');
  back('discover');
  for(let n=0;n<4;n++){wkDirectory(n);fits('.wkPaperBody');check(!!el('.wkCitation'),'source '+n);back('discover');}
  go('friends');click('.soClub');back('friends');
  go('me');acOpenMarks('me');acFilterMarks('雾中');
  check(all('.ac-mark').length===1,'cross-book bookmarks');back('me');
  go('studio');click('.wrTargetCard');enter('#wr-target-value','730');el('#wr-target form').requestSubmit();
  check(wkWritingTarget()===730,'writing goal');
  wrInspire({title:'一次试写',body:'背景'});el('.wrForm').requestSubmit();wrEdit(wrChapterId);
  const field=el('#wr-text');field.focus();document.execCommand('insertText',false,'留下这行字。');
  click('.wrAdvisorBtn');back('editor');check(wrChapter().body==='留下这行字。','manuscript after return');
  click('.wrDeskFoot [onclick*="this,true"]');back('editor');fits('.wrDeskFoot');
  acSwitch(other);go('me');wkOpenAdvisor();
  check(!wkChatTurns.length&&!wkPaperSaved('sea')&&!wkPaperSaved('court-0')&&wkWritingTarget()===500,'account isolation');
  acSwitch(user);go('me');
  check(wkPaperSaved('sea')&&wkPaperSaved('court-0')&&wkWritingTarget()===730,'saved account records');
  check(!failures.length,failures.join(' '));
}


const chrome=process.env.CHROME_BIN||(process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'google-chrome');
const dir=mkdtempSync(join(tmpdir(),'weekend-paper-'));
try{
  const assets=new URL('../app/src/main/assets/',import.meta.url);
  const bootstrap=`<base href="${assets.href}"><meta http-equiv="Content-Security-Policy" content="connect-src 'none'">
    <script>const records=new Map(),failures=[];
    addEventListener('error',e=>failures.push(e.message));
    addEventListener('unhandledrejection',e=>failures.push(String(e.reason)));
    window.Android={
      ready(){},openReadingSource(key){this.ref=key;},apiBase:()=>'',setReadingSurface(){},useLibrary(){},
      saveData(k,v){records.set(k,v);return true;},loadData:k=>records.get(k)||''
    };</script>`;
  const run=`<script>window.addEventListener('load',async()=>{
    try{await (${verify.toString()})();document.title='PASS';}catch(e){document.title='FAILED '+e.stack;}
  });</script>`;
  const page=join(dir,'paper.html');
  writeFileSync(page,readFileSync(new URL('index.html',assets),'utf8').replace('<head>','<head>'+bootstrap).replace('</body>',run+'</body>'));
  const result=spawnSync(chrome,['--headless','--window-size=390,844','--disable-gpu','--no-first-run','--disable-background-networking',
    '--allow-file-access-from-files','--force-prefers-reduced-motion','--user-data-dir='+join(dir,'profile'),
    '--virtual-time-budget=5000','--dump-dom',pathToFileURL(page).href],{encoding:'utf8',timeout:45000,maxBuffer:4*1024*1024});
  if(result.error)throw result.error;
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stdout.match(/<title>([\s\S]*?)<\/title>/)?.[1],'PASS');
  console.log('Paper UI verified: six editions, discovery, questions, submission, bookmarks, writing and account isolation.');
}finally{rmSync(dir,{recursive:true,force:true});}
