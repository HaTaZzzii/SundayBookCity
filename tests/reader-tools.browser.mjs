// Real WebView-like ranges, paginated columns, controls and focus. Native storage and speech are simulated.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

async function verify(){
  const check=(ok,message)=>{if(!ok)throw Error(message);};
  const el=q=>document.querySelector(q);
  const click=q=>{const button=el(q);check(button&&!button.disabled,'missing button '+q);button.click();};
  const screen=el('#screen');
  const events=[];
  window.wkMeasure=(...args)=>events.push(args);
  const signal=kind=>events.filter(([action])=>action===kind).length;
  const first={base:'',name:'reader'},other={base:'',name:'other'};
  acSwitch(first);go('home');
  screen.style.width='320px';screen.style.height='540px';
  rdOpen(rdSampleBook.id);rdToggleTools();
  const fits=()=>{
    for(const node of document.querySelectorAll('#screen,.rdPanel,.rdReading,.rdReadHead,.rdReadFoot,.wkListener,.rdPad')){
      check(node.scrollWidth<=node.clientWidth+1,'horizontal overflow '+current+' '+node.className);
    }
  };
  fits();
  click('[onclick="rdNotebook()"]');
  check(current==='notebook' && rdNoteCount()===0,'open notebook');
  click('.rdNoteBookIntro button');
  click('details button:nth-of-type(3)');
  click('.rdNotePalette button:nth-child(2)');
  const field=el('#rdAnnotation');
  field.value='<b>读到此处</b>';
  const save=Android.saveData;
  Android.saveData=()=>false;
  click('#rdNoteForm [type=submit]');
  check(!rdNoteCount() && !signal('note_create') && el('#rdNoteError').textContent,'failed write lost form');
  Android.saveData=save;
  check(handleBack()&&!el('#rdNoteConfirm').hidden,'discard warning');
  check(handleBack()&&el('#rdNoteConfirm').hidden&&field.value.includes('读到此处'),'keep edits');
  click('#rdNoteForm [type=submit]');
  check(rdNoteCount()===1 && signal('note_create')===1,'new note');
  check(el('.rdNoteRow p').textContent===field.value&&!el('.rdNoteRow p b'),'annotation HTML');
  const sentence=el('.rdNoteRow blockquote').textContent;
  check(sentence.startsWith('山脚的邮局'),'picked wrong sentence');
  fits();rdFilterNotes('山脚');check(el('.rdNoteRow'),'search excerpt');
  rdFilterNotes('此处');check(el('.rdNoteRow'),'search comment');
  rdFilterNotes('山窗');check(el('.rdNoteRow'),'search title');
  rdFilterNotes('no-match');check(!el('.rdNoteRow'),'search mismatch');
  rdFilterNotes('');
  click('.rdNoteRow footer button');
  const highlight=i=>CSS.highlights.get('rd-ink-'+i)?.values().next().value;
  check(highlight(1)?.toString()===sentence && rdLayout.flow.textContent.slice(rdLayout.focus).startsWith(sentence),'note anchor drift');
  // Select text across two paragraphs, without losing the reader's raw UTF-16 offsets.
  const start=rdLayout.flow.textContent.indexOf('蓝布'),end=rdLayout.flow.textContent.indexOf('田埂');
  const phrase=rdLayout.flow.textContent.slice(start,end);
  const selection=getSelection();selection.removeAllRanges();selection.addRange(rdLayout.index.span(start,end));
  document.dispatchEvent(new Event('selectionchange'));
  check(!el('.rdQuoteButton').hidden,'no selection action');
  click('.rdQuoteButton');
  check(el('#rdNoteForm blockquote').textContent===phrase,'wrong selection');
  click('#rdNoteForm [type=submit]');
  check(rdNoteCount()===2 && signal('note_create')===2,'save selected text');
  click('.rdNoteRow header button');
  el('#rdAnnotation').value='后来再次读到这里';
  click('#rdNoteForm [type=submit]');
  check(signal('note_create')===2 && el('.rdNoteRow p').textContent==='后来再次读到这里','edit must replace');
  acSwitch(other);go('home');rdNotebook('home');
  check(!rdNoteCount()&&!el('.rdNoteRow')&&!CSS.highlights.has('rd-ink-1'),'cross-account leak');
  acSwitch(first);go('home');rdNotebook('home');
  check(rdNoteCount()===2,'local restore');
  click('.rdNoteRow header button');click('.rdRemoveNote');
  check(rdNoteCount()===2,'premature deletion');
  click('#rdNoteConfirm .rdRemoveNote');
  check(rdNoteCount()===1&&el('.rdNoteRow blockquote').textContent===sentence,'removed wrong note');
  handleBack();check(current==='home','notebook back');
  rdOpen(rdSampleBook.id);rdToggleTools();
  go('toc');fits();
  const filter=el('.rdContentsTools input');filter.value='松林';rdFilterChapters();
  check(document.querySelectorAll('.rdTocList button').length===1,'filter chapters');
  click('#rdReverse');rdLocateChapter();
  check(el('.rdTocList button').textContent.includes('下山以后'),'reverse chapters');
  click('.rdTocList button');check(rdLocation(rdCurrentBook()).page===10,'wrong chapter');
  rdSeekBook(0);
  check(rdLocation(rdCurrentBook()).page===0,'seek start');
  rdSeekBook(100);check(rdPercent(rdCurrentBook())===100,'seek end');
  rdToggleMark();go('bookmarks');click('.rdBookmarkLine .rdIco');
  check(rdState().marks[rdSampleBook.id].length===1,'premature mark deletion');
  click('.rdBookmarkLine .rdIco');
  check(!rdState().marks[rdSampleBook.id].length,'mark deletion failed');
  go('readSettings');fits();
  click('.rdSwatches button:last-child');click('.rdSeg button:last-child');
  click('[onclick*="face"][onclick*="sans"]');click('[onclick*="motion"][onclick*="instant"]');
  handleBack();
  check(current==='nightReader' && el('.rdTextBody.rdSans') && rdState().size===28&&!rdMotionEnabled(),'settings');
  fits();rdStartSearch();await rdFind('山');rdJumpHit(0);
  click('[aria-label="下一处匹配"]');check(rdActiveHit.index===1,'next match');
  click('[aria-label="上一处匹配"]');check(rdActiveHit.index===0,'previous match');
  click('[aria-label="结束查找"]');check(!el('.rdSearchHit')&&!el('.rdHitBar'),'close search');
  const id='d'.repeat(64);
  rdState().books=[{id,title:'长篇',kind:'TXT',author:'河',pageCount:25,noChapters:true,chapters:[]}];
  Android.readPage=(_,page)=>page===0?'河'.repeat(36):'长篇第'+page+'节。';
  rdOpen(id);rdStartSearch();await rdFind('河');rdJumpHit(29);
  await rdNextHit();check(rdActiveHit.index===30 && signal('book_search')===2,'next batch');
  let stops=0;
  Object.assign(Android,{speechInit(){wkSpeechNative('ready','',true);},speechStop(){stops++;},
    speechSay(text,rate,id){wkSpeechNative('start',id);}});
  rdGoPage(0);wkListenOpen();wkListenToggle();fits();
  click('[data-wk-timer]');
  click('dialog [role=option]:nth-child(2)');click('[data-picker-cancel]');
  check(!wkListen.timer && wkListen.active && !stops,'cancel timer');
  click('[data-wk-timer]');click('dialog [role=option]:nth-child(2)');click('[data-picker-confirm]');
  const endTime=wkListen.timer.end;
  check(signal('listen_timer')===1 && wkListen.timer.minutes===5,'set timer');
  wkListenSeek(wkListen.items.length-1);
  wkSpeechNative('done',wkListen.token);
  check(wkListen.active && wkListen.timer.end===endTime,'timer dropped across 24-part boundary');
  wkListen.timer.end=Date.now()-1;
  const token=wkListen.token;
  wkListenTick(wkListen);wkSpeechNative('done',token);
  check(wkListen.timerDone&&!wkListen.active&&!wkListen.timer,'timer did not stop');
  wkListenToggle();check(wkListen.active&&!wkListen.timerDone,'no restart after timer');
  wkListenClose();rdBack();
  check(!JSON.stringify(events).includes('读到此处'),'private annotation reported');
  const reader={base:'',name:'short-stories'};
  acSwitch(reader);go('discover');
  const totalTime=()=>Object.values(wkDays().days).reduce((sum,item)=>sum+item.seconds,0);
  const storedRead=Android.readPage;
  let nativeReads=0;
  Android.readPage=()=>{nativeReads++;return '本机藏书';};
  for(const [id,word] of [['sample-ferry','琴盒'],['sample-clock','水花']]){
    const story=wkShortBook(id);
    if(!el('.wkShorts button[data-book="'+id+'"]'))click('.wkPaperMinor');
    click('.wkShorts button[data-book="'+id+'"]');
    check(rdCurrentBook().id===id&&rdLayout.flow.textContent.includes(story.parts[0].split('\n')[0]),'short story '+id);
    rdStartSearch();await rdFind(word);rdJumpHit(0);
    const at=rdLayout.focus;
    check(rdLocation(story).page===1&&rdLayout.flow.textContent.slice(at,at+word.length)===word,'story search anchor');
    const previous=totalTime();
    wkReadingStart=performance.now()-5000;
    selection.removeAllRanges();selection.addRange(rdLayout.index.span(at,at+word.length));
    document.dispatchEvent(new Event('selectionchange'));click('.rdQuoteButton');click('#rdNoteForm [type=submit]');
    check(totalTime()>=previous+5,'time lost leaving reader');
    check(el('.rdNoteRow blockquote').textContent===word,'story note selection');
    click('.rdNoteRow footer button');
    check(rdCurrentBook().id===id && rdLayout.focus===at && highlight(0)?.toString()===word,'story note location');
    rdToggleTools();rdToggleMark();
    const mark=rdState().marks[id][0];
    rdGoPage(0);rdJumpMark(0);
    check(rdLocation(story).page===1 && rdLocation(story).anchor===mark.anchor,'story bookmark');
    handleBack();check(current==='discover','lost discover source');
    go('home');check(el('.rdContinue').dataset.id===id,'story continue');
    click('.wkHear');
    check(wkListen && wkListen.items.some(item=>item.text.includes(word)) && rdCurrentBook().id===id,'story voice chapter');
    wkListenToggle();check(wkListen.active,'story playback');
    handleBack();handleBack();check(current==='home','listener return route');
    go('discover');
  }
  check(nativeReads===0,'built-in story tried native disk reader');
  Android.readPage=storedRead;
  acSwitch(other);go('home');
  check(!rdNoteCount()&&!totalTime()&&!rdState().marks['sample-clock']&&el('.rdContinue').dataset.id!=='sample-clock','story account leak');
  acSwitch(reader);go('home');
  check(rdNoteCount()===2&&totalTime()>=10,'lost story history on switch');
  rdNotebook('home');rdFilterNotes('琴盒');click('.rdNoteRow footer button');
  check(rdCurrentBook().id==='sample-ferry' && highlight(0)?.toString()==='琴盒','global story jump');
  handleBack();
  check(current==='notebook'&&el('.rdPanelQuery input').value==='琴盒','lost notebook filter');
  handleBack();check(current==='home','notebook parent');
  for(const id of ['sample-ferry','sample-clock']){
    const book=wkShortBook(id);
    rsReceive({book:id,key:'pos',at:Date.now(),nonce:'f'.repeat(32),value:{page:0,anchor:5,progress:12}});
    check(rdLocation(book).page===0&&rdLocation(book).anchor===5,'story position sync ignored');
    rdUpdateHome(true);
    check(el('.wkShorts [data-book="'+id+'"] > small').textContent.includes('12%'),'story progress stale');
    check(el('.rdContinue').dataset.id===id,'synced position absent from Continue');
  }

  // The same archived book can return with different storage part boundaries.
  const original='a'.repeat(64),restored='b'.repeat(64),text='清早的渡口刚开门，小船已经在等人了。桥上的脚步声渐渐近了。';
  const source={id:original,kind:'TXT',title:'归来',author:'林',pageCount:1,noChapters:true,chapters:[]};
  Android.readPage=(id,page)=>id===original?text:[text.slice(0,12),text.slice(12)][page];
  rdInstallEdition(source,true);
  rdState().lists=[{title:'等着读',keys:[original],id:'list1'}];
  wkViewList('list1');click('.rdTile');
  rdNotebook();rdEditNote(-1);rdSelectSentence(1);rdSaveNote();
  check(el('.rdNoteRow blockquote').textContent.startsWith('桥上'),'archived note text');
  handleBack();handleBack();check(current==='listBooks','lost list source');
  rdAskRemove(original);rdRemove();rdNotebook('home');rdFilterNotes('归来');
  check(rdNoteCount()===3 && el('.rdNoteRow') && !el('.rdNoteRow footer button'),'kept an invalid jump after removal');
  handleBack();
  rdInstallEdition({...source,id:restored,cloudKey:original,pageCount:2},true);
  check(wkInList(wkList())[0].id===restored,'list did not find new edition');
  rdNotebook('home');rdFilterNotes('归来');click('.rdNoteRow footer button');
  await new Promise(resolve=>setTimeout(resolve,0));
  check(rdCurrentBook().id===restored && rdLocation(rdCurrentBook()).page===1 &&
    highlight(0)?.toString().startsWith('桥上'),'reindexed edition lost note anchor');
  handleBack();handleBack();

  // A corrupted local record must never be overwritten by an empty one.
  acSwitch(other);go('home');
  const key=acLocalKey('reader-notes-v1');Android.saveData(key,'{');
  rdResetNotebook();rdOpen(rdSampleBook.id);rdNotebook();
  check(el('.rdNoteBookIntro button').disabled && el('.rdPanelHint').textContent && Android.loadData(key)==='{','unreadable store');
}

