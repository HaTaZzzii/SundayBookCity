// Chromium exercises the same contenteditable selection, IME paste and undo paths as the WebView.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

async function verify() {
  const check=(value,why)=>{if(!value)throw Error(why);};
  acSwitch({base:'',name:'reader'});
  const source='开头。\n他以经到家。\n\n重复。重复。\n她再次出们。';
  wrState.books=[{id:'wr-book',title:'旅人',author:'读者',color:'teal',chapters:[
    {id:'wr-first',title:'归家',body:source},{id:'wr-other',title:'次章',body:'次章原稿'}]}];
  wrSelectBook('wr-book');wrEdit('wr-first');
  check(!document.getElementById('wk-ai-text-open'),'local-only account shows cloud tools');
  window.wkAiAvailable=()=>true;
  const calls=[];let answer;
  window.wkAiRequest=async(kind,body,signal)=>{calls.push({kind,...body,signal});return answer;};
  wrSelectBook('wr-book');wrEdit('wr-first');
  async function runText() {
    const {dialog,tab}=wkText;
    check(!dialog.querySelector('.wkAiLoading'),tab+' showed a loader before submission');
    const pending=wkTextRun();
    const book=dialog.querySelector('.wkAiLoading[role="status"] .wkAiBook');
    check(dialog.open && dialog.querySelectorAll('.wkAiLoading').length===1 && book?.getBoundingClientRect().width>0,
      tab+' missing visible loading book or status');
    check(matchMedia('(prefers-reduced-motion: reduce)').matches ||
      book.getAnimations({subtree:true}).some(animation=>animation instanceof CSSAnimation && animation.playState==='running'),
      tab+' loading book is not animated');
    await pending;
    check(!book.isConnected && (wkText?.request || !document.querySelector('.wkAiLoading')),tab+' loader remained after request settled');
  }
  const field=()=>document.getElementById('wr-text');
  const text=()=>wrSurfaceText(field());
  function open(start,end=start) {
    const button=document.getElementById('wk-ai-text-open');
    if (start!==undefined) {
      field().focus();check(wkTextSelect(field(),start,end),'cannot select '+start+'–'+end);
      wrRememberEditorSelection(button);
    }
    button.click();
  }

  const screen=document.getElementById('screen');screen.style.width='320px';screen.style.height='640px';
  const toolbar=screen.querySelector('.wrDeskFoot');
  check(toolbar.scrollWidth<=toolbar.clientWidth+1 && toolbar.querySelectorAll('button').length===3,'editor toolbar overflow');
  open(2,9);
  check(wkText.dialog.scrollWidth<=wkText.dialog.clientWidth+1,'assistant overflow');
  check(wkText.tab==='polish' && wkTextSource(wkText)===source.slice(2,9),'cross-paragraph selection lost');
  answer={text:'句尾。\n新段落'};await runText();
  check(text()===source && calls.at(-1).text===source.slice(2,9),'preview changed the draft or sent surplus text');
  wkTextApply();
  check(!wkText && text()===source.slice(0,2)+answer.text+source.slice(9),'partial replacement');
  check(wrChapter().body===text() && document.getElementById('wk-text-saved'),'polish did not save');
  wkTextUndo();check(text()===source && wrChapter().body===source,'undo did not restore original paragraphs');

  open(2);check(wkText.tab==='proofread','no selection should show proofread');
  answer={issues:[
    {original:'以经',replacement:'已经',reason:'错字'},
    {original:'重复',replacement:'再次',reason:'重复出现，需手动定位'},
    {original:'出们',replacement:'出门办事',reason:'错字'}]};
  await runText();
  check(calls.at(-1).text===source,'proofreading should send only current chapter');
  wkTextApply(1);check(text()===source,'ambiguous change accepted');
  wkTextApply(0);wkTextApply(2);
  check(text()===source.replace('以经','已经').replace('出们','出门办事'),'individual corrections');
  check(wkText.dialog.open && wrChapter().body===text(),'autosave review');
  wkTextClose();wkTextUndo();check(text()===source.replace('以经','已经'),'undo last correction');

  const corrected=text();open(1,3);wkTextChange('generate');
  const description = document.getElementById('wk-description');
  description.value = '雨夜书店';description.dispatchEvent(new Event('input'));
  const openKind = () => {
    document.getElementById('wk-kind').click();
    return document.querySelector('dialog.wkPicker[open] [role="listbox"]');
  };
  let wheel = openKind();
  const choices = wheel.querySelectorAll('[role="option"]');
  const row = choices[0].getBoundingClientRect().height;
  check(getComputedStyle(wheel).scrollSnapType==='y mandatory' && row>=44,'wheel layout');
  choices[4].click();
  check(Math.abs(wheel.scrollTop-4*row)<2 && choices[4].getAttribute('aria-selected')==='true','last option cannot be centered');
  wkTextBack();
  check(wkText.kind==='场景描写' && document.activeElement.id==='wk-kind','back did not discard provisional choice');
  wheel=openKind();
  wheel.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}));
  wheel.closest('dialog').dispatchEvent(new Event('cancel',{cancelable:true}));
  check(wkText.kind==='场景描写' && wkText.dialog.open,'Escape closed assistant');
  wheel=openKind();wheel.scrollTop=2*row;
  wheel.closest('dialog').querySelector('[data-picker-confirm]').click();
  check(wkText.kind==='人物对话' && document.getElementById('wk-description').value==='雨夜书店' &&
    wkText.start===1 && wkText.end===3 && text()===corrected,'confirm lost description, original selection or draft');
  let rejectOldText;
  answer=new Promise((_,reject)=>rejectOldText=reject);
  const cancelledText=runText();
  wkText.dialog.querySelector('.wkAiCancel').click();
  check(calls.at(-1).signal.aborted && !wkText.request && !wkText.dialog.querySelector('.wkAiLoading') &&
    document.getElementById('wk-description').value==='雨夜书店' && wkText.kind==='人物对话','cancel lost description or type');
  answer={text:'“进来吧。”'};await runText();
  rejectOldText(Error('过期的错误'));await cancelledText;
  check(wkText.result===answer.text && !wkText.notice && wkText.dialog.querySelector('.wkTextResult').textContent===answer.text,
    'cancelled text request overwrote retry');
  check(calls.at(-1).text==='雨夜书店' && calls.at(-1).kind==='人物对话','generation request');
  wkTextApply();check(text()===corrected.slice(0,3)+answer.text+corrected.slice(3),'insertion destroyed selection');
  wkTextUndo();check(text()===corrected,'generation undo');
  open(1,3);answer={text:'修改'};await runText();wkTextClose();check(text()===corrected,'cancel changed chapter');

  // The editor can contain bare text, inline elements and empty paragraphs after native editing.
  field().innerHTML='本<span>章</span><div>正文<b>文字</b></div><div><br></div><div>末尾</div>';
  wrSurfaceInput(field());const mixed=text();
  for(let i=0;i<=mixed.length;i++)check(wkTextSelect(field(),i,i),'unmappable mixed paragraph '+i);

  const long='甲'.repeat(26000)+'。'+'乙'.repeat(6000)+'🍃'+'章末'.repeat(20000);
  const paragraph=document.createElement('div');paragraph.textContent=long;field().replaceChildren(paragraph);
  wrSurfaceInput(field());
  open(0);const parts=wkText.parts.slice();
  check(parts.length>1 && parts.every(p=>p.end-p.start<=32000) &&
    parts.map(p=>long.slice(p.start,p.end)).join('')===long,'large chapter split');
  const beforeNext=calls.length;
  wkTextChange('proofread',1);check(calls.length===beforeNext,'paging unexpectedly called AI');
  answer=Promise.reject(Error('当前离线'));await runText();check(wkText.notice==='当前离线' && text()===long,'failure discarded draft');
  answer={issues:[]};await runText();
  check(calls.at(-1).text===long.slice(parts[1].start,parts[1].end) && wkText.issues.length===0,'next segment did not retry correctly');
  wkTextClose();

  // Self-check sends the complete current chapter (including punctuation and
  // line breaks), irrespective of the current selection or proofreading part.
  open(0);wkTextChange('selfcheck');
  const blocked=calls.length;
  await wkTextRun();
  check(calls.length===blocked && wkText.dialog.querySelector('.wkTextPrimary').disabled,'selfcheck silently truncated a long chapter');
  wkTextClose();
  const prelude='初稿未公开的前文。'+'前'.repeat(1600)+'昨天他已离城。';
  field().textContent=prelude;wrSurfaceInput(field());
  wrEdit('wr-other');
  const chapter='雨。\n'.repeat(5000)+'天还未亮，他已经回来。';
  field().textContent=chapter;wrSurfaceInput(field());
  open(1,2);wkTextChange('selfcheck');
  check(wkText.dialog.scrollWidth<=wkText.dialog.clientWidth+1,'self-check sheet overflow');
  check(!document.getElementById('wk-check-previous').checked,'previous chapter was not opt-in');
  answer={findings:[]};await runText();
  check(calls.at(-1).task==='selfcheck' && calls.at(-1).text===chapter && !('notes' in calls.at(-1)) &&
    !('previous' in calls.at(-1)) && wkText.dialog.textContent.includes('未发现明显问题'),'self-check sent surplus context or omitted text');
  wkCheckReset();
  document.getElementById('wk-check-previous').click();
  const notes=document.getElementById('wk-check-notes');
  notes.value='归途至少三天。';notes.dispatchEvent(new Event('input'));
  const original='天还未亮，他已经回来。';
  answer={findings:[{category:'逻辑与时间线',original,reason:'时间不够。',reference:'昨天他已离城。',source:'上章片段',suggestion:'<img src="fake">'},
    {category:'重复与节奏',original:'雨。',reason:'重复',suggestion:'请核实'}]};
  await runText();
  check(calls.at(-1).previous===prelude.slice(-1500) && calls.at(-1).notes===notes.value,'incorrect optional context');
  check(!wkText.dialog.querySelector('img') && !wkText.dialog.querySelector('.wkTextPrimary') &&
    wkText.dialog.querySelectorAll('.wkCheckList button')[1].disabled,'check report exposes unsafe markup or actions');
  wkTextApply(0);wkCheckLocate(1);check(wkText && text()===chapter,'selfcheck changed the text or jumped to a nonunique passage');
  wkCheckLocate(0);
  check(!wkText && text()===chapter && window.getSelection().toString()===original,'selfcheck failed to locate the passage');
  open();wkTextChange('selfcheck');
  check(wkText.report?.length===2,'lost report on returning from location');
  wkCheckReset();
  let finishReview;
  answer=new Promise(r=>finishReview=r);
  const pendingReview=runText();
  wkTextChange('polish');
  check(!document.querySelector('.wkAiLoading'),'self-check animation survived tab switch');
  finishReview({findings:[]});await pendingReview;
  check(!wkText.report && calls.at(-1).signal.aborted,'late response after switching tabs');
  wkTextChange('selfcheck');
  answer=new Promise(r=>finishReview=r);
  const changedReview=runText();
  field().textContent='次章原稿';wrSurfaceInput(field());
  finishReview({findings:[]});await changedReview;
  check(!wkText.report && wkText.notice.includes('原文已变动'),'stale review shown after text changed');
  wkTextClose();
  wrEdit('wr-first');
  open(0);wkTextChange('selfcheck');check(!document.getElementById('wk-check-previous'),'first chapter leaked future text');
  wkTextClose();

  let finish;open(1,2);answer=new Promise(r=>finish=r);
  const running=runText();
  wrEdit('wr-other');
  check(!document.querySelector('.wkAiLoading'),'text animation survived navigation');
  finish({text:'过期'});await running;
  check(!wkText && text()==='次章原稿' && calls.at(-1).signal.aborted,'navigation accepted late request');
  open(0,1);answer={text:'错页'};await runText();
  acSwitch({base:'',name:'other'});
  wkTextApply();check(text()==='次章原稿','cross-account apply');
  wkAiTextLeave();

}
const assets=new URL('../app/src/main/assets/',import.meta.url);
const chrome=process.env.CHROME_BIN || (process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'google-chrome');
const dir=mkdtempSync(join(tmpdir(),'weekend-ai-editor-'));
try {
  const bootstrap='<base href="'+assets.href+'"><script>window.Android={ready(){},apiBase:()=>\'\',setBarsDark(){},useLibrary(){},setReadingImmersive(){},saveData(){return true},loadData(){return \'\'}};</script>';
  const run='<script>window.addEventListener("load",async()=>{try{await ('+verify.toString()+')();document.title="PASS";}catch(e){document.title="FAILED "+e.message;}});</script>';
  const html=readFileSync(new URL('index.html',assets),'utf8');
  const page=join(dir,'test.html');
  writeFileSync(page,html.replace('<head>','<head>'+bootstrap).replace('</body>',run+'</body>'));
  const result=spawnSync(chrome,['--headless','--disable-gpu','--no-first-run','--disable-background-networking','--allow-file-access-from-files',
    '--user-data-dir='+join(dir,'profile'),'--virtual-time-budget=5000','--dump-dom',pathToFileURL(page).href],{encoding:'utf8',timeout:45000,maxBuffer:4*1024*1024});
  if(result.error)throw result.error;
  assert.equal(result.status,0,result.stderr);assert.equal(result.stdout.match(/<title>(.*?)<\/title>/)?.[1],'PASS');
  console.log('AI editor verified: loading states, selection, partial proofread, chapter self-check, insertion, save, undo, cancellation and isolation.');
} finally {rmSync(dir,{recursive:true,force:true});}
