// Exercise form submission, shelf preferences and dismissal in the real WebView assets.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

async function verify(){
  const check=(ok,why)=>{if(!ok)throw Error(why);};
  const item=selector=>document.querySelector(selector);
  const dialog=()=>item('dialog.wkPicker[open]');
  const selected=()=>dialog().querySelector('[aria-selected=true]').textContent;
  const key=key=>dialog().querySelector('[role=listbox]').dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true}));
  const saved=new Map();
  Android.saveData=(k,v)=>{saved.set(k,v);return true;};
  Android.loadData=k=>saved.get(k)||'';
  acSwitch({base:'',name:'reviewer'});
  // The empty shelf offers sample reading. Sort is available on a populated shelf.
  rdState().books=['乙','甲'].map((title,i)=>({
    id:String(i+1).repeat(64),title,author:'测试',kind:'TXT',pageCount:1,chapters:[{start:0,title:'正文'}],added:2-i
  }));
  go('home');
  check(item('.rdSort').getClientRects().length>0,'sort trigger visible');
  item('.rdSort').click();
  check(selected()==='上架顺序','initial sort');
  key('End');
  check(selected()==='书名排序' && rdState().order==='recent','selection changed state before confirmation');
  dialog().click();
  check(!dialog() && rdState().order==='recent' && document.activeElement===item('.rdSort'),'backdrop cancel');
  item('.rdSort').click();
  key('ArrowDown');key('Enter');
  check(!dialog() && rdState().order==='name' && item('.rdSort').textContent.includes('书名排序'),'confirm sort');
  item('.rdSort').click();
  check(selected()==='书名排序','confirmed sort not centered on reopen');
  check(handleBack() && current==='home' && !dialog(),'back should only dismiss the wheel');

  go('feedback');
  const category=item('#ac-category'), form=category.form, note=item('#ac-feedback');
  note.value='希望可以设置定时关闭。';
  category.click();
  check(form.elements.category.value==='使用问题' && !form.querySelector('select'),'native feedback selector');
  key('End');
  dialog().querySelector('[data-picker-cancel]').click();
  check(category.value==='使用问题' && note.value && document.activeElement===category,'cancel lost form state');
  category.click();
  [...dialog().querySelectorAll('[role=option]')].find(o=>o.textContent==='功能建议').click();
  dialog().querySelector('[data-picker-confirm]').click();
  check(category.value==='功能建议' && category.textContent==='功能建议' && note.value && current==='feedback','feedback choice');
  await acSendFeedback(form);
  const [record]=acRead(acLocalKey('auth.feedback'),[]);
  check(current==='feedbackDone' && record.category==='功能建议' && record.content===note.value,'submitted feedback');
  go('feedback');item('#ac-category').click();key('End');
  acSwitch(null);
  check(!dialog(),'account switch left a stale picker');
}

const assets=new URL('../app/src/main/assets/',import.meta.url);
const chrome=process.env.CHROME_BIN || (process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'google-chrome');
const dir=mkdtempSync(join(tmpdir(),'weekend-picker-'));
try {
  const bootstrap='<base href="'+assets.href+'"><script>window.Android={ready(){},apiBase(){return ""},setBarsDark(){},useLibrary(){},setReadingImmersive(){},saveData(){return true},loadData(){return ""}};</script>';
  const run='<script>window.addEventListener("load",async()=>{try{await ('+verify.toString()+')();document.title="PASS";}catch(e){document.title="FAILED "+e.message;}});</script>';
  const page=join(dir,'test.html');
  writeFileSync(page,readFileSync(new URL('index.html',assets),'utf8').replace('<head>','<head>'+bootstrap).replace('</body>',run+'</body>'));
  const result=spawnSync(chrome,['--headless','--disable-gpu','--no-first-run','--disable-background-networking','--allow-file-access-from-files',
    '--user-data-dir='+join(dir,'profile'),'--virtual-time-budget=6000','--dump-dom',pathToFileURL(page).href],{encoding:'utf8',timeout:45000});
  if(result.error)throw result.error;
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stdout.match(/<title>(.*?)<\/title>/)?.[1],'PASS');
  console.log('Picker verified: shelf sorting, feedback selection and submission, keyboard controls, cancellation and logout.');
}finally{rmSync(dir,{recursive:true,force:true});}
