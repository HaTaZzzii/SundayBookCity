import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

async function verify(){
  const check=(ok,reason)=>{if(!ok)throw Error(current+' — '+reason);};
  const find=q=>document.querySelector(q),screen=find('#screen');
  check(current==='splash' && screen.querySelectorAll('button').length===1,'expected one splash');
  find('.ac-splash').click();
  check(current==='login' && !find('.ac-splash'),'tap to enter');
  find('.ac-entry-links button').click();check(current==='register','registration link');
  acGo('login');
  find('.ac-entry-links button:last-child').click();check(current==='recover','password recovery link');
  acGo('login');
  const password=find('#ac-password');
  check(password.type==='password','mask by default');
  find('.ac-reveal').click();check(password.type==='text','reveal password');
  find('#ac-user').value='reader';password.value='invalid';
  await acSignIn(find('.ac-login form'));
  check(!find('#ac-message').hidden && current==='login','login errors must still be visible');

  acSwitch({base:'',name:'reader'});acGo('home');
  rdState().books=Array.from({length:60},(_,i)=>({
    id:(i+1).toString(16).padStart(64,'0'),title:'书架示例 '+(i+1),author:'周末',
    pageCount:1,kind:'TXT',chapters:[{start:0,title:'开篇'}]
  }));
  go('home');
  const home=find('.rdHome'),action=find('.rdImportAction'),start=action.getBoundingClientRect();
  check(action.innerText.includes('导入'),'visible import label');
  home.scrollTop=home.scrollHeight;
  const end=action.getBoundingClientRect();
  check(home.scrollTop>1000 && end.top===start.top,'import scrolled away with books');
  check(action.contains(document.elementFromPoint(end.x+end.width/2,end.y+end.height/2)),'import hidden behind other elements');
  action.click();check(current==='importBook','header import');
  await new Promise(resolve=>setTimeout(resolve,1000));
  check(current==='importBook','splash timer interrupted navigation');
  go('home');find('.rdShelfActions button').click();check(current==='importBook','footer import');
  go('me');
  const rows=[...document.querySelectorAll('.ac-services .ac-row')];
  check(rows.at(-2).innerText.includes('注销账号') && rows.at(-1).innerText.includes('退出登录'),'account action order');
  rows.at(-1).click();check(current==='logout','logout confirmation');
  await acLogout(find('.ac-submit'));
  check(current==='login' && find('#ac-message').hidden && !find('#ac-message').textContent,'unexpected message on logout');
  check(find('#ac-user').value==='reader' && find('#ac-password').type==='password' && !find('#ac-password').value,'credentials after logout');
}

const chrome=process.env.CHROME_BIN||(process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'google-chrome');
const dir=mkdtempSync(join(tmpdir(),'weekend-entry-'));
try{
  const assets=new URL('../app/src/main/assets/',import.meta.url);
  const bootstrap=`<base href="${assets.href}"><meta http-equiv="Content-Security-Policy" content="connect-src 'none'">
    <script>const records=new Map();
    window.Android={
      ready(){},apiBase:()=>'',setReadingSurface(){},useLibrary(){},
      saveData(k,v){records.set(k,v);return true;},loadData:k=>records.get(k)||''
    };</script>`;
  const run=`<script>window.addEventListener('load',async()=>{
    try{await (${verify.toString()})();document.title='PASS';}catch(e){document.title='FAILED '+e.stack;}
  });</script>`;
  const page=join(dir,'entry.html');
  writeFileSync(page,readFileSync(new URL('index.html',assets),'utf8').replace('<head>','<head>'+bootstrap).replace('</body>',run+'</body>'));
  const result=spawnSync(chrome,['--headless','--window-size=390,844','--disable-gpu','--no-first-run','--disable-background-networking',
    '--allow-file-access-from-files','--force-prefers-reduced-motion','--user-data-dir='+join(dir,'profile'),
    '--virtual-time-budget=5000','--dump-dom',pathToFileURL(page).href],{encoding:'utf8',timeout:45000,maxBuffer:4*1024*1024});
  if(result.error)throw result.error;
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stdout.match(/<title>([\s\S]*?)<\/title>/)?.[1],'PASS');
  console.log('Entry verified: launch, login, account actions and import on a long bookshelf.');
}finally{rmSync(dir,{recursive:true,force:true});}
