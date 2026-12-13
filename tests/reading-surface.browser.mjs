// Compare the real CSS surfaces against the colors requested from Android.
// Native insets and icon contrast additionally need a device with a cutout.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

async function verify(){
  const check=(ok,reason)=>{if(!ok)throw Error(current+' — '+reason);};
  const find=q=>document.querySelector(q),screen=find('#screen');
  const color=target=>{
    const css=getComputedStyle(typeof target==='string'?find(target):target).backgroundColor;
    check(/^rgb\(/.test(css),'expected opaque paper but got '+css);
    const [r,g,b]=css.match(/\d+/g).map(Number);
    return (r<<16)|(g<<8)|b;
  };
  async function expect(page,top=page,bottom=page,fullscreen=true){
    await Promise.resolve(); // Class changes such as opening the listener are observed in place.
    const expected=[page,top,bottom,fullscreen];
    check(surface && expected.every((v,i)=>surface[i]===v),'expected '+expected+' received '+surface);
    check(color(screen)===page && color(document.body)===page && color(document.documentElement)===page,
      'WebView bounds do not match the page');
  }
  async function ordinary(){
    await Promise.resolve();
    check(surface.join()===[0xf5f7fc,0xf5f7fc,0xf5f7fc,false].join(),'ordinary page retained reader edges');
    check([screen,document.body,document.documentElement].every(node=>!node.style.backgroundColor),'inline background leaked');
  }

  check(current==='splash' && color(screen)===0x14265b && color('.ac-splash')===0x14265b,'launch surface');
  find('.ac-splash').click();
  check(current==='login','first navigation');
  await ordinary();
  acSwitch({base:'',name:'reader'});go('home');await ordinary();
  screen.style.width='360px';screen.style.height='690px';
  rdOpen('sample-ferry');
  const papers=new Set();
  for(const theme of ['paper','mist','dark']){
    if(theme!=='paper'){
      go('readSettings');
      const choices=[...document.querySelectorAll('.rdSwatches button')];
      choices.find(button=>button.querySelector('.'+rdSkin(theme))).click();
      const panel=color('.rdPanel');
      await expect(panel,panel,panel,false);
      find('.rdPanel .primary.rdWide').click();
    }
    check(find('.rdReading').classList.contains(rdSkin(theme)),'reader theme '+theme);
    const paper=color('.rdPageStage');
    papers.add(paper);
    check(color('.rdReading')===paper,'reading margins');
    await expect(paper);
    rdToggleTools();
    await expect(paper,color('.rdReadHead'),color('.rdReadFoot'),false);
    wkListenOpen();
    await expect(paper,color('.rdReadHead'),color('.wkListener'),false);
    rdToggleTools();
    await expect(paper,paper,color('.wkListener'));
    wkListenClose();
    await expect(paper);
    go('toc');
    const panel=color('.rdPanel');
    await expect(panel,panel,panel,false);
    handleBack();
    await expect(paper);
  }
  check(papers.size===3,'expected three distinct rendered papers');
  const dark=color('.rdPageStage');
  rdOpen('sample-clock');await expect(dark);
  check(find('.rdReadBody').dataset.book==='sample-clock','wrong book');
  const old=find('.rdReading');
  rdToggleTools();go('home');
  old.classList.add('rdToolsHidden');
  await ordinary(); // A pending observer for the removed reader must not repaint home.

  wrState.books=[{id:'wr-test',title:'清晨',author:'周',color:'teal',
    chapters:[{id:'wr-one',title:'湖边',body:'水面上有一只小船。'.repeat(12)}]}];
  wrOpenPreviewFromShelf('wr-test');
  const manuscript=color('.rdPageStage');
  await expect(manuscript);
  rdToggleTools();
  wkListenOpen();await expect(manuscript,color('.topbar'),color('.wkListener'),false);
  wkListenClose();rdToggleTools();await expect(manuscript);
  wrPreview('chapters');
  const draft=color('.rdPageStage');
  await expect(draft,color('.topbar'),color('.wrDraftPreview .rdReadFoot'),false);
  wkListenOpen();await expect(draft,color('.topbar'),color('.wkListener'),false);
  wrTogglePreviewToc();wrTogglePreviewToc();
  await expect(draft,color('.topbar'),color('.wrDraftPreview .rdReadFoot'),false);
  go('home');await ordinary();

  rdOpen('sample-ferry');await expect(dark);
  acSwitch({base:'',name:'second'});go('home');await ordinary();
  rdOpen('sample-ferry');await expect(color('.rdPageStage'));
  check(surface[0]!==dark,'new account retained dark paper');
  acSwitch(null);go('login');await ordinary();
}

const chrome=process.env.CHROME_BIN||(process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'google-chrome');
const dir=mkdtempSync(join(tmpdir(),'weekend-reading-surface-'));
try{
  const assets=new URL('../app/src/main/assets/',import.meta.url);
  const bootstrap=`<base href="${assets.href}"><meta http-equiv="Content-Security-Policy" content="connect-src 'none'">
    <script>const records=new Map();let surface;
    window.Android={
      ready(){},apiBase:()=>'',setReadingSurface(...args){surface=args;},useLibrary(){},
      saveData(k,v){records.set(k,v);return true;},loadData:k=>records.get(k)||''
    };</script>`;
  const run=`<script>window.addEventListener('load',async()=>{
    try{await (${verify.toString()})();document.title='PASS';}catch(e){document.title='FAILED '+e.stack;}
  });</script>`;
  const page=join(dir,'surface.html');
  writeFileSync(page,readFileSync(new URL('index.html',assets),'utf8').replace('<head>','<head>'+bootstrap).replace('</body>',run+'</body>'));
  const result=spawnSync(chrome,['--headless','--disable-gpu','--no-first-run','--disable-background-networking',
    '--allow-file-access-from-files','--force-prefers-reduced-motion','--user-data-dir='+join(dir,'profile'),
    '--virtual-time-budget=5000','--dump-dom',pathToFileURL(page).href],{encoding:'utf8',timeout:45000,maxBuffer:4*1024*1024});
  if(result.error)throw result.error;
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stdout.match(/<title>([\s\S]*?)<\/title>/)?.[1],'PASS');
  console.log('Reading surfaces verified: paper, mist, dark, playback, panels, previews and exiting to ordinary pages.');
}finally{rmSync(dir,{recursive:true,force:true});}
