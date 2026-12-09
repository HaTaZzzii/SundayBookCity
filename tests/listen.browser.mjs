// Native callbacks and paid endpoints are simulated. Pagination, selection,
// cancellation, crypto, blob URLs and UI controls run in Chromium.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

async function verify(){
  const check=(value,message)=>{if(!value) throw Error(message);};
  async function until(predicate,label) {
    for(let i=0;i<200;i++){
      if(predicate()) return;
      await new Promise(resolve=>setTimeout(resolve,5));
    }
    throw Error(label);
  }
  const screen = document.getElementById('screen');
  const editButton=()=>screen.querySelector('.wkListener [data-wk-edit]');
  const visible=el=>el?.checkVisibility({visibilityProperty:true});
  const picker=()=>document.querySelector('dialog.wkPicker[open]');
  const trigger=kind=>wkListen.panel.querySelector('button[data-wk-'+kind+']');
  function openPicker(kind,label){
    const button=trigger(kind);
    check(visible(button) && !button.disabled,'missing '+kind+' picker button');
    button.click();
    const dialog=picker(), list=dialog?.querySelector('[role=listbox]');
    check(visible(list) && visible(dialog.querySelector('[data-picker-confirm]')) &&
      visible(dialog.querySelector('[data-picker-cancel]')),'missing '+kind+' picker controls');
    const row=[...list.querySelectorAll('[role=option]')].find(el=>el.textContent.includes(label));
    check(row,'missing picker option '+label);
    return {dialog,list,row};
  }
  function finishPicker(action){
    const dialog=picker();
    check(dialog,'choosing a row dismissed the picker before '+action);
    dialog.querySelector('[data-picker-'+action+']').click();
    check(!picker() && wkListen?.panel.isConnected,'picker '+action+' did not return to player');
  }
  screen.style.width='320px';screen.style.height='560px';
  acSwitch({base:'',name:'listener'});go('home');
  const device=[], cache=new Map();
  let stops=0;
  Object.assign(Android,{
    speechInit(){wkSpeechNative('ready','',true);},
    speechSay(text,rate,id){device.push({text,rate,id});wkSpeechNative('start',id);},
    speechStop(){stops++;},
    speechCacheGet(key){return cache.get(key)||'';},
    speechCachePut(key,data){cache.set(key,data);}
  });
  rdOpen(rdSampleBook.id);rdToggleTools();
  document.querySelector('[onclick="wkListenOpen()"]').click();
  const s=wkListen;
  check(s.voice===wkLocalVoice && !s.main.disabled && !device.length,'local discovery must not auto-play');
  check(s.panel.scrollWidth<=s.panel.clientWidth,'player overflow');
  check(!s.panel.querySelector('select') && visible(trigger('voice')) && visible(trigger('rate')),
    'listening controls still use a native select');
  s.main.click();check(device[0].text==='抵达山脚','chapter title');
  openPicker('rate','0.75').row.click();
  check(s.rate===1 && rdState().listening.rate===1,'tapping a rate applied it before confirmation');
  finishPicker('cancel');
  check(wkListen===s && s.active && s.rate===1 && s.token===device[0].id && !stops && device.length===1,
    'cancelling speed interrupted local playback');
  wkSpeechNative('done',device[0].id);
  check(device[1].text==='班车停在石桥边。','first sentence');
  check(CSS.highlights.get('wk-speaking').values().next().value.toString()===device[1].text,'highlight offset');
  wkListenPause();
  wkSpeechNative('done',device[1].id);
  check(!s.active && device.length===2 && stops===1,'ignore stale done after pause');
  check(!visible(editButton()),'regular reader offered to edit a sentence');
  // Scroll the actual list without clicking any option. The row in the
  // middle is a pending choice until the listener explicitly confirms it.
  const speed=openPicker('rate','1.5');
  const middle=el=>{const box=el.getBoundingClientRect();return box.top+box.height/2;};
  check(speed.list.scrollHeight>speed.list.clientHeight,'rate wheel does not scroll');
  speed.list.scrollTop+=middle(speed.row)-middle(speed.list);
  speed.list.dispatchEvent(new Event('scroll'));
  await until(()=>Math.abs(middle(speed.row)-middle(speed.list))<2 &&
    speed.row.getAttribute('aria-selected')==='true','scrolled rate was not centered and selected');
  check(s.rate===1 && rdState().listening.rate===1 && !s.active,'scrolling applied the pending speed');
  finishPicker('confirm');
  check(s.rate===1.5 && rdState().listening.rate===1.5 && trigger('rate').textContent.includes('1.5'),
    'confirmed speed did not update player and preferences');
  wkListenToggle();
  check(device[2].text===device[1].text && device[2].rate===1.5,'offline resume');
  wkListenSeek(s.items.length-1);
  wkSpeechNative('done',s.token);
  check(s.finished && !s.active && !s.panel.querySelector('[data-wk-next]').disabled,'bounded chapter');
  s.panel.querySelector('[data-wk-next]').click();
  check(wkListen.active && device.at(-1).text==='窗外的雾','selected next chapter');
  check(handleBack() && !wkListen && rdLayout && !CSS.highlights.has('wk-speaking'),'back closes player only');

  const id='a'.repeat(64);
  const pieces=['山。'.repeat(110)+'一条很长的河','流过这里。\n她说：“看那儿！”\n'+'景'.repeat(115)+'𠮷山。'];
  Android.readPage=(_,page)=>pieces[page];
  rdState().books=[{id,kind:'TXT',title:'沿河',author:'林',pageCount:2,noChapters:true,chapters:[]}];
  rdOpen(id);rdToggleTools();wkListenOpen();
  const segments=wkListen.items;
  check(segments.map(v=>v.text).join('')===pieces.join('').replaceAll('\n',''),'split sentence or skipped text');
  check(segments.every(item=>item.text.isWellFormed() && item.text.length<=116 &&
    rdLayout.index.span(item.start,item.end).toString()===item.text),'surrogate or range split');
  wkListenSeek(110);
  check(rdLayout.column>0 && segments[110].text==='一条很长的河流过这里。','turn across storage boundaries');
  wkListenClose();rdBack();rdOpen(id);wkListenOpen();
  check(wkListen.items[wkListen.index].text===segments[110].text,'resume at saved sentence');
  const target=rdLayout.column-1;
  const wanted=rdLowerBound(rdLayout.index.total,i=>rdColumnAt(rdLayout,i)>=target);
  rdTurn(-1);
  check(!wkListen && rdColumnAt(rdLayout,wanted)===rdLayout.column,'page turn drifted after panel reflow');
  // 24 storage parts form one layout window, not necessarily one chapter.
  const wide='c'.repeat(64);
  Android.readPage=(_,page)=>'正文'+page+'。';
  rdState().books.push({id:wide,kind:'TXT',title:'长章',author:'林',pageCount:25,noChapters:true,chapters:[]});
  rdOpen(wide);wkListenOpen();wkListenSeek(23);wkListenToggle();wkSpeechNative('done',wkListen.token);
  check(wkListen.active && device.at(-1).text==='正文24。','storage boundary interrupted a chapter');
  wkListenClose();
  wrState.books=[{id:'wr-book',title:'旅人',author:'作者',color:'teal',chapters:[{id:'wr-a',title:'黄昏',body:'树影落在地上。\n又一阵风。'}]}];
  wrOpenPreviewFromShelf('wr-book');rdToggleTools();
  document.querySelector('.wkListenEntry').click();
  check(wkListen.items.map(e=>e.text).join('')==='黄昏树影落在地上。又一阵风。','listen to manuscript');
  wkListenSeek(1);wkListenToggle();wkListenPause();
  check(!visible(editButton()),'shelf playback offered to edit a manuscript');
  wkListenClose();wrBack('preview');

  // Preview is a private rehearsal. Opening it, seeking and jumping to an editor
  // must leave both the shelf's current book and its saved manuscript anchor alone.
  const readingState=()=>JSON.stringify([rdState().lastRead,rdState().positions,rdState().marks]);
  rdOpen(wide);rdBack();
  const beforeDraft=readingState();
  const firstDraft=Array.from({length:50},(_,i)=>'河岸上的脚印'+i+'。').join('\n');
  const secondDraft='又一阵风。\r\n\r\n   \r\n𠮷野到了。  又一阵风。又一阵风。\r\n尾声。';
  wrBook().chapters=[
    {id:'wr-a',title:'黄昏',body:firstDraft},
    {id:'wr-b',title:'天明',body:secondDraft},
    {id:'wr-blank',title:'空章',body:'  \r\n\r\n　'}
  ];
  const field=()=>screen.querySelector('#wr-text');
  const draftEntry=()=>screen.querySelector('.wrDraftPreview .wkListenEntry');
  const actions=()=>[...screen.querySelectorAll('.wrDraftPreview .rdReadActions button')];
  function openDraftPlayer(){
    const before=device.length;
    check(visible(draftEntry()) && !draftEntry().disabled,'missing draft listen action');
    draftEntry().click();
    check(wkListen && !wkListen.active && device.length===before && !visible(editButton()),
      'opening a draft started speech or offered editing before pause');
  }
  function chooseChapter(index){
    actions().find(button=>button.textContent.trim()==='目录').click();
    screen.querySelectorAll('.wrPreviewMenu button')[index].click();
  }
  function openFromEditor(){
    const preview=screen.querySelector('.wrDeskBar [aria-label="读者预览"]');
    preview.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));
    preview.click();
  }
  wrEdit('wr-a');
  const title=screen.querySelector('#wr-title');
  title.focus();title.setSelectionRange(0,1);
  openFromEditor();openDraftPlayer();wkListenClose();wrBack('preview');
  check(document.activeElement.id==='wr-title' && document.activeElement.selectionEnd===1,
    'normal preview return lost the chapter title selection');
  const selected=field().children[20].firstChild;
  field().focus();
  getSelection().setBaseAndExtent(selected,1,selected,5);
  const scroll=screen.querySelector('.wrDeskScroll');
  scroll.scrollTop=selected.parentElement.offsetTop-80;
  const savedTop=scroll.scrollTop;
  check(savedTop>0,'editor scroll fixture');
  openFromEditor();
  check(actions().map(b=>b.textContent.trim()).join('/')==='目录/听书/导出' &&
    actions().every(visible) && actions().includes(draftEntry()),'draft preview toolbar');
  chooseChapter(1);
  openDraftPlayer();
  wkListen.main.click();wkListen.main.click();
  check(device.at(-1).text==='天明' && !visible(editButton()),'paused chapter title was editable');
  check(handleBack() && !wkListen && current==='preview' && handleBack() && current==='editor',
    'ordinary back must close playback before leaving preview');
  check(wrChapterId==='wr-a' && getSelection().anchorNode===field().children[20].firstChild &&
    getSelection().anchorOffset===1 && getSelection().focusOffset===5 &&
    screen.querySelector('.wrDeskScroll').scrollTop===savedTop,'ordinary back lost editor place');

  openFromEditor();openDraftPlayer();
  wkListenSeek(wkListen.items.length-1);
  check(!visible(editButton()),'seeking before first play offered editing');
  wkListen.main.click();wkSpeechNative('done',wkListen.token);
  check(wkListen.finished && wrChapterId==='wr-a','preview advanced without a next-chapter tap');
  wkListen.panel.querySelector('[data-wk-next]').click();
  check(wrChapterId==='wr-b' && wkListen.active && device.at(-1).text==='天明','draft next chapter');
  // Select the last of three identical sentences, after CRLF, omitted blank
  // paragraphs, a supplementary character and two spaces inside the paragraph.
  const repeated='又一阵风。';
  wkListenSeek(wkListen.items.findLastIndex(item=>item.text===repeated));
  check(device.at(-1).text===repeated && !visible(editButton()),'edit action during playback');
  wkListen.main.click();
  check(visible(editButton()) && !editButton().disabled,'paused prose missing edit action');
  editButton().click();
  check(current==='editor' && !wkListen && wrEditingId==='wr-b' && wrChapterId==='wr-b' &&
    !CSS.highlights.has('wk-speaking'),'edit did not open the playing chapter');
  const targetLine=field().children[3].firstChild, offset=targetLine.data.lastIndexOf(repeated);
  const highlight=CSS.highlights.get('wk-edit-sentence')?.values().next().value;
  check(getSelection().isCollapsed && getSelection().anchorNode===targetLine &&
    getSelection().anchorOffset===offset,'caret missed the repeated sentence');
  check(highlight?.startContainer===targetLine && highlight.startOffset===offset &&
    highlight.toString()===repeated,'edit highlight missed the repeated sentence');
  check(wrSurfaceText(field())===secondDraft.replaceAll('\r\n','\n') &&
    wrChapter().body===secondDraft && wrBook().chapters[0].body===firstDraft,'edit jump changed manuscript text');

  wrBack('editor');
  check(screen.querySelector('.wrChActions .secondary').textContent.trim()==='预览与听书','chapter list entry');
  screen.querySelector('.wrChActions .secondary').click();
  actions()[2].click();
  check(current==='exportBook' && wrExportBack==='preview','draft export route');
  wrBack('exportBook');
  chooseChapter(2);
  check(!visible(draftEntry()) || draftEntry().disabled,'blank chapter offered playback');
  chooseChapter(0);openDraftPlayer();
  wkListen.main.click();wkSpeechNative('done',wkListen.token);wkListen.main.click();
  check(visible(editButton()),'chapter-list preview missing edit action');
  editButton().click();
  check(current==='editor' && wrEditingId==='wr-a' && getSelection().isCollapsed &&
    getSelection().anchorNode===field().firstChild.firstChild && getSelection().anchorOffset===0,
    'chapter-list preview restored a stale editor selection');
  check(readingState()===beforeDraft,'draft listening changed shelf reading state');
  document.execCommand('insertText',false,'清晨，');
  check(!CSS.highlights.has('wk-edit-sentence') && wrSurfaceText(field())==='清晨，'+firstDraft,
    'typing after a jump replaced the sentence or kept its highlight');
  wrBack('editor');

  const requests=[],instances=[];
  window.Audio=class {
    constructor(src){this.src=src;this.paused=true;instances.push(this);}
    async play(){this.paused=false;}
    pause(){this.paused=true;this.onpause?.();}
    load(){}
    removeAttribute(){}
  };
  window.wkAiAvailable=()=>true;
  window.acApi=async()=>({voices:[{id:'voice-1',name:'云端一'},{id:'voice-2',name:'云端二'}]});
  window.wkAiRequest=async(type,body,signal)=>{
    check(type==='speech' && body.text.length<300,'cloud shape');
    requests.push({...body,signal});return {audio:btoa('ID3-audio-fixture')};
  };
  rdOpen(rdSampleBook.id);rdGoPage(0);wkListenOpen();
  const discovering=openPicker('voice','本机离线');
  await until(()=>wkListen.voices.length===3,'voice discovery');
  check(discovering.list.children.length===3 &&
    discovering.list.querySelector('[aria-selected=true]').textContent==='本机离线',
    'late cloud discovery silently changed the centered voice');
  finishPicker('confirm');
  check(wkListen.voice===wkLocalVoice && !requests.length,'voice key was lost after async discovery');
  const player=wkListen;
  const init=Android.speechInit;
  wkListenToggle();
  const localToken=player.token, beforeStops=stops, beforeSpeech=device.length;
  openPicker('voice','云端一').row.click();
  check(picker() && player.voice===wkLocalVoice && rdState().listening.voice===wkLocalVoice &&
    !requests.length,'browsing voices switched services or sent text');
  check(handleBack() && !picker() && wkListen===player && player.active && player.token===localToken &&
    player.voice===wkLocalVoice && stops===beforeStops && !requests.length,'back interrupted narration');
  openPicker('voice','云端一').row.click();finishPicker('confirm');
  check(!player.active && player.voice==='voice-1' && rdState().listening.voice==='voice-1' &&
    trigger('voice').textContent.includes('云端一') && stops===beforeStops+1 && !requests.length,
    'confirming a cloud voice must stop local speech and wait for play');
  openPicker('voice','本机离线').row.click();finishPicker('confirm');
  check(player.voice===wkLocalVoice && !player.active && device.length===beforeSpeech && !requests.length,
    'switching back to local started synthesis');
  // A failing offline engine must never silently switch retry to a paid voice.
  Android.speechInit=()=>wkSpeechNative('ready','',false);
  wkListenToggle();wkSpeechNative('error',player.token);
  check(player.main.disabled && !player.voice && !requests.length,'implicit cloud fallback');
  Android.speechInit=init;
  openPicker('voice','云端一').row.click();finishPicker('confirm');
  check(player.voice==='voice-1' && requests.length===0 && !player.active,'no cloud synthesis until explicit play');
  wkListenToggle();
  await until(()=>requests.length===2 && cache.size===2,'one sentence ahead only');
  check(requests[0].text==='抵达山脚' && requests[1].text==='班车停在石桥边。','correct order');
  check(!player.main.classList.contains('wkListenLoading'),'prefetch should not obscure playing state');
  const first=player.audio;
  openPicker('rate','1.25').row.click();
  check(first.playbackRate===1.5 && player.rate===1.5,'cloud rate applied before confirmation');
  finishPicker('confirm');
  check(player.audio===first && !first.paused && first.playbackRate===1.25 && requests.length===2,
    'changing cloud speed stopped playback or requested another clip');
  wkListenPause();wkListenToggle();
  await until(()=>!player.loading,'resume pending');
  check(player.audio===first && first.playbackRate===1.25 && requests.length===2,'resume uses clip');
  first.onended();
  await until(()=>player.index===1 && requests.length===3 && !player.loading,'prefetch advances');
  wkListenSeek(0);
  await until(()=>!player.loading,'cache replay');
  check(requests.length===3,'replaying same text should hit cache');
  wkListenChoose('voice-2');
  check(!player.active && !player.audio,'switching voice must stop');
  wkListenToggle();await until(()=>requests.length>=4,'new voice bypasses old cache');
  wkListenClose();
  // Check cloud disclosure before an unpublished draft is sent. A newer draft
  // arriving during a pause must never receive offsets from the stale preview.
  wrOpenBook('wr-book');wrEdit('wr-a');openFromEditor();
  const beforeCloudDraft=requests.length;
  openDraftPlayer();
  await until(()=>wkListen.voice==='voice-2','discover cloud voice in preview');
  check(requests.length===beforeCloudDraft && wkListen.panel.querySelector('[data-wk-help]').textContent.includes('书稿'),
    'draft was sent before play or lacked cloud disclosure');
  wkListenSeek(40);wkListenToggle();
  await until(()=>!!wkListen.audio && !wkListen.loading,'draft cloud sentence');
  wkListenPause();
  check(visible(editButton()),'cloud pause missing edit action');
  const latest='另一台设备更新了书稿。'+wrChapter().body;
  wrChapter().body=latest;
  editButton().click();
  check(current==='preview' && wkListen.message.includes('更新') && wrChapter().body===latest,
    'stale preview navigated to an outdated offset');
  wkListenClose();wrBack('preview');openFromEditor();openDraftPlayer();
  await until(()=>wkListen.voice==='voice-2','draft replay voice');
  wkListenSeek(40);wkListenToggle();
  await until(()=>!!wkListen.audio && !wkListen.loading,'draft replay');
  wkListenPause();editButton().click();
  const targetTop=CSS.highlights.get('wk-edit-sentence').values().next().value.getBoundingClientRect().top;
  const viewport=screen.querySelector('.wrDeskScroll').getBoundingClientRect();
  check(targetTop>=viewport.top && targetTop<viewport.bottom &&
    field()===document.activeElement && wrChapter().body===latest,'long chapter edit target off screen');
  wrBack('editor');rdOpen(rdSampleBook.id);rdGoPage(0);
  let end;
  window.wkAiRequest=(type,body,signal)=>new Promise(resolve=>{end={signal,resolve};});
  wkListenOpen();await until(()=>wkListen.voice==='voice-2','saved voice');
  wkListenSeek(5);wkListenToggle();await until(()=>end,'pending request');
  const firstJob=end;
  check(wkListen.main.getAttribute('aria-busy')==='true' && wkListen.main.classList.contains('wkListenLoading') &&
    !wkListen.main.disabled,'current clip should indicate wait and allow pause');
  wkListen.main.click();
  check(!wkListen.main.classList.contains('wkListenLoading'),'pause left ring on screen');
  wkListen.main.click();
  await new Promise(resolve=>setTimeout(resolve,20));
  check(end===firstJob && !firstJob.signal.aborted,'pause must reuse a billed job');
  const prev=instances.length;
  openPicker('voice','云端一').row.click();
  go('home');end.resolve({audio:btoa('ID3-late')});await new Promise(resolve=>setTimeout(resolve,15));
  check(!picker() && rdState().listening.voice==='voice-2','navigation left a picker open or applied a pending voice');
  check(end.signal.aborted && !wkListen && instances.length===prev,'navigation cancels stale response');
  window.wkAiRequest=async()=>{throw Error('超过今日额度');};
  rdOpen(rdSampleBook.id);wkListenOpen();await until(()=>wkListen.voice==='voice-2','resolve voice');
  wkListenSeek(5);wkListenToggle();await until(()=>wkListen.message,'show quota error');
  check(!wkListen.active && !wkListen.main.classList.contains('wkListenLoading') && wkListen.panel.textContent.includes('今日额度'),'failed audio cannot advance');
  acSwitch(null);check(!wkListen,'logout releases player');
}

