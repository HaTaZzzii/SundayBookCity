'use strict';

// Use the same character offsets as pagination, bookmarks and manuscript previews.
// Never copy the text into a second reader or insert highlights into its text nodes.
let wkListen = null, wkUtterance = 0;
const wkListenRates = [0.75, 1, 1.25, 1.5, 1.75, 2];
const wkLocalVoice = '@local';

function wkSentences(flow) {
  let base = 0;
  const sentences = [];
  for (const block of flow.children) {
    const text = block.textContent;
    if (!block.matches('.wrPreviewHead,.wrPreviewLabel,.wrHint,.wrBlankText')) {
      // Manuscript prose wraps paragraphs in one div. Imported paragraphs can
      // span multiple native storage parts and may contain a search <mark>.
      const paragraphs = block.matches('.wrProse') ? block.children : [block];
      let offset = base;
      for (const p of paragraphs) {
        const line = p.textContent;
        let from = 0;
        if (!p.matches('.wrBlankText')) {
          while (from < line.length) {
            // Bound an unusually long line without cutting a surrogate pair.
            const tail = line.slice(from, from + 116);
            const stop = /[。！？!?…]+[”’」』）】"]*|[.](?=\s|$)/u.exec(tail);
            let count = stop ? stop.index + stop[0].length : tail.length;
            if (!stop && from + count < line.length) {
              const soft = Math.max(...['，','、','；','：',',',' '].map(mark=>tail.lastIndexOf(mark)));
              if (soft >= 40) count = soft + 1;
              if (/[\uD800-\uDBFF]/.test(tail[count - 1])) count--;
            }
            const raw = tail.slice(0,count), value = raw.trim();
            if (value && /[\p{L}\p{N}]/u.test(value)) {
              const start = offset + from + raw.indexOf(value);
              const item = {start, end:start + value.length, text:value};
              // Display offsets include headings and omit blank paragraphs.
              // Only manuscript body lines carry a separate editor offset.
              if (p.dataset.draftStart !== undefined) {
                item.draftStart = Number(p.dataset.draftStart) + (start - offset);
              }
              sentences.push(item);
            }
            from += count;
          }
        }
        offset += line.length;
      }
    }
    base += text.length;
  }
  return sentences;
}

function wkListenCurrent(s) {
  return wkListen === s && s.layout === rdLayout && s.panel.isConnected &&
    s.session === acSession && acSessionActive();
}

function wkListenOpen(continueVoice='',timer=null) {
  if (wkListen || !rdLayout?.width || rdFold) return;
  const layout = rdLayout;
  if (layout.preview && (wrPreviewToc || !wrChapter()?.body.trim())) return;
  const root = layout.body.closest('.rdReading,.wrShelfReader,.wrDraftPreview');
  const items = wkSentences(layout.flow);
  const at = Math.max(layout.focus,rdFirstCharacter(layout));
  const index = Math.max(0,Math.min(items.length-1,rdLowerBound(items.length,i=>items[i].end>at)));
  const panel = document.createElement('section');
  panel.className = 'wkListener';
  panel.setAttribute('aria-label','听书');
  const prefs = rdState().listening;
  const s = wkListen = {continueVoice,layout, root, panel, items, index, session:acSession, active:false,
    rate:wkListenRates.includes(prefs?.rate) ? prefs.rate : 1,
    voice:'', voices:[], local:null, cloud:null, pending:new Map(), serial:0,
    discovery:new AbortController(), message:'', source:document.activeElement};
  panel.innerHTML = `
    <div class="wkListenTitle">
      <span class="wkListenWave" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>
      <strong></strong>
      <button type="button" data-wk-timer aria-haspopup="dialog" aria-label="定时停止" onclick="wkListenPickTimer()">
        <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.8">
          <path d="M10 2h4M12 3v2M18 7l2-2"/><circle cx="12" cy="14" r="8"/><path d="M12 14v-4"/>
        </svg>
        <span>定时</span>
      </button>
      <button aria-label="关闭听书" onclick="wkListenClose()">${ic('listenClose',19)}</button>
    </div>
    <div class="wkListenProgress">
    <input type="range" aria-label="朗读位置" min="0" max="${Math.max(0,items.length-1)}" value="${index}"
      onchange="wkListenSeek(Number(this.value))">
    <small data-wk-state role="status"></small></div>
    <div class="wkListenControls">
      <button type="button" class="wkListenSelect" data-wk-voice aria-haspopup="dialog" onclick="wkListenPickVoice()"><span></span>${ic('chevron-down',14)}</button>
      <button data-wk-prev aria-label="上一句" onclick="wkListenSeek(wkListen.index-1)">${ic('listenPrev',19)}</button>
      <button data-wk-main onclick="wkListenToggle()"></button>
      <button data-wk-next aria-label="下一句" onclick="wkListenNext()">${ic('listenNext',19)}</button>
      <button type="button" class="wkListenSelect" data-wk-rate aria-haspopup="dialog" onclick="wkListenPickRate()"><span></span>${ic('chevron-down',14)}</button>
    </div>
    ${layout.draft ? `<button type="button" data-wk-edit hidden onclick="wkListenEditSentence()">${ic('notebook-pen',16)}修改此句</button>` : ''}
    <p data-wk-help></p>`;
  root.classList.add('wkListening');
  root.appendChild(panel);
  s.main = panel.querySelector('[data-wk-main]');
  s.edit = panel.querySelector('[data-wk-edit]');
  s.range = panel.querySelector('input');
  s.voiceButton = panel.querySelector('[data-wk-voice]');
  s.rateButton = panel.querySelector('[data-wk-rate]');
  s.timerButton = panel.querySelector('[data-wk-timer]');
  wkListenTimer(s,timer);
  s.range.oninput = ()=>s.range.style.setProperty('--progress',100 * s.range.value / Math.max(1,s.range.max)+'%');
  const first = Number(layout.body.dataset.first);
  const section = layout.preview ? wrChapter() : rdSection(rdCurrentBook(),first);
  panel.querySelector('strong').textContent = section?.title || '听书';
  s.more = !layout.preview && Number(layout.body.dataset.end) <
    (rdCurrentBook().chapters[section.index + 1]?.start ?? rdCurrentBook().pageCount);
  if (layout.preview) {
    const chapters = wrBook().chapters;
    const at = chapters.indexOf(section);
    s.nextChapter = chapters.find((chapter,i)=>i>at && chapter.body.trim())?.id;
  } else s.nextChapter = rdCurrentBook().chapters[section.index+1]?.start;
  rdReflow();
  wkListenMark(s,false);
  wkListenOptions(s);
  if (Android.speechInit) {
    s.initTimer = setTimeout(()=>{if(wkListenCurrent(s) && s.local===null) wkSpeechNative('ready','',false);},9500);
    Android.speechInit();
  } else s.local = false;
  if (wkAiAvailable()) {
    acApi('ai/voices', undefined, s.session, {signal:s.discovery.signal,timeoutMs:9000})
      .then(data=>{
        if (!wkListenCurrent(s)) return;
        s.cloud = (data.voices || []).filter(v=>v.id && v.name && v.id!==wkLocalVoice);
        wkListenOptions(s);
      }).catch(()=>{
        if (!wkListenCurrent(s)) return;
        s.cloud = []; s.offline = true; wkListenOptions(s);
      });
  } else s.cloud = [];
  wkListenOptions(s);
}

function wkVoiceChoices(s) {
  return s.voices.map(v=>({value:v.id,label:v.name}));
}

function wkListenPickVoice() {
  const s = wkListen;
  if (!s || !wkListenCurrent(s)) return;
  wkOpenPicker(s.voiceButton,'选择播讲人',wkVoiceChoices(s),s.voice,id=>{
    if (wkListenCurrent(s)) wkListenChoose(id);
  });
}

function wkListenPickRate() {
  const s = wkListen;
  if (!s || !wkListenCurrent(s)) return;
  const choices = wkListenRates.map(rate=>({value:rate,label:rate+'×'}));
  wkOpenPicker(s.rateButton,'播放倍速',choices,s.rate,rate=>{
    if (wkListenCurrent(s)) wkListenRate(rate);
  });
}

// A sleep timer belongs to a single listener, including the shorter rendering
// windows inside a chapter. Closing playback explicitly cancels it.
function wkListenPickTimer(){
  const s=wkListen;
  if(!s || !wkListenCurrent(s))return;
  const choices=[0,5,10,15,30,45,60,90].map(value=>({value,label:value?value+' 分钟后':'关闭定时'}));
  wkOpenPicker(s.timerButton,'定时停止',choices,s.timer?.minutes||0,minutes=>{
    if(!wkListenCurrent(s))return;
    wkListenTimer(s,minutes?{minutes,end:Date.now()+minutes*60000}:null);
    if(minutes)window.wkMeasure?.('listen_timer');
    wkListenRender(s);
  });
}
function wkListenTimer(s,timer){
  clearInterval(s.ticker);
  s.timer=timer;
  s.timerDone=false;
  if(timer){
    s.ticker=setInterval(()=>wkListenTick(s),1000);
    wkListenTick(s);
  }else{
    s.timerButton.querySelector('span').textContent='定时';
    s.timerButton.setAttribute('aria-label','定时停止');
    s.timerButton.classList.remove('wkTimed');
  }
}
function wkListenTick(s){
  if(!s.timer || !wkListenCurrent(s))return false;
  const seconds=Math.ceil((s.timer.end-Date.now())/1000);
  if(seconds<=0){
    wkListenTimer(s,null);
    s.timerDone=true;
    wkListenPause();
    wkListenRender(s);
    return true;
  }
  const mm=Math.floor(seconds/60),ss=seconds%60;
  s.timerButton.classList.add('wkTimed');
  s.timerButton.querySelector('span').textContent=mm+':'+String(ss).padStart(2,'0');
  s.timerButton.setAttribute('aria-label','定时停止，剩余'+mm+'分'+ss+'秒');
  return false;
}
function wkListenLabels(s) {
  const name = s.voices.find(v=>v.id===s.voice)?.name ||
    (s.voices.length && s.mustChoose ? '选音色' : s.local===null || s.cloud===null ? '检测中' : '无音色');
  s.voiceButton.querySelector('span').textContent = name;
  s.voiceButton.setAttribute('aria-label','播讲人，'+name);
  s.voiceButton.disabled = !s.voices.length;
  s.rateButton.querySelector('span').textContent = s.rate+'×';
  s.rateButton.setAttribute('aria-label','播放倍速，'+s.rate+'倍');
}

function wkListenOptions(s) {
  const preferred = rdState().listening?.voice;
  s.voices = [...(s.cloud || [])];
  if (s.local) s.voices.push({id:wkLocalVoice,name:'本机离线'});
  // Don't switch the selected service under the user when the second provider responds.
  if (!s.voices.some(v=>v.id===s.voice)) s.voice = '';
  if (!s.voice && s.voices.length && !s.mustChoose) {
    const saved = s.voices.find(v=>v.id===preferred);
    if (saved || (preferred===wkLocalVoice ? s.local!==null : s.cloud!==null)) {
      s.voice = (saved || s.voices[0]).id;
    }
  }
  wkListenLabels(s);
  if (wkPicker?.trigger===s.voiceButton) wkPicker.update(wkVoiceChoices(s),s.voice);
  if (s.continueVoice && s.voice && s.items.length && !document.hidden) {
    const resume = s.voice===s.continueVoice;
    s.continueVoice = '';
    if (resume) wkListenPlay(s);
  }
  wkListenRender(s);
}

function wkListenRender(s) {
  const {panel,items,index,active,voice} = s;
  const local = voice===wkLocalVoice;
  const empty = !items.length;
  const waiting = !voice && (s.local===null || s.cloud===null);
  const action = active ? '暂停朗读' : s.finished ? '重新朗读' : s.message ? '重试朗读' : '开始朗读';
  s.main.setAttribute('aria-label',action);
  s.main.innerHTML = ic(active ? 'listenPause' : (s.finished || s.message) ? 'refresh-cw' : 'listenPlay',22);
  s.main.disabled = empty || !voice;
  if (s.edit) s.edit.hidden = !wkCanEditSentence(s);
  // Leave the pause control usable while the current clip is being prepared.
  // Background prefetch is intentionally silent, including during playback.
  const buffering = !empty && (waiting || (active && !!s.loading));
  s.main.classList.toggle('wkListenLoading',buffering);
  s.main.setAttribute('aria-busy',String(buffering));
  panel.classList.toggle('wkSpeaking',active && !s.loading);
  panel.querySelector('[data-wk-prev]').disabled = index<=0;
  const next = panel.querySelector('[data-wk-next]');
  const chapter = s.finished && s.nextChapter!=null;
  next.disabled = !chapter && index+1>=items.length;
  next.setAttribute('aria-label',chapter?'朗读下一章':'下一句');
  next.innerHTML = chapter ? '下一章' : ic('listenNext',19);
  s.range.disabled = items.length<2;
  s.range.value = String(index); s.range.oninput();
  s.range.setAttribute('aria-valuetext',items.length ? '第'+(index+1)+'句，共'+items.length+'句' : '无正文');
  const state = s.timerDone?'定时已到':s.message?'已暂停':s.finished?'本章已读完':active?(s.loading?'准备中':'朗读中'):s.started?'已暂停':'';
  panel.querySelector('[data-wk-state]').textContent =
    (state ? state+'  ' : '') + (empty ? '' : (index+1)+' / '+items.length+' 句');
  const hint = panel.querySelector('[data-wk-help]');
  hint.classList.toggle('wkSpeechError',Boolean(s.message));
  hint.textContent = empty ? '本页没有可朗读的正文。' : s.message || (waiting ? '正在检查可用音色…' :
    !voice ? (s.offline ? '云端音色暂不可用，请联网后重新打开听书。' :
      '未找到可用音色。请安装中文离线语音包，或使用已配置听书的联网账号。') :
    local ? '本机合成，不发给豆包。暂停后从当前句续读。' :
    s.layout.draft ? '播放时逐句发送书稿给豆包，预取下一句，按合成字符计费。' :
    '逐句发给豆包，预取下一句，按合成字符计费。');
}

function wkCanEditSentence(s) {
  return s.layout.draft && s.started && !s.active && !s.finished && !s.message &&
    Number.isInteger(s.items[s.index]?.draftStart);
}

function wkListenEditSentence() {
  const s = wkListen;
  if (!s || !wkListenCurrent(s) || !wkCanEditSentence(s)) return;
  const draft = s.layout.draft, item = s.items[s.index];
  const chapter = wrChapter();
  if (wrBook()?.id !== draft.book || chapter?.id !== draft.chapter || chapter.body !== draft.body) {
    wkListenFail(s,'书稿已更新，请返回作品目录重新预览。');
    return;
  }
  // An explicit edit supersedes the position saved on entering preview.
  wrEditorPlace = {owner:wrOwnerKey, chapter:chapter.id, start:item.draftStart, sentence:item.text};
  wrEdit(chapter.id);
}

function wkListenMark(s,save) {
  const item = s.items[s.index], l = s.layout;
  if (!item) return;
  rdPlace(l,rdColumnAt(l,item.start));
  if (save) { l.interacted=true; rdSaveScreen(l,item.start); }
  else l.focus = item.start;
  rdUpdatePager();
  if (CSS.highlights && window.Highlight) {
    CSS.highlights.set('wk-speaking',new Highlight(l.index.span(item.start,item.end)));
  }
}

function wkListenPrefs(s) {
  rdState().listening = {voice:s.voice,rate:s.rate};
  rdSave();
}

function wkListenChoose(id) {
  const s = wkListen;
  if (!s || s.voice===id || !s.voices.some(v=>v.id===id)) return;
  // Changing to cloud must always require a separate, explicit tap on play.
  wkListenStop(s);
  s.continueVoice = ''; s.mustChoose = false; s.voice = id; s.message = '';
  wkListenLabels(s);
  wkListenPrefs(s); wkListenRender(s);
}

function wkListenRate(rate) {
  const s = wkListen;
  if (!s || s.rate===rate || !wkListenRates.includes(rate)) return;
  s.rate = rate;
  wkListenLabels(s);
  wkListenPrefs(s);
  if (s.audio) s.audio.playbackRate = rate;
  if (s.active && s.voice===wkLocalVoice) {
    wkListenStop(s); wkListenPlay(s);
  }
}

function wkListenSeek(index) {
  const s = wkListen;
  if (!s || !s.items[index]) return;
  const playing = s.active;
  wkListenStop(s,index);
  s.index = index; s.finished = false; s.message = '';
  if (playing) wkListenPlay(s);
  else { wkListenMark(s,true); wkListenRender(s); }
}

function wkListenNext() {
  const s = wkListen;
  if (!s) return;
  if (!s.finished || s.nextChapter==null) return wkListenSeek(s.index+1);
  wkListenClose();
  if (s.layout.preview) wrPreviewChapter(s.nextChapter);
  else rdGoPage(s.nextChapter);
  wkListenOpen(s.voice,s.timer);
}

function wkListenMetric(s,kind,amount=1){
  if(s.session!==acSession)return;
  const source=s.layout.preview?'work':'shelf';
  const provider=s.voice===wkLocalVoice?'local':'cloud';
  window.wkMeasure?.(kind,amount,source+'_'+provider);
}
function wkListenStarted(s){
  s.playClock=performance.now();
  if(s.firstRequest!=null){
    wkListenMetric(s,'listen_wait',Math.max(1,Math.min(300000,Math.round(s.playClock-s.firstRequest))));
    s.firstRequest=null;
  }
}
function wkListenToggle() {
  const s = wkListen;
  if (!s || !s.voice || !s.items.length) return;
  if (s.active) return wkListenPause();
  if (s.finished) wkListenSeek(0);
  wkListenPrefs(s);
  s.firstRequest=performance.now();
  wkListenPlay(s);
}

function wkListenReleaseAudio(s) {
  if (!s.audio) return;
  const audio = s.audio;
  s.audio = null;
  audio.onended = audio.onpause = audio.onerror = audio.ontimeupdate = null;
  audio.pause();
  URL.revokeObjectURL(audio.src);
  audio.removeAttribute('src');
  audio.load();
}

function wkListenStop(s,keep=-1,pause=false) {
  if(s.playClock!=null) {
    const seconds=Math.min(300,Math.round((performance.now()-s.playClock)/1000));
    if(seconds>0 && s.session===acSession)wkListenMetric(s,'listen_seconds',seconds);
    s.playClock=null;
  }
  s.active = s.loading = false;
  s.serial++;
  clearTimeout(s.safety);
  if (s.token) { s.token = ''; Android.speechStop(); }
  if (pause && s.audio) s.audio.pause();
  else wkListenReleaseAudio(s);
  // Pausing doesn't issue more work. Let an already billed clip finish and reuse it.
  if (pause) return;
  for (const [index,job] of s.pending) {
    if (index!==keep) { job.ctrl.abort(); s.pending.delete(index); }
  }
}

function wkListenPause() {
  const s = wkListen;
  if (s) s.continueVoice = '';
  if (!s?.active) return;
  wkListenStop(s,-1,true);
  wkListenRender(s);
}

function wkListenClose() {
  const s = wkListen;
  if (!s) return false;
  wkClosePicker(s.panel,false);
  wkListen = null;
  clearInterval(s.ticker);
  clearTimeout(s.initTimer);
  s.discovery.abort();
  wkListenStop(s);
  if (s.local===null) Android.speechStop?.();
  CSS.highlights?.delete('wk-speaking');
  s.panel.remove();
  s.root.classList.remove('wkListening');
  rdReflow();
  s.source?.focus?.({preventScroll:true});
  return true;
}

function wkListenFail(s,message) {
  if (!wkListenCurrent(s)) return;
  wkListenMetric(s,'listen_error');
  wkListenStop(s);
  s.message = message;
  wkListenRender(s);
}

async function wkListenClip(s,index,signal) {
  const voice = s.voice, text = s.items[index].text;
  const data = JSON.stringify(['tts3',acBase,acLocalKey('listen'),voice,text]);
  const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(data));
  const key = Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
  if (signal.aborted || !wkListenCurrent(s)) return;
  let audio = Android.speechCacheGet?.(key);
  const cached=Boolean(audio);
  if (!audio) {
    const result = await wkAiRequest('speech',{voice,text},signal);
    if (signal.aborted || !wkListenCurrent(s)) return;
    audio = result.audio;
    if (!audio || typeof audio!=='string') throw Error('未收到朗读音频，请重试。');
    Android.speechCachePut?.(key,audio);
  }
  const bytes = Uint8Array.from(atob(audio),c=>c.charCodeAt(0));
  return {key,cached,blob:new Blob([bytes],{type:'audio/mpeg'})};
}

