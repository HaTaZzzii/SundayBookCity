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

function verify(){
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
}

try{
  const bootstrap=`<base href="${assets.href}"><script>window.Android={ready(){},apiBase:()=>'',setBarsDark(){},useLibrary(){},setReadingImmersive(){},saveData(){return true},loadData(){return ''}};</script>`;
  const run=`<script>window.addEventListener('load',()=>{try{(${verify.toString()})();document.title='PASS';}catch(e){document.title='FAILED '+e.message;}});</script>`;
  const page=join(dir,'reader.html');
  writeFileSync(page,readFileSync(new URL('index.html',assets),'utf8').replace('<head>','<head>'+bootstrap).replace('</body>',run+'</body>'));
  const result=spawnSync(chrome,['--headless','--disable-gpu','--no-first-run','--disable-background-networking',
    '--allow-file-access-from-files','--force-prefers-reduced-motion','--user-data-dir='+join(dir,'profile'),
    '--dump-dom',pathToFileURL(page).href],{encoding:'utf8',timeout:45000,maxBuffer:4*1024*1024});
  if(result.error)throw result.error;
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stdout.match(/<title>(.*?)<\/title>/)?.[1],'PASS');
  console.log('Fixed-page layout passed: all text and glyphs visible, large fonts, tools, bookmarks, legacy positions and manuscripts.');
}finally{rmSync(dir,{recursive:true,force:true});}
