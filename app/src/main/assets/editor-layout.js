'use strict';

const wrLayoutDefaults = {size:18, leading:1.9, ink:'graphite', indent:true, numbers:true};
const wrLayoutChoices = {
  size: [[16,'16'],[18,'18'],[20,'20'],[22,'22']],
  leading: [[1.65,'紧凑'],[1.9,'标准'],[2.2,'宽松']],
  ink: [['graphite','墨黑'],['pine','松青'],['umber','暖褐']]
};
const wrInkColors = {graphite:'#303632', pine:'#305749', umber:'#684c39'};

function wrValidPref(key, value) {
  if (key === 'indent' || key === 'numbers') return typeof value === 'boolean';
  return Object.prototype.hasOwnProperty.call(wrLayoutChoices,key) &&
    wrLayoutChoices[key].some(([choice]) => choice === value);
}

function wrEditorPrefs() {
  const result = {...wrLayoutDefaults};
  try {
    const saved = acRead(acLocalKey('writer-layout-v1'), null);
    for (const key of Object.keys(result)) {
      if (saved && wrValidPref(key, saved[key])) result[key] = saved[key];
    }
  } catch { /* An unreadable preference record does not prevent writing. */ }
  return result;
}

function wrSetEditorPref(key, value) {
  if (!wrValidPref(key, value)) return false;
  const prefs = wrEditorPrefs();
  prefs[key] = value;
  const note = document.querySelector('#wr-layout-note');
  try { acStore(acLocalKey('writer-layout-v1'), prefs); }
  catch {
    if (note) note.textContent = '排版偏好保存失败，请检查本机可用空间后重试。';
    return false;
  }
  if (note) note.textContent = '';
  wrApplyEditorPrefs(prefs);
  return true;
}

function wrApplyEditorPrefs(prefs) {
  const desk = document.querySelector('.wrDesk');
  if (!desk) return;
  desk.style.setProperty('--we-font-size', (prefs.size / 16) + 'rem');
  desk.style.setProperty('--we-leading', prefs.leading);
  desk.style.setProperty('--we-ink', wrInkColors[prefs.ink]);
  desk.style.setProperty('--we-indent', prefs.indent ? '2em' : '0em');
  desk.dataset.numbers = String(prefs.numbers);
  for (const button of desk.querySelectorAll('[data-pref]')) {
    const value = prefs[button.dataset.pref];
    if (button.hasAttribute('data-choice')) button.setAttribute('aria-pressed', String(value) === button.dataset.choice);
    else button.setAttribute('aria-checked', String(value));
  }
}

function wrLayoutGroup(key, title) {
  const buttons = wrLayoutChoices[key].map(([value,label]) => {
    const dot = key === 'ink' ? `<i aria-hidden="true" style="background:${wrInkColors[value]}"></i>` : '';
    return `<button type="button" data-pref="${key}" data-choice="${value}" aria-pressed="false">${dot}${label}</button>`;
  });
  return `<div class="wrLayoutRow" role="group" aria-label="${title}"><span>${title}</span>
    <div class="wrLayoutOptions">${buttons.join('')}</div></div>`;
}

function wrLayoutSwitch(key, title, detail) {
  return `<button type="button" class="wrLayoutSwitch" role="switch" aria-checked="true" data-pref="${key}">
    <span>${title} <small>${detail}</small></span><i aria-hidden="true"></i></button>`;
}

function wrLayoutPanel() {
  return `<dialog id="wr-layout" class="wrLayoutSheet" aria-labelledby="wr-layout-title" onclose="wrLayoutClosed(this)">
    <div class="wrLayoutInner"><header><h2 id="wr-layout-title">写作排版</h2>
      <button type="button" onclick="this.closest('dialog').close()" autofocus>完成</button></header>
      ${wrLayoutGroup('size','字号')}
      ${wrLayoutGroup('leading','行距')}
      ${wrLayoutGroup('ink','墨色')}
      ${wrLayoutSwitch('indent','段首缩进','两字')}
      ${wrLayoutSwitch('numbers','段落行号','按换行编号')}
      <p id="wr-layout-note" role="status"></p>
    </div></dialog>`;
}

function wrFitTitle(title) {
  title.style.height = 'auto';
  title.style.height = title.scrollHeight + 'px';
}

function wrTitleInput(title) {
  if (/[\r\n]/.test(title.value)) {
    const end = title.selectionEnd;
    const position = title.value.slice(0, end).replace(/[\r\n]+/g,' ').length;
    title.value = title.value.replace(/[\r\n]+/g,' ');
    title.setSelectionRange(position,position);
  }
  wrFitTitle(title);
  wrTyping();
}