const chrome=process.env.CHROME_BIN||(process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'google-chrome');
const dir=mkdtempSync(join(tmpdir(),'weekend-reading-tools-'));
try{
  const assets=new URL('../app/src/main/assets/',import.meta.url);
  const bootstrap=`<base href="${assets.href}"><script>const records=new Map();window.Android={
    ready(){},apiBase:()=>'',setBarsDark(){},useLibrary(){},setReadingImmersive(){},
    saveData(k,v){records.set(k,v);return true},loadData(k){return records.get(k)||''}};</script>`;
  const run=`<script>window.addEventListener('load',async()=>{try{await (${verify.toString()})();document.title='PASS';}catch(e){document.title='FAILED '+e.message+' '+e.stack;}});</script>`;
  const page=join(dir,'tools.html');
  writeFileSync(page,readFileSync(new URL('index.html',assets),'utf8').replace('<head>','<head>'+bootstrap).replace('</body>',run+'</body>'));
  const result=spawnSync(chrome,['--headless','--disable-gpu','--no-first-run','--disable-background-networking',
    '--allow-file-access-from-files','--force-prefers-reduced-motion','--user-data-dir='+join(dir,'profile'),
    '--virtual-time-budget=5000','--dump-dom',pathToFileURL(page).href],{encoding:'utf8',timeout:45000,maxBuffer:4*1024*1024});
  if(result.error)throw result.error;
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stdout.match(/<title>([\s\S]*?)<\/title>/)?.[1],'PASS');
  console.log('Reader tools verified: private notes, search, themes, seeking, chapters, bookmarks, timer, short stories and restored editions.');
}finally{rmSync(dir,{recursive:true,force:true});}