function wkListenFetch(s,index) {
  if (!s.pending.has(index)) {
    const ctrl = new AbortController();
    // Defer surfacing a prefetch error until the listener reaches that sentence.
    const result = wkListenClip(s,index,ctrl.signal).catch(error=>({error}));
    s.pending.set(index,{ctrl,result});
  }
  return s.pending.get(index).result;
}

async function wkListenPlay(s) {
  if (!wkListenCurrent(s) || s.active || !s.items[s.index] || wkListenTick(s)) return;
  s.timerDone=false;
  s.active = s.started = s.loading = true;
  s.message = '';
  const serial = ++s.serial, current = ()=>wkListenCurrent(s) && s.serial===serial && s.active;
  wkListenRender(s);
  wkListenMark(s,true);
  if (s.voice===wkLocalVoice) {
    s.token = String(++wkUtterance);
    s.safety = setTimeout(()=>{if(current()) wkListenFail(s,'本机朗读超时，请检查语音引擎。');},100000);
    Android.speechSay(s.items[s.index].text,s.rate,s.token);
    return;
  }
  try {
    if (!s.audio) {
      const clip = await wkListenFetch(s,s.index);
      if (!current() || wkListenTick(s)) return;
      s.pending.delete(s.index);
      if (clip.error) throw clip.error;
      const audio = s.audio = new Audio(URL.createObjectURL(clip.blob));
      s.clipCached=clip.cached;
      audio.onerror = ()=>{
        if (s.audio!==audio) return;
        Android.speechCachePut?.(clip.key,'');
        wkListenFail(s,'音频无法播放，请重试或切换音色。');
      };
      audio.onended = ()=>{if(s.audio===audio && s.active) wkListenDone(s);};
      audio.onpause = ()=>{if(s.audio===audio && audio.paused && !audio.ended && s.active) wkListenPause();};
      // Track a long sentence across columns without changing its saved start.
      audio.ontimeupdate = ()=>{
        if (!s.active || s.audio!==audio || !(audio.duration>0) || rdFold) return;
        const item = s.items[s.index];
        const at = Math.min(item.end-1,item.start+Math.floor((item.end-item.start)*audio.currentTime/audio.duration));
        const col = rdColumnAt(s.layout,at);
        if (col!==s.layout.column) { rdPlace(s.layout,col); rdUpdatePager(); }
      };
    }
    s.audio.playbackRate = s.rate;
    await s.audio.play();
    if (!current()) return;
    wkListenStarted(s);
    if (!s.audio.measured) {
      wkListenMetric(s,s.clipCached?'listen_cache':'listen_cloud');
      s.audio.measured=true;
    }
    s.loading = false; wkListenRender(s);
    if (s.index+1<s.items.length) wkListenFetch(s,s.index+1);
  } catch (error) {
    if (current()) wkListenFail(s,error.name==='NotAllowedError'?'设备阻止播放，请再次轻点播放。':error.message || '暂时无法播放，请重试。');
  }
}

