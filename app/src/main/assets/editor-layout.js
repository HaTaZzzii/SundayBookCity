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
