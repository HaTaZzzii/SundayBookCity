// Real line fragmentation requires a layout engine. Run with Node and a local Chromium:
// CHROME_BIN=/path/to/chrome node tests/reader-pagination.browser.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const assets=new URL('../app/src/main/assets/',import.meta.url);
const chrome=process.env.CHROME_BIN || (process.platform==='darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');
const dir=mkdtempSync(join(tmpdir(),'weekend-reader-layout-'));

async function verify(){
  const check=(ok,message)=>{if(!ok)throw new Error(message);};
  acSwitch({base:'',name:'pagination'});go('home');
  const id='a'.repeat(64);
  const pieces=Array.from({length:28},(_,i)=>['山雨初霁。\n','暮色映着渡口，'.repeat(48),'石桥与新月'.repeat(62)][i%3]);
  Android.readPage=(_,page)=>pieces[page];
  rdState().books=[{id,kind:'EPUB',title:'山水',author:'河西',pageCount:pieces.length,noChapters:false,
    chapters:[{title:'进山',start:0},{title:'归舟',start:26}]}];
  rdOpen(id);
  function verifyAll(expected){
    let seen='';
    for(let n=0;n<1000;n++){
      const l=rdLayout,window=l.window.getBoundingClientRect();
      const start=rdFirstCharacter(l);
      const end=rdLowerBound(l.index.total,i=>rdColumnAt(l,i)>l.column);
      check(end>start,'empty screen');
      for(let i=start;i<end;i++){
        const box=l.index.rect(i);
        check(box.top>=window.top-1 && box.bottom<=window.bottom+1 &&
          box.left>=window.left-1 && box.right<=window.right+1,'clipped character '+i);
      }
      seen+=l.flow.textContent.slice(start,end);
      l.body.scrollTop=70;
      check(l.body.scrollTop===0,'reader accepts vertical scrolling');
      if(l.column===l.count-1 && (l.preview?wrChapter()===wrBook().chapters.at(-1):Number(l.body.dataset.end)===pieces.length))break;
      rdTurn(1);
    }
    check(seen===expected,'text omitted or duplicated across turns');
  }
  const original='进山'+pieces.slice(0,26).join('').replaceAll('\n','')+'归舟'+pieces.slice(26).join('').replaceAll('\n','');
  const screen=document.getElementById('screen');
  screen.style.width='390px';screen.style.height='726px';rdReflow();
  verifyAll(original);
  rdGoPage(8);rdTurn(1);rdToggleMark();
  const position=rdLocation(rdCurrentBook());
  screen.style.width='320px';screen.style.height='460px';
  rdSet('size',25,'readSettings');rdSet('leading',2.2,'readSettings');go(rdReaderId());
  rdGoPage(0);rdJumpMark(0);
  check(rdLocation(rdCurrentBook()).page===position.page && rdLocation(rdCurrentBook()).anchor===position.anchor,'bookmark moved');
  rdToggleTools();rdGoPage(0);verifyAll(original);
  rdState().positions[id]={page:1,offset:200};rdOpen(id);
  check(rdState().positions[id].anchor>0,'old scroll position lost');
  rdBack();wrState.books=[{id:'wr-book',title:'草木',color:'teal',author:'周',
    chapters:[{id:'wr-first',title:'春分',body:'山色明净。'.repeat(510)},{id:'wr-last',title:'暮春',body:'风来。'.repeat(125)}]}];
  wrOpenPreviewFromShelf('wr-book');
  verifyAll(wrBook().chapters.map(c=>c.title+c.body).join(''));
  wrPreviewChapter('wr-first');rdTurn(1);wrBack('preview');wrOpenPreviewFromShelf('wr-book');
  check(rdLayout.column===1,'manuscript resume failed');
  rdOpenWorkMarks();rdToggleWorkMark();
  check(rdState().marks['wr__wr-book'][0].chapter==='wr-first','manuscript bookmark missing');
  rdOpenWorkMark(0);check(rdLayout.column===1,'manuscript bookmark jump failed');
  wrBack('preview');check(document.querySelector('.rdFeature h2')?.textContent==='山水','authored manuscript leaked into Continue');
  const tail='寻找远山',across='春分时节';
  const split=id.replaceAll('a','c');
  const long='山月照渡口。'.repeat(120);
  const text=[long+tail+'春分','时节星辰。'];
  rdState().books.push({id:split,kind:'TXT',title:'检索',author:'河西',pageCount:2,noChapters:false,chapters:[{title:'春日',start:0}]});
  Android.readPage=(_,p)=>text[p];
  rdOpen(split);
  check(rdPercent(rdCurrentBook())===0,'first screen falsely counted as read');
  rdTurn(1);check(rdPercent(rdCurrentBook())>0 && rdPercent(rdCurrentBook())<100,'progress skipped within part');
  for(const term of [tail,across]){
    go('bookSearch');await rdFind(term);
    check(rdResults.length===1,'missing match '+term);rdJumpHit(0);
    const marks=Array.from(document.querySelectorAll('.rdColumns mark'));
    check(marks.map(m=>m.textContent).join('')===term,'hit highlight failed');
    const lead=marks[0].getBoundingClientRect(), viewport=rdLayout.window.getBoundingClientRect();
    check(lead.right>viewport.left && lead.left<viewport.right && rdLayout.column>0,'jump missed the visible screen');
  }
  const saved=rdState().positions[split];
  const variant={...rdCurrentBook(),id:'b'.repeat(64),pageCount:4};
  const all=text.join(''),reflowed=[all.slice(0,280),all.slice(280,540),all.slice(540,603),all.slice(603)];
  Android.readPage=(book,p)=>book===variant.id?reflowed[p]:text[p];
  const translated=await rdTranslateLocation(variant,saved,()=>true);
  check(translated.page===3 && translated.anchor===long.length+tail.length-603,'text archive lost its paragraph after reindexing');
  go('bookSearch');await rdFind('山月');await rdFind('山月',true);
  check(rdResults.length===60 && new Set(rdResults.map(r=>r.spans[0].from)).size===60,'matches lost between batches');
  rdGoPage(1);while(rdLayout.column+1<rdLayout.count)rdTurn(1);
  check(rdPercent(rdCurrentBook())===100,'last screen not marked complete');
}