function wrTitleKey(event) {
  const enter = event.type === 'keydown' ? event.key === 'Enter' : event.inputType === 'insertLineBreak';
  if (enter && event.cancelable && !event.isComposing && event.keyCode !== 229) {
    event.preventDefault();
    document.getElementById('wr-text').focus();
  }
}

function wrInitEditor() {
  const desk = document.querySelector('.wrDesk');
  if (!desk) return;
  wrFitTitle(desk.querySelector('#wr-title'));
  desk.querySelector('#wr-saved').saveFailed = false;
  wrApplyEditorPrefs(wrEditorPrefs());
  const dialog = desk.querySelector('#wr-layout');
  desk.querySelector('#wr-title').addEventListener('beforeinput', wrTitleKey);
  dialog.addEventListener('click', event => {
    if (event.target === dialog) { dialog.close(); return; }
    const button = event.target.closest('[data-pref]');
    if (!button) return;
    const {pref,choice} = button.dataset;
    if (choice === undefined) wrSetEditorPref(pref, button.getAttribute('aria-checked') !== 'true');
    else wrSetEditorPref(pref, pref === 'ink' ? choice : Number(choice));
  });
}

globalThis.addEventListener?.('resize', () => {
  const title = document.querySelector('.wrDeskTitle');
  if (title) wrFitTitle(title);
});

// Keep the live editing node and native IME selection when opening the sheet.
function wrRememberEditorSelection(button) {
  const field = document.activeElement;
  button.editPosition = null;
  if (field?.id === 'wr-title') {
    button.editPosition = {field,start:field.selectionStart,end:field.selectionEnd,direction:field.selectionDirection};
  } else if (field?.id === 'wr-text') {
    const selection = window.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
    if (range && field.contains(range.commonAncestorContainer)) button.editPosition = {field,range:range.cloneRange()};
  }
}

function wrOpenLayout(button) {
  button.setAttribute('aria-expanded','true');
  document.getElementById('wr-layout').showModal();
}

function wrLayoutClosed(dialog) {
  const button = document.getElementById('wr-layout-open');
  if (!dialog.isConnected || !button) return;
  button.setAttribute('aria-expanded','false');
  const pos = button.editPosition;
  button.editPosition = null;
  if (!pos?.field.isConnected) { button.focus({preventScroll:true}); return; }
  pos.field.focus({preventScroll:true});
  if (pos.range) {
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(pos.range);
    const caret = pos.range.getBoundingClientRect();
    const scroller = dialog.closest('.wrDesk').querySelector('.wrDeskScroll');
    const view = scroller.getBoundingClientRect();
    if (caret.height && (caret.bottom > view.bottom || caret.top < view.top)) scroller.scrollTop += caret.top - view.top - view.height / 3;
  } else pos.field.setSelectionRange(pos.start,pos.end,pos.direction);
}

