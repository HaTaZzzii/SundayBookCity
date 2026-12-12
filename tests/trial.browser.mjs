// Run the shipped trial under the public site's CSP in a fresh, local-only Chrome profile.
import {execFileSync} from 'node:child_process';
import {copyFileSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';

const chrome=process.env.CHROME_BIN||(process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'google-chrome');
const root=fileURLToPath(new URL('../',import.meta.url));
execFileSync(process.execPath,['scripts/build-trial.mjs','--check'],{cwd:root});
const dir=mkdtempSync(join(tmpdir(),'weekend-trial-'));
function verify(blocked) {
  const check=(ok,why)=>{if(!ok)throw Error(why);};
  const one=q=>document.querySelector(q);
  const click=q=>one(q).click();
  const dialog=one('#sample-reader');
  const scroll=one('#sample-reader .sample-scroll');
  const select=one('#sample-reader select');
  const books=Array.from(document.querySelectorAll('.sample-shelf button'));
  const current=()=>one('.sample-shelf [aria-pressed="true"]');
  const storageKey='weekend.trial.v1';
  check(books.length===3,'missing book list');
  if (!blocked && location.hash==='#resume') {
    check(current()===books[1] && one('.sample-paper.sample-dark'),'lost preferences after reload');
    check(one('.sample-read').textContent.includes('继续'),'missing resume');
    click('.sample-read');
    check(scroll.scrollTop>0 && select.selectedIndex===2,'chapter lost on reload');
    click('.sample-close');click('.sample-reset');
    check(!scroll.scrollTop && select.selectedIndex===0,'restart');
    scroll.scrollTop=scroll.scrollHeight;
    click('[data-next]');
    check(dialog.open && one('#sample-title').textContent==='钟表铺的雨','next title');
    click('[data-end]');
    check(!dialog.open && current()===books[2] && current().textContent.includes('已读完'),'finish');
    check(books[1].textContent.includes('已读完'),'previous story not recorded');
    return;
  }
  if(blocked)check(one('.sample-heading p').textContent.includes('仅在本页'),'disabled storage hint');
  for (let i=0;i<books.length;i++) {
    const b=trialBooks[i];
    books[i].click();
    check(current()===books[i] && one('.sample-prose p').textContent===b.sections[0].paragraphs[0],'opening mismatch');
    click('.sample-read');
    const text=Array.from(dialog.querySelectorAll('article p'),node=>node.textContent);
    check(JSON.stringify(text)===JSON.stringify(b.sections.flatMap(s=>s.paragraphs)),'changed or missing text');
    check(select.length===b.sections.length,'wrong chapter count');
    check(dialog.scrollWidth<=dialog.clientWidth+1 && scroll.scrollWidth<=scroll.clientWidth+1,'horizontal overflow');
    const cancel=new Event('cancel',{cancelable:true});dialog.dispatchEvent(cancel);
    check(!dialog.open && !document.documentElement.classList.contains('sample-reading'),'escape did not return to shelf');
  }
  books[1].click();click('.sample-read');
  const size=()=>parseFloat(getComputedStyle(dialog.querySelector('article p')).fontSize);
  const before=size();
  click('#sample-reader [data-change="1"]');check(size()>before,'font increase');
  click('#sample-reader [data-theme]');check(dialog.classList.contains('sample-dark'),'night');
  select.selectedIndex=2;select.dispatchEvent(new Event('change'));
  check(scroll.scrollTop>0 && select.selectedIndex===2,'chapter jump');
  click('#sample-reader [data-change="-1"]');
  check(size()===before && select.selectedIndex===2,'text scaling changed chapter');
  const position=scroll.scrollTop;
  click('.sample-close');click('.sample-read');
  check(Math.abs(position-scroll.scrollTop)<3,'resume position');
  click('.sample-close');
  if(!blocked){
    const record=JSON.parse(localStorage.getItem(storageKey));
    check(record.book===trialBooks[1].id && record.positions[record.book].percent>0,'missing progress');
    check(!JSON.stringify(record).includes('山脚'),'stored prose');
  }
}
try{
  const site=join(root,'website');
  for(const file of ['site.js','site.css','trial.js','trial.css','trial-books.js'])copyFileSync(join(site,file),join(dir,file));
  symlinkSync(join(site,'assets'),join(dir,'assets'),'dir');
  const caddy=readFileSync(join(root,'server/deploy/weekend-reader-site.caddyfile'),'utf8');
  // frame-ancestors must be a server header. Use the source restrictions in the test document.
  const policy=caddy.match(/Content-Security-Policy "([^"]+)"/)[1].replace("; frame-ancestors 'none'",'');
  const html=readFileSync(join(site,'index.html'),'utf8')
    .replace('<head>',`<head><meta http-equiv="Content-Security-Policy" content="${policy}"><script src="before.js"></script>`)
    .replace('</body>','<script src="after.js"></script></body>');
  const page=join(dir,'index.html');
  writeFileSync(page,html);
  writeFileSync(join(dir,'before.js'),`const violations=[];
    document.addEventListener('securitypolicyviolation',e=>violations.push(e.violatedDirective));
    const blocked=location.hash==='#blocked';
    if(blocked)Object.defineProperty(window,'localStorage',{get(){throw new DOMException('Unavailable','SecurityError');}});`);
  writeFileSync(join(dir,'after.js'),`window.addEventListener('load',()=>{
    try{(${verify.toString()})(blocked);
      setTimeout(()=>document.title=violations.length?'CSP failure '+violations.join(','):'PASS',50);
    }catch(e){document.title=e.message+' '+e.stack;}
  });`);
  for(const hash of ['#trial','#resume','#blocked']){
    const html=execFileSync(chrome,['--headless','--no-first-run','--disable-gpu','--disable-background-networking',
      '--allow-file-access-from-files','--user-data-dir='+join(dir,'profile'),'--window-size=520,690',
      '--virtual-time-budget=1500','--dump-dom',pathToFileURL(page).href+hash],{encoding:'utf8',timeout:35000,stdio:['ignore','pipe','pipe']});
    assert.equal(html.match(/<title>([\s\S]*?)<\/title>/)?.[1],'PASS',hash+' '+html.match(/<title>([\s\S]*?)<\/title>/)?.[1]);
  }
  console.log('Trial verified: shared text, CSP, three stories, night mode, type scale, chapters and local resume.');
}finally{rmSync(dir,{recursive:true,force:true});}