async function verifyCornerTurns(){
  const check=(ok,message)=>{if(!ok)throw new Error(message);};
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  // --dump-dom advances virtual timers without producing compositor frames.
  window.requestAnimationFrame=callback=>setTimeout(()=>callback(performance.now()),16);
  window.cancelAnimationFrame=clearTimeout;
  const screen=document.getElementById('screen');
  screen.style.width='390px';screen.style.height='726px';
  acSwitch({base:'',name:'corner-reader'});go('home');
  const id='d'.repeat(64);
  Android.readPage=()=>'窗外的雨落在山间。'.repeat(320);
  rdState().books=[{id,kind:'TXT',title:'春雨',author:'林平',pageCount:1,noChapters:true,chapters:[{title:'正文',start:0}]}];
  rdOpen(id);rdReflow();
  const body=rdLayout.body,stage=body.closest('.rdPageStage'),box=body.getBoundingClientRect();
  const x=box.right-5;
  function touch(type,dx,dy,top){
    const point=new Touch({identifier:1,target:body,clientX:x-dx,clientY:top?box.top+5+dy:box.bottom-5-dy});
    const active=type==='touchend'||type==='touchcancel'?[]:[point];
    body.dispatchEvent(new TouchEvent(type,{bubbles:true,cancelable:true,touches:active,targetTouches:active,changedTouches:[point]}));
  }
  async function settle(){
    for(let n=0;n<60 && stage.querySelector('.rdLeaf');n++)await wait(20);
    check(!stage.querySelector('.rdLeaf'),'turn left a visual layer behind');
  }
  const position=()=>JSON.stringify(rdState().positions[id]);
  const before=position();
  touch('touchstart',0,0,true);touch('touchmove',40,26,true);await wait(40);
  const reveal=stage.querySelector('.rdFoldReveal');
  check(reveal?.style.clipPath,'top-right corner does not reveal the next page during drag');
  const firstShape=reveal.style.clipPath;
  touch('touchmove',94,56,true);await wait(40);
  check(reveal.style.clipPath!==firstShape,'fold does not follow the finger');
  check(position()===before,'dragging changed saved reading position before release');
  touch('touchcancel',94,56,true);await settle();
  check(position()===before && rdLayout.column===0,'interrupted drag turned the page');
  touch('touchstart',0,0,false);touch('touchmove',15,8,false);await wait(180);
  touch('touchend',15,8,false);await settle();
  check(position()===before && rdLayout.column===0,'short drag did not return to the current page');
  for(const top of [true,false]){
    const start=rdLayout.column,saved=position();
    touch('touchstart',0,0,top);touch('touchmove',130,65,top);await wait(40);
    check(stage.querySelector('.rdFoldReveal')?.style.clipPath,'corner fold missing');
    touch('touchmove',box.width*.67,94,top);
    check(position()===saved,'corner committed before release');
    touch('touchend',box.width*.67,94,top);await settle();
    check(rdLayout.column===start+1 && position()!==saved,'corner gesture did not commit exactly one screen');
    check(!rdToolsShown,'turn opened reading controls');
  }
}

function run(scenario,reducedMotion){
  const bootstrap=`<base href="${assets.href}"><script>window.Android={ready(){},apiBase:()=>'',setBarsDark(){},useLibrary(){},setReadingImmersive(){},saveData(){return true},loadData(){return ''}};</script>`;
  const run=`<script>window.addEventListener('load',async()=>{try{await (${scenario.toString()})();document.title='PASS';}catch(e){document.title='FAILED '+e.message;}});</script>`;
  const page=join(dir,'reader.html');
  writeFileSync(page,readFileSync(new URL('index.html',assets),'utf8').replace('<head>','<head>'+bootstrap).replace('</body>',run+'</body>'));
  const result=spawnSync(chrome,['--headless','--disable-gpu','--no-first-run','--disable-background-networking',
    '--allow-file-access-from-files',...(reducedMotion?['--force-prefers-reduced-motion']:[]),'--user-data-dir='+join(dir,'profile'),
    '--virtual-time-budget=6000','--dump-dom',pathToFileURL(page).href],{encoding:'utf8',timeout:45000,maxBuffer:4*1024*1024});
  if(result.error)throw result.error;
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stdout.match(/<title>(.*?)<\/title>/)?.[1],'PASS');
}
try{
  run(verify,true);
  run(verifyCornerTurns,false);
  console.log('Reader verified: fixed pagination, reading positions, bookmarks, search, and interactive corner turns.');
}finally{rmSync(dir,{recursive:true,force:true});}