const chrome=process.env.CHROME_BIN || (process.platform==='darwin'
 ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'google-chrome');
const dir=mkdtempSync(join(tmpdir(),'weekend-voice-'));
try {
  const assets=new URL('../app/src/main/assets/',import.meta.url);
  const bootstrap=`<base href="${assets.href}"><script>window.Android={ready(){},apiBase:()=>'',setBarsDark(){},useLibrary(){},setReadingImmersive(){},saveData(){return true},loadData(){return ''}};</script>`;
  const run=`<script>window.addEventListener('load',async()=>{try{await (${verify.toString()})();document.title='PASS';}catch(e){document.title='FAILED '+e.message+' '+e.stack;}});</script>`;
  const page=join(dir,'reader.html');
  writeFileSync(page,readFileSync(new URL('index.html',assets),'utf8').replace('<head>','<head>'+bootstrap).replace('</body>',run+'</body>'));
  const result=spawnSync(chrome,['--headless','--disable-gpu','--no-first-run','--disable-background-networking',
    '--allow-file-access-from-files','--force-prefers-reduced-motion','--user-data-dir='+join(dir,'profile'),
    '--virtual-time-budget=9000','--dump-dom',pathToFileURL(page).href],{encoding:'utf8',timeout:45000,maxBuffer:4*1024*1024});
  if(result.error)throw result.error;
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stdout.match(/<title>([\s\S]*?)<\/title>/)?.[1],'PASS');
  console.log('Listening verified: voice and speed wheels, manuscript preview, sentence editing, local and cloud playback, highlights, navigation, resume, cache, limits and cancellation.');
}finally{rmSync(dir,{recursive:true,force:true});}