function wkSpeechNative(event,id,available) {
  const s = wkListen;
  if (!s || !wkListenCurrent(s)) return;
  if (event==='ready') {
    clearTimeout(s.initTimer);
    if (!available && (s.voice===wkLocalVoice || (!s.voice && rdState().listening?.voice===wkLocalVoice))) {
      s.mustChoose = true;
      s.message = '本机朗读不可用，请检查中文语音包或手动选择云端音色。';
    }
    s.local = Boolean(available); wkListenOptions(s);
  } else if (id && s.token===id && s.active) {
    if (event==='start' && s.loading) { wkListenStarted(s);wkListenMetric(s,'listen_local');s.loading=false; wkListenRender(s); }
    if (event==='done') { s.token=''; wkListenDone(s); }
    if (event==='error') {
      wkListenFail(s,'本机朗读失败，请检查中文语音包或切换音色。');
      Android.speechInit();
    }
  }
}

function wkListenDone(s) {
  if (!wkListenCurrent(s)) return wkListenClose();
  if (s.index+1<s.items.length) return wkListenSeek(s.index+1);
  wkListenStop(s);
  if (s.more) {
    // A single imported chapter can exceed the reader's 24-part render window.
    const next = Number(s.layout.body.dataset.end);
    const choice = s.voice;
    wkListenClose();
    rdGoPage(next);
    wkListenOpen(choice,s.timer);
    return;
  }
  s.finished = true;
  wkListenRender(s);
}
document.addEventListener('visibilitychange',()=>{
  if(document.hidden)wkListenPause();
  else if(wkListen)wkListenTick(wkListen);
});
