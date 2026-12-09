// Exercise the actual cover form, gallery, canvas and native save lifecycle with a local image.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

async function verify() {
  const check=(value,why)=>{if(!value)throw Error(why);};
  acSwitch({base:'',name:'reader'});
  const fixture=document.createElement('canvas');
  fixture.width=256;fixture.height=192;
  const pixels=fixture.getContext('2d');pixels.fillStyle='#897';pixels.fillRect(0,0,256,192);
  const jpg=fixture.toDataURL('image/jpeg');
  const calls=[],writes=[];
  let answer={image:jpg};
  window.wkAiAvailable=()=>true;
  window.wkAiRequest=async(type,body,signal)=>{calls.push({type,body,signal});return answer;};
  async function generateArt() {
    const {dialog,kind}=wkArt;
    check(!dialog.querySelector('.wkAiLoading'),kind+' showed a loader before submission');
    const pending=wkArtGenerate();
    const book=dialog.querySelector('.wkAiLoading[role="status"] .wkAiBook');
    check(dialog.open && dialog.querySelectorAll('.wkAiLoading').length===1 && book?.getBoundingClientRect().width>0,
      kind+' missing visible loading book or status');
    check(matchMedia('(prefers-reduced-motion: reduce)').matches ||
      book.getAnimations({subtree:true}).some(animation=>animation instanceof CSSAnimation && animation.playState==='running'),
      kind+' loading book is not animated');
    await pending;
    check(!book.isConnected && (wkArt?.request || !document.querySelector('.wkAiLoading')),kind+' loader remained after request settled');
  }
  window.Android.createDocument=(...args)=>writes.push(args);

  wrNew();
  const title=document.getElementById('wr-new-title');title.value='山雨';wrNewCoverLive();
  check(document.querySelector('.wrPickCover') && document.querySelector('.wkArtCoverButton'),'album and AI cover');
  document.querySelector('.wkArtCoverButton').click();
  wkArt.prompt='雾里的旧书店';await generateArt();
  check(wkArt.dialog.open && !wrCoverDraft.coverImage && title.value==='山雨','cover preview changed work');
  const dimensions=async data=>{const image=new Image();image.src=data;await image.decode();return [image.width,image.height].join('x');};
  check(await dimensions(wkArt.image)==='360x510','cover size');
  check(JSON.stringify(calls[0].body)===JSON.stringify({kind:'cover',prompt:'雾里的旧书店'}),'cover prompt included work metadata');
  wkArtUse();check(!wkArt && wrCoverDraft.coverImage && !wrState.books.length,'cover accepted before create');
  wrCreate({preventDefault(){}});
  const book=wrState.books[0],id=book.id,originalCover=book.coverImage;
  wrOpenBook(id);wrEditCover();wkOpenArt('cover');wkArt.prompt='另一个画面';
  answer=Promise.reject(Error('当前离线'));await generateArt();
  check(wkArt.message==='当前离线' && !wkArt.image && !wkArt.request,'cover failure did not restore the form');
  let finishOld,finishRetry;
  answer=new Promise(resolve=>finishOld=resolve);
  const cancelledCover=generateArt();
  wkArt.dialog.querySelector('.wkAiCancel').click();
  check(calls.at(-1).signal.aborted && !wkArt.request && !wkArt.dialog.querySelector('.wkAiLoading') &&
    document.getElementById('wk-art-prompt').value==='另一个画面','cover cancel lost prompt or kept loader');
  const retryPrompt=document.getElementById('wk-art-prompt');
  retryPrompt.value='林间木屋';retryPrompt.dispatchEvent(new Event('input'));
  answer=new Promise(resolve=>finishRetry=resolve);
  const retryCover=generateArt(),retrySignal=calls.at(-1).signal;
  finishOld({image:jpg});await cancelledCover;
  check(wkArt.request?.signal===retrySignal && !retrySignal.aborted && wkArt.dialog.querySelector('.wkAiLoading') &&
    !wkArt.image && !wkArt.message,'late cover response disturbed the next request');
  answer={image:jpg};finishRetry(answer);await retryCover;
  check(wkArt.image && wkArt.imagePrompt==='林间木屋' && wkArt.dialog.querySelector('.wkArtPreview'),
    'cover retry did not produce its own preview');
  handleBack();check(!wkArt && wrBook().coverImage===originalCover && current==='editCover','back discarded cover preview');
  wrOpenBook(id);
  document.querySelector('.wkArtBookButton').click();wkArt.prompt='背着画架的旅人';await generateArt();
  check(await dimensions(wkArt.image)==='256x192','portrait proportions');
  check(!book.characters && wkArt.image && calls.at(-1).body.kind==='character','preview added unaccepted illustration');
  wkArtSavePhone();check(writes.length===1 && writes[0][1]==='image/jpeg' && writes[0][3]===wrOwnerKey,'native JPEG export');
  check(!wkArt.message.includes('已保存'),'reported success prematurely');
  window.documentSaved(false,'已取消');check(wkArt.message.includes('取消') && !book.characters,'cancel is not a save');
  wkArtUse();check(book.characters.length===1 && document.querySelector('[data-art-count]').textContent==='1 张','gallery save');
  wkArtClose();wkOpenArt('character');
  const thumb=wkArt.dialog.querySelector('.wkArtGrid button');thumb.click();check(wkArt.selected===book.characters[0].id,'reopen previously accepted portrait');
  wkArtSavePhone();
  const context=capturePicker();wkArtClose();wrFileRequest=null;
  check(resumePicker(context) && wrFileRequest?.kind==='characterImage' && wkArt.dialog.open,'restore native save after recreation');
  window.documentSaved(true,'');check(wkArt.message.includes('已保存到手机'),'missing native write confirmation');
  wkArt.prompt='准备用于稍后保存';await generateArt();
  const origSave=Android.saveData;Android.saveData=()=>false;wkArtUse();Android.saveData=origSave;
  check(wkArt.message.includes('失败') && wrBook().characters.length===1,'disk error appended a portrait');
  wkArtSelect(wrBook().characters[0].id);window.confirm=()=>true;wkArtRemove();
  check(wrBook().characters.length===0 && wkArt.message.includes('已移除'),'remove gallery item');

  wkArt.prompt='远处的渔人';await generateArt();wkArtUse();
  wrState.books[0]={...wrBook(),characters:[]};go('chapters');
  check(!wkArt.saved && !wkArt.selected && !wkArt.dialog.querySelector('.wkArtPreview'),'remote removal left stale gallery preview');
  let finish;answer=new Promise(r=>finish=r);wkArt.prompt='晚来的结果';const pending=generateArt();
  wkArtGenerate();const count=calls.length;
  go('studio');
  check(!document.querySelector('.wkAiLoading'),'art animation survived navigation');
  finish({image:jpg});await pending;
  check(!wkArt && !wrBook().characters.length && calls.at(-1).signal.aborted && calls.length===count,'late result after navigation');
}
const assets=new URL('../app/src/main/assets/',import.meta.url);
const chrome=process.env.CHROME_BIN || (process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'google-chrome');
const dir=mkdtempSync(join(tmpdir(),'weekend-ai-art-'));
try {
  const bootstrap='<base href="'+assets.href+'"><script>const disk=new Map();window.Android={ready(){},apiBase:()=>\'\',setBarsDark(){},useLibrary(){},setReadingImmersive(){},saveData(k,v){disk.set(k,v);return true},loadData:k=>disk.get(k)||\'\'};</script>';
  const run='<script>window.addEventListener("load",async()=>{try{await ('+verify.toString()+')();document.title="PASS";}catch(e){document.title="FAILED "+e.message;}});</script>';
  const page=join(dir,'test.html');
  writeFileSync(page,readFileSync(new URL('index.html',assets),'utf8').replace('<head>','<head>'+bootstrap).replace('</body>',run+'</body>'));
  const result=spawnSync(chrome,['--headless','--disable-gpu','--no-first-run','--disable-background-networking','--allow-file-access-from-files',
    '--user-data-dir='+join(dir,'profile'),'--virtual-time-budget=10000','--dump-dom',pathToFileURL(page).href],{encoding:'utf8',timeout:45000,maxBuffer:4*1024*1024});
  if(result.error)throw result.error;
  assert.equal(result.status,0,result.stderr);assert.equal(result.stdout.match(/<title>(.*?)<\/title>/)?.[1],'PASS');
  console.log('AI art verified: loading states, picture previews, cover selection, gallery, file picker, cancellations and account-scoped writes.');
} finally {rmSync(dir,{recursive:true,force:true});}