// Find operates on the exact same paragraph serialization and offsets as the
// editor. Its state dies with the editor; queries and fragments stay on device.
function wrFindPanel() {
  return `<dialog id="wr-find" class="wrPanel" aria-labelledby="wr-find-title">
    <form onsubmit="event.preventDefault();wrFindStep(1)">
      <header><h2 id="wr-find-title">查找与替换</h2>${wrBtn('listenClose','关闭',"this.closest('dialog').close()")}</header>
      <input id="wr-needle" aria-label="查找本章正文" type="search" autofocus placeholder="查找本章正文，区分大小写" maxlength="200" autocomplete="off" oninput="wrFindUpdate()">
      <div class="wrFindNav"><span id="wr-match" role="status"></span>
        <button type="button" onclick="wrFindStep(-1)">上一处</button>
        <button type="submit">下一处</button>
        <button type="button" onclick="wrFindApply('locate')">定位</button>
      </div>
      <div id="wr-find-preview"></div>
      <input id="wr-replacement" aria-label="替换为" placeholder="替换为，留空即删除" maxlength="500" autocomplete="off" oninput="wrFindControls()">
      <div class="wrPair">
        ${wrAction('替换此处',"wrFindApply('one')",'','secondary')}
        ${wrAction('全部替换',"wrFindApply('all')")}
      </div>
    </form>
  </dialog>`;
}
function wrOpenFind(button) {
  const dialog = document.getElementById('wr-find'), field = document.getElementById('wr-text');
  if (!field || !dialog || current !== 'editor' || dialog.open) return;
  const body = wrSurfaceText(field), range = button.editPosition?.range;
  let from = 0;
  if (range && field.contains(range.commonAncestorContainer)) {
    from = wkTextOffset(field,range.startContainer,range.startOffset);
    const selected = body.slice(from,wkTextOffset(field,range.endContainer,range.endOffset));
    if (selected && !selected.includes('\n') && selected.length <= 200) document.getElementById('wr-needle').value = selected;
  }
  button.editPosition = null;
  dialog.findState = {body, field, owner:wrOwnerKey, chapter:wrChapterId};
  wrFindUpdate(from);
  dialog.showModal();
}
function wrFindUpdate(from=0) {
  const s = document.getElementById('wr-find').findState;
  s.key = document.getElementById('wr-needle').value;
  // Keep one offset per 256 matches, even if an entire long chapter repeats
  // a single character. Resolve the current match from the closest checkpoint.
  s.checkpoints = [];
  s.total = 0;
  s.index = 0;
  if (s.key) {
    for (let at = s.body.indexOf(s.key); at >= 0; at = s.body.indexOf(s.key,at+s.key.length)) {
      if (s.total % 256 === 0) s.checkpoints.push(at);
      if (at < from) s.index++;
      s.last = at;
      s.total++;
    }
    if (s.index === s.total) s.index = 0;
  }
  wrFindStep(0);
}
function wrFindStep(delta) {
  const s = document.getElementById('wr-find').findState, count = s.total;
  if (count) s.index = (s.index + delta + count) % count;
  document.getElementById('wr-match').textContent = count ? `${s.index+1} / ${count} 处` : s.key ? '未找到' : '本章正文';
  let start = s.checkpoints[Math.floor(s.index/256)];
  for (let i=0; i<s.index%256; i++) start = s.body.indexOf(s.key,start+s.key.length);
  s.position = start;
  const end = start + s.key.length;
  document.getElementById('wr-find-preview').innerHTML = count ?
    (start > 35 ? '…' : '') + wrEsc(s.body.slice(Math.max(start-35,0),start)) +
    '<mark>' + wrEsc(s.key) + '</mark>' + wrEsc(s.body.slice(end,end+35)) +
    (end+35 < s.body.length ? '…' : '') : '';
  wrFindControls();
}
function wrFindControls() {
  const dialog = document.getElementById('wr-find'), s = dialog.findState;
  for (const btn of dialog.querySelectorAll('.wrFindNav button')) btn.disabled = !s.total;
  for (const btn of dialog.querySelectorAll('.wrPair button')) {
    btn.disabled = !s.total || document.getElementById('wr-replacement').value === s.key;
  }
}
function wrFindApply(mode) {
  const dialog = document.getElementById('wr-find'), s = dialog?.findState;
  if (!s || !s.total || !dialog.open || current !== 'editor' || !acSessionActive() ||
      s.owner !== acLocalKey(wrStorageKey) || s.chapter !== wrChapterId || !s.field.isConnected) return;
  const {body, field, key} = s, all = mode === 'all';
  const start = all ? s.checkpoints[0] : s.position, end = (all ? s.last : s.position) + key.length;
  const value = document.getElementById('wr-replacement').value;
  const note = message => {document.getElementById('wr-match').textContent = message;};
  if (wrSurfaceText(field) !== body || document.getElementById('wr-needle').value !== key) {
    note('正文已变动，请重新查找'); return;
  }
  if (mode === 'locate') {
    dialog.close();
    field.focus({preventScroll:true});
    if (!wkTextSelect(field,start,end)) {
      note('未能定位，请重试'); dialog.showModal(); return;
    }
    const scroll = field.closest('.wrDeskScroll');
    const rect = window.getSelection().getRangeAt(0).getBoundingClientRect();
    scroll.scrollTop += rect.top - scroll.getBoundingClientRect().top - scroll.clientHeight/3;
    return;
  }
  if (value === key) return;
  const count = all ? s.total : 1;
  if (body.length + count * (value.length - key.length) > Math.max(body.length,1000000)) {
    note('替换后过长，请缩短内容'); return;
  }
  if ((all || !value) && !confirm(`确认${value ? '替换' : '删除'}本章的 ${count} 处匹配内容？`)) return;
  const original = body.slice(start,end);
  // A single verified edit keeps native undo intact, even for replace-all.
  const replacement = all ? original.replaceAll(key,()=>value) : value;
  const expected = body.slice(0,start) + replacement + body.slice(end);
  dialog.close();
  const ok = wkTextReplace(field,start,end,replacement), after = wrSurfaceText(field);
  if (!ok || after !== expected) {
    if (after !== body) document.execCommand('undo');
    note('未能准确替换，请检查原文'); dialog.showModal(); return;
  }
  field.wkUndo = {source:'find',start,end:start+replacement.length,original,after};
  wkTextBanner(field,wrUnsaved ? '本机保存失败，请重试' : `已${value ? '替换' : '删除'} ${count} 处`);
  if (!wrUnsaved) window.wkMeasure?.('replace_text');
}
