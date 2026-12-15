// Works are stored in one atomic, account-scoped document in the app's private directory.
const wrStorageKey = 'manuscripts-v1';
const wrEditKey = 'manuscripts-edit-v1';
const wrColors = ['teal', 'sand', 'clay'];
const wrMaxPhotoLength = 'data:image/jpeg;base64,'.length + 4 * Math.ceil(128 * 1024 / 3);
let wrState,
  wrOwnerKey = '',
  wrSnapshot = '',
  wrJournal = null,
  wrJournalBase = '',
  wrReadError = false;
let wrPreviewAnchor = 0, wrPreviewBack = 'editor', wrShelfBack = 'home',
  wrTrashBack = 'studio',
  wrManage = '',
  wrPreviewToc = false;
let wrExportBack = 'chapters',
  wrExportComplete = '',
  wrFileRequest = null,
  wrCoverDraft = null;
let wrBookId = '',
  wrChapterId = '',
  wrEditingId = '',
  wrEditCounted = false,
  wrUnsaved = false;
let wrBackupNote = '',
  wrExportNote = '';
let wrHistoryView = null;

function wrEmptyState() {
  return { version: 1, books: [], trash: [] };
}

function wrStoredId(id) {
  return typeof id === 'string' && /^wr-[a-zA-Z0-9-]+$/.test(id);
}

function wrValidChapter(c) {
  return c && wrStoredId(c.id) && typeof c.title === 'string' && typeof c.body === 'string';
}

function wrValidPhoto(value) {
  return typeof value === 'string' && value.length <= wrMaxPhotoLength &&
    /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(value);
}

// Character illustrations use the same bounded JPEG representation as covers.
function wrValidCharacters(items) {
  if (items === undefined) return true;
  if (!Array.isArray(items) || items.length > 12) return false;
  const ids = new Set();
  return items.every(item => {
    if (!item || !wrStoredId(item.id) || item.id.length > 123 || ids.has(item.id) ||
        typeof item.prompt !== 'string' || !item.prompt.trim() || item.prompt.length > 1200 ||
        !wrValidPhoto(item.image)) return false;
    ids.add(item.id);
    return true;
  });
}

function wrValidBook(b) {
  return (
    b &&
    wrStoredId(b.id) &&
    typeof b.title === 'string' &&
    typeof b.author === 'string' &&
    wrColors.includes(b.color) &&
    (b.coverImage === undefined || wrValidPhoto(b.coverImage)) &&
    wrValidCharacters(b.characters) &&
    Array.isArray(b.chapters) &&
    b.chapters.every(wrValidChapter)
  );
}

function wrValidState(s) {
  return (
    s &&
    s.version === 1 &&
    Array.isArray(s.books) &&
    s.books.every(wrValidBook) &&
    Array.isArray(s.trash) &&
    s.trash.every(
      (t) =>
        t &&
        wrStoredId(t.id) &&
        wrStoredId(t.bookId) &&
        Number.isInteger(t.pos) &&
        t.pos >= 0 &&
        (t.kind === 'book' ? wrValidBook(t.item) : t.kind === 'chapter' && wrValidChapter(t.item)),
    )
  );
}

function wrSwitchUser() {
  window.wkAiTextLeave?.();
  window.wkArtHandleBack?.();
  wrOwnerKey = acLocalKey(wrStorageKey);
  wrReadError = false;
  wrJournal = null;
  wrJournalBase = '';
  wrHistoryView = null;
  wrState = wrEmptyState();
  wrBookId = '';
  wrChapterId = '';
  wrEditingId = '';
  wrUnsaved = false;
  wrManage = '';
  wrPreviewToc = false;
  wrPreviewBack = 'editor';
  wrShelfBack = 'home';
  wrTrashBack = 'studio';
  wrExportBack = 'chapters';
  wrExportComplete = '';
  wrFileRequest = null;
  wrCoverDraft = null;
  wrBackupNote = '';
  wrExportNote = '';
  try {
    const raw = Android.loadData(wrOwnerKey);
    if (raw !== '') {
      const loaded = JSON.parse(raw);
      if (!wrValidState(loaded)) throw Error('invalid manuscript data');
      wrState = loaded;
    }
    wrSnapshot = JSON.stringify(wrState);
    const edit = Android.loadData(acLocalKey(wrEditKey));
    if (edit) {
      const journal = JSON.parse(edit);
      if (journal.epoch === (wrState.editEpoch || '')) {
        wrApplyJournal(journal);
        wrJournal = journal;
      }
    }
  } catch (e) {
    wrReadError = true;
    wrSnapshot = '';
  }
}

function wrEnsureAccount() {
  if (!wrState || wrOwnerKey !== acLocalKey(wrStorageKey)) wrSwitchUser();
  return !wrReadError;
}

function wrApplyJournal(edit) {
  const b = wrState.books.find(b => b.id === edit.bookId);
  const c = b?.chapters.find(c => c.id === edit.chapter?.id);
  const patch=edit.chapter?.splice;
  if (!c || typeof edit.chapter.title!=='string' || !Number.isSafeInteger(edit.edited) ||
      !patch || !Number.isSafeInteger(patch.at) || !Number.isSafeInteger(patch.remove) ||
      patch.at<0 || patch.remove<0 || patch.at+patch.remove>c.body.length || typeof patch.text!=='string')
    throw Error('invalid saved edit');
  wrJournalBase=c.body;
  c.title=edit.chapter.title;
  c.body=c.body.slice(0,patch.at)+patch.text+c.body.slice(patch.at+patch.remove);
  b.edited = edit.edited;
  b.lastChapterId = c.id;
  if (edit.ack) {
    wrState.cloud ||= {};
    wrState.cloud[b.id] = edit.ack;
  }
}

function wrRollback() {
  wrState = wrSnapshot ? JSON.parse(wrSnapshot) : wrEmptyState();
  if (wrJournal) wrApplyJournal(wrJournal);
}

function wrWriteJournal(edit) {
  if (wrReadError || wrOwnerKey !== acLocalKey(wrStorageKey)) return false;
  try {
    if (Android.saveData(acLocalKey(wrEditKey), JSON.stringify(edit)) !== true) return false;
    wrJournal = edit;
    return true;
  } catch { return false; }
}

function wrTextDelta(before,after) {
  if(after.startsWith(before))return {at:before.length,remove:0,text:after.slice(before.length)};
  if(before.startsWith(after))return {at:after.length,remove:before.length-after.length,text:''};
  let at=0, end=0;
  const size=Math.min(before.length,after.length);
  while(at<size && before.charCodeAt(at)===after.charCodeAt(at))at++;
  while(end<size-at && before.charCodeAt(before.length-1-end)===after.charCodeAt(after.length-1-end))end++;
  return {at,remove:before.length-at-end,text:after.slice(at,after.length-end)};
}

function wrPersistEdit(b, c, previousBody) {
  if (wrJournal && (wrJournal.bookId !== b.id || wrJournal.chapter.id !== c.id)) {
    // One editor can be active. Commit its previous chapter before reusing the journal.
    return wrPersist(false);
  }
  if(!wrJournal)wrJournalBase=previousBody;
  const chapter={id:c.id,title:c.title,splice:wrTextDelta(wrJournalBase,c.body)};
  const edit = {epoch: wrState.editEpoch || '', bookId: b.id, chapter, edited: b.edited, ack: wrState.cloud?.[b.id]};
  if (!wrWriteJournal(edit)) { wrRollback(); return false; }
  window.drChanged?.();
  return true;
}

function wrPersistAcknowledgement(bookId) {
  if (wrJournal?.bookId !== bookId) return wrPersist(false, false);
  return wrWriteJournal({...wrJournal, ack: wrState.cloud[bookId]});
}

function wrPersist(showFailure = true, notify = true) {
  try {
    if (wrReadError || wrOwnerKey !== acLocalKey(wrStorageKey)) throw Error();
    if (wrJournal) wrState.editEpoch = wrId();
    const json = JSON.stringify(wrState);
    if (Android.saveData(wrOwnerKey, json) !== true) throw Error();
    wrSnapshot = json;
    if (wrJournal) {
      // A crash before deleting the old journal is safe: the new snapshot has a new epoch.
      wrJournal = null;
      wrJournalBase = '';
      try { Android.saveData(acLocalKey(wrEditKey), ''); } catch {}
    }
    if(notify){window.arChanged?.();window.drChanged?.();}
    return true;
  } catch (e) {
    wrRollback();
    if (showFailure) alert('未能保存作品，请检查设备的可用空间后重试。');
    return false;
  }
}

function wrId() {
  if (globalThis.crypto && typeof crypto.randomUUID === 'function') return 'wr-' + crypto.randomUUID();
  const bits = new Uint32Array(4);
  crypto.getRandomValues(bits);
  return 'wr-' + [...bits].map((n) => n.toString(16).padStart(8, '0')).join('');
}
function wrEsc(s) {
  return String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
}
function wrShelfBooks() {
  if (!wrEnsureAccount()) return [];
  return wrState.books.map(({ id, title, author, color, coverImage }) => ({ id, title, author, color, coverImage }));
}
function wrShelfBook() {
  return wrShelfBooks()[0] || null;
}
function wrBook() {
  return wrState.books.find((b) => b.id === wrBookId) || wrState.books[0];
}
function wrChapter(b = wrBook()) {
  return b?.chapters.find((c) => c.id === wrChapterId) || b?.chapters[0];
}
function wrCount(s) {
  // Avoid allocating an array of every character when sorting large works.
  // Count a surrogate pair as one character and ignore whitespace.
  return String(s || '').replace(/\s|[\uD800-\uDBFF](?=[\uDC00-\uDFFF])/g, '').length;
}
function wrTotal(b) {
  return b.chapters.reduce((n, c) => n + wrCount(c.body), 0);
}
function wrNum(n) {
  return n < 11 ? '〇一二三四五六七八九十'[n] : String(n);
}
function wrBtn(icon, label, act, cls = '') {
  return `<button class="wrIcon ${cls}" type="button" aria-label="${wrEsc(label)}" title="${wrEsc(label)}" onclick="${act}">${ic(icon, 19)}</button>`;
}
function wrAction(label, act, icon = '', cls = 'primary') {
  return `<button class="${cls} wrAction" type="button" onclick="${act}">${icon ? ic(icon, 17) : ''}${label}</button>`;
}
function wrEmptyBook() {
  return (
    topbar('我的作品', 'studio') +
    `<div class="wrBody wrEmpty"><h2>还没有作品</h2><p>新建一本作品，写下第一章。</p>${wrAction('新建作品', 'wrNew()', 'plus')}</div>`
  );
}
function wrCover(b, small = false) {
  if (b.coverImage) return `<div class="wrCover ${small ? 'wrCoverSmall' : ''}" aria-hidden="true"><img class="wrCoverImage" src="${wrEsc(b.coverImage)}" alt=""></div>`;
  return `<div class="wrCover ${b.color || 'teal'} ${small ? 'wrCoverSmall' : ''}" aria-hidden="true"><div class="wrCoverLines"><i></i><i></i><i></i><i></i><i></i></div><b>${wrEsc(b.title || '新作品')}</b><span>${wrEsc(b.author || '佚名')}</span></div>`;
}

function wrSelectBook(id) {
  const b = wrState.books.find((entry) => entry.id === id);
  if (!b) return false;
  wrBookId = b.id;
  wrChapterId = (b.chapters.find((c) => c.id === b.lastChapterId) || b.chapters[0])?.id || '';
  wrManage = '';
  return true;
}
function wrOpenBook(id) {
  if (wrSelectBook(id)) go('chapters');
}
function wrEdit(id) {
  const b = wrBook();
  if (b && b.chapters.some((c) => c.id === id)) {
    wrChapterId = id;
    wrEditingId = id;
    wrEditCounted = false;
    wrUnsaved = false;
    go('editor');
  }
}
function wrContinue(id) {
  if (!wrSelectBook(id)) return;
  const c = wrChapter();
  c ? wrEdit(c.id) : go('chapters');
}
function wrNew() {
  wrCoverDraft = { id: '', title: '', author: acCurrent(), color: 'teal' };
  go('newBook');
}
function wrEditCover() {
  const {id, title, author, color, coverImage} = wrBook();
  wrCoverDraft = {id, title, author, color, coverImage};
  go('editCover');
}
function wrOpenTrash(from) {
  wrTrashBack = from || 'studio';
  go('trash');
}
function wrPreview(from, button) {
  if (from === 'editor' && wrUnsaved && !wrTyping()) return;
  if (!wrBook()) return;
  if (from === 'editor') wrRememberPreviewPlace(button);
  else wrEditorPlace = null;
  wrPreviewBack = from;
  wrShelfBack = 'home';
  wrPreviewAnchor = 0;
  if (from === 'home') {
    rdToolsShown = false;
    const position = rdState().positions['wr__'+wrBook().id];
    if (wrBook().chapters.some(c=>c.id===position?.chapter)) {
      wrChapterId=position.chapter;wrPreviewAnchor=position.anchor||0;
    }
  }
  wrPreviewToc = false;
  go('preview');
  window.acUsage?.(from === 'home' ? 'read_open' : 'work_preview');
}
function wrOpenPreviewFromShelf(id) {
  if (wrEnsureAccount() && wrSelectBook(id)) wrPreview('home');
}
function wrOpenExport(from) {
  wrExportBack = from;
  wrExportNote = '';
  go('exportBook');
}

function wrDate(stamp) {
  const d = new Date(stamp);
  if (!Number.isFinite(+d)) return '';
  const now = new Date();
  return d.toDateString() === now.toDateString() ? '今天 ' + d.toTimeString().slice(0,5)
    : (d.getFullYear() === now.getFullYear() ? '' : d.getFullYear() + '年') + (d.getMonth()+1) + '月' + d.getDate() + '日';
}

function wrGoal(book) {
  const goal = wrState.goals?.[book.id];
  return Number.isInteger(goal) && goal > 0 && goal <= 10000000 ? goal : 0;
}
function wrGoalBar(b, count) {
  const goal = wrGoal(b);
  if (!goal) return '';
  const percent = Math.min(100, Math.floor(count / goal * 100));
  return `<span class="wrProgress" aria-label="已完成 ${percent}%"><i><i style="width:${percent}%"></i></i>${percent}%</span>`;
}
function wrGoalPanel(b, count) {
  const goal = wrGoal(b);
  return `<button class="wrGoalSummary" onclick="document.getElementById('wr-goal').showModal()" aria-haspopup="dialog">
    <span>${goal ? '全书目标 ' + goal.toLocaleString() + ' 字' : '设置全书字数目标'}${ic('chevron-right',16)}</span>
    ${goal ? wrGoalBar(b,count) : ''}</button>
    <dialog id="wr-goal" class="wrPanel" aria-labelledby="wr-goal-title">
      <form onsubmit="event.preventDefault();wrSaveGoal(this)">
        <header><h2 id="wr-goal-title">全书字数目标</h2>${wrBtn('listenClose','关闭',"this.closest('dialog').close()")}</header>
        <label for="wr-goal-value">已经写下 ${count.toLocaleString()} 字</label>
        <input id="wr-goal-value" name="targetWords" type="number" inputmode="numeric" required min="1" max="10000000" step="1"
          placeholder="输入目标字数" value="${goal || ''}">
        <div class="wrPresets">${[3000,10000,50000,100000].map((n,i)=>`<button type="button" onclick="this.form.elements.targetWords.value=${n}">${['3 千','1 万','5 万','10 万'][i]}</button>`).join('')}</div>
        <p class="wrHint">按正文计算，包含标点，不计空格和换行。目标仅保存在本机此账号下。</p>
        <button type="submit" class="primary wrAction">保存目标</button>
        ${goal ? wrAction('移除目标','wrSaveGoal(this.form,true)','','wrText') : ''}
      </form>
    </dialog>`;
}
function wrSaveGoal(form, remove = false) {
  if (current !== 'chapters' || !form.isConnected || wrOwnerKey !== acLocalKey(wrStorageKey)) return;
  const b = wrBook(), goal = Number(form.elements.targetWords.value);
  if (!b || b.id !== wrBookId || (!remove && (!Number.isInteger(goal) || goal < 1 || goal > 10000000))) return;
  if (!wrState.goals || typeof wrState.goals !== 'object' || Array.isArray(wrState.goals)) wrState.goals = {};
  if (remove) delete wrState.goals[b.id];
  else wrState.goals[b.id] = goal;
  // Local goals sit beside the books, outside uploads, exports and backups.
  if (wrPersist(true, false)) {
    if (!remove) window.wkMeasure?.('writing_goal_set');
    go('chapters');
  }
}
// The studio tracks all current works. Keep this separate from each book's
// private goal, cloud payload, and manuscript backups.
function wkWritingTarget() {
  try {
    const value = acRead(acLocalKey('writer-target-v1'), 500);
    if (Number.isSafeInteger(value) && value >= 1 && value <= 99999999) return value;
  } catch { /* Allow an invalid local preference to be reset. */ }
  return 500;
}
function wkWritingGoal() {
  if (!acSessionActive() || !['me','studio'].includes(current) || document.querySelector('#wr-target')) return;
  const key = acLocalKey('writer-target-v1');
  const sheet = document.createElement('dialog');
  sheet.id = 'wr-target';
  sheet.className = 'wrPanel';
  sheet.setAttribute('aria-labelledby', 'wr-target-title');
  sheet.innerHTML = `<form>
    <header><h2 id="wr-target-title">写作目标</h2>${wrBtn('listenClose','关闭',"this.closest('dialog').close()")}</header>
    <label for="wr-target-value">累计目标字数</label>
    <input id="wr-target-value" name="target" type="number" inputmode="numeric" min="1" max="99999999" step="1" required value="${wkWritingTarget()}">
    <div class="wrPresets">${[500,1000,3000,10000].map(n=>`<button type="button" onclick="this.form.elements.target.value=${n}">${n===10000?'1 万':n}</button>`).join('')}</div>
    <p class="wrHint">统计创作台全部作品的正文字数，包含标点，不含空格和换行。这个目标保存在本机当前账号下，单本作品的目标可在作品目录中单独设置。</p>
    <p role="alert"></p><button type="submit" class="primary wrAction">保存目标</button></form>`;
  sheet.addEventListener('close', () => sheet.remove(), {once:true});
  sheet.addEventListener('submit', event => {
    event.preventDefault();
    const total = Number(event.target.elements.target.value);
    if (!sheet.isConnected || !acSessionActive() || key !== acLocalKey('writer-target-v1') ||
        !Number.isSafeInteger(total) || total < 1 || total > 99999999) return;
    try { acStore(key, total); }
    catch {
      sheet.querySelector('[role="alert"]').textContent = '未能保存目标，请检查本机可用空间后再试。';
      return;
    }
    sheet.close();
    window.wkMeasure?.('writing_goal_set');
    go(current);
  });
  document.getElementById('screen').append(sheet);
  sheet.showModal();
}
function wrEntry(b, count) {
  const c = b.chapters.find(c=>c.id===b.lastChapterId) || b.chapters[0];
  const label = c ? c.title.trim() || '无题' : '还没有章节';
  const cover = b.coverImage ? wrCover(b, true)
    : `<i class="wrPad ${wrColors.includes(b.color) ? b.color : 'teal'}" aria-hidden="true">${ic('feather',25)}</i>`;
  return `<div class="wrBookRow"><button class="wrOpenRow" onclick="wrContinue('${b.id}')" aria-label="继续写作，${wrEsc(b.title)}，${wrEsc(label)}">
    ${cover}<span><b>${wrEsc(b.title)}</b><small><span>${wrEsc(label)}</span> · ${count.toLocaleString()} 字</small>
    ${wrManage === 'books' ? `<small>${b.chapters.length} 章　${wrDate(b.edited)}</small>` : ''}
    ${wrGoalBar(b,count)}</span></button>${wrManage === 'books' ? wrBtn('trash-2', '移至回收站', `wrRemove('book','${b.id}')`) : wrBtn('chevron-right', '查看作品章节', `wrOpenBook('${b.id}')`)}</div>`;
}
function wrListEntries(query='', sort='edited', totals) {
  const key = query.trim().toLowerCase();
  const entries = wrState.books.filter(b => !key || [b.title, b.author].some(text => text.toLowerCase().includes(key)))
    .map(book => ({book, count:totals?.get(book) ?? wrTotal(book)}));
  entries.sort((a,b)=> sort === 'title' ? a.book.title.localeCompare(b.book.title,'zh-CN')
    : sort === 'count' ? b.count-a.count : (b.book.edited||0)-(a.book.edited||0));
  return entries.map(({book,count})=>wrEntry(book,count)).join('') || '<p class="wrHint">没有找到作品，换个书名或笔名试试。</p>';
}
function wrShowEntries(toggle=false) {
  if (current!=='studio') return;
  if (toggle) wrManage=wrManage==='books'?'':'books';
  document.getElementById('wr-manage').textContent=wrManage==='books'?'完成':'管理';
  document.getElementById('wr-list').innerHTML=wrListEntries(document.getElementById('wr-search').value,document.getElementById('wr-sort').value);
}
function wrToggleFilters(button) {
  const filters=document.getElementById('wr-filters');
  filters.hidden=!filters.hidden;
  button.setAttribute('aria-expanded', String(!filters.hidden));
  if (!filters.hidden) return document.getElementById('wr-search').focus();
  document.getElementById('wr-search').value='';
  document.getElementById('wr-sort').value='edited';
  wrShowEntries();
}
function wrStudio() {
  const books=wrState.books, totals=new Map(books.map(b=>[b,wrTotal(b)]));
  const total=books.reduce((n,b)=>n+totals.get(b),0), target=wkWritingTarget();
  const percent=Math.min(100,total*100/target);
  const stacked=total>=10000 || String(total).length+String(target).length>7;
  const shortcuts=[
    ['mail','投稿清单','wkOpenCall()'],['newspaper','文学期刊','wkDirectory(2)'],
    ['layers-3','写作平台','wkDirectory(3)'],['quote','摘录本',"rdNotebook('studio')"]
  ];
  return `<main class="wrBody wrStudio">
    <header class="wrStudioHead"><h1>创作台</h1>${wrAction('新作品','wrNew()','plus','wrCreateAction')}</header>
    <button type="button" class="wrTargetCard" aria-haspopup="dialog" onclick="wkWritingGoal()">
      <span class="wrLegend">写作目标</span>
      <span class="wrTargetTotal ${stacked?'wrTargetLong':''}"><b>${total}</b> <span>/ ${target} 字</span></span>
      <span class="wrTargetTrack"><i style="width:${percent}%"></i></span>
      <span class="wrTargetLink">调整目标 ${ic('chevron-right',14)}</span>
    </button>
    <div class="wrResources">${shortcuts.map(([icon,label,action])=>`<button type="button" onclick="${action}"><i>${ic(icon,22)}</i>${label}</button>`).join('')}</div>
    ${window.wkAskCard?.('写完了，下一步投给谁？') || ''}
    ${books.length ? `<div class="wrSection wrWorksHead"><h2>我的作品 <small>${books.length}</small></h2>
      <button type="button" class="wrIcon" aria-label="搜索和排序作品" aria-controls="wr-filters" aria-expanded="false" onclick="wrToggleFilters(this)">${ic('search',18)}</button>
      <button id="wr-manage" class="wrText" onclick="wrShowEntries(true)">${wrManage === 'books' ? '完成' : '管理'}</button></div>
    <div id="wr-filters" hidden class="wrFilters"><label>${ic('search',18)}<input id="wr-search" type="search" aria-label="搜索作品" placeholder="搜索书名或作者" oninput="wrShowEntries()"></label>
      <label>${ic('arrow-up-down',16)}<select id="wr-sort" aria-label="作品排序" onchange="wrShowEntries()">
        <option value="edited">最近编辑</option><option value="title">按书名</option><option value="count">字数最多</option>
      </select></label>
    </div><div id="wr-list">${wrListEntries('','edited',totals)}</div>` : wrIdeas()}
    <div class="wrShortcuts">
      <button type="button" onclick="go('wrBackup')">${ic('archive',18)}作品备份</button>
      <button type="button" onclick="wrOpenTrash('studio')">${ic('archive-restore',18)}回收站 ${wrState.trash.length || ''}</button>
    </div>
  </main>${tabs('studio')}`;
}
const wrPrompts = [
  {title:'寄给明天的信',body:'信箱里有一封你十年后写给自己的信，信里只有一个地址。你决定去看看。'},
  {title:'一间旧书店',body:'写一间只在雨天开门的书店。今天第一位客人，带来了一本从未出版的书。'},
  {title:'同一张车票',body:'用两个陌生人的视角，分别写下同一趟列车上的十五分钟。'}
];
function wrIdeas() {
  return `<div class="wrSection"><h2>开篇练习</h2></div>${wrPrompts.map((idea,i)=>`<button class="wrIdea" onclick="wrInspire(wrPrompts[${i}])"><strong>${idea.title}</strong>${idea.body}${ic('chevron-right',16)}</button>`).join('')}`;
}
function wrInspire(idea={}) {
  if (!acSessionActive() || !wrEnsureAccount()) return go('studio');
  const title=String(idea.title||'').trim().slice(0,50);
  wrCoverDraft={id:'',title,author:acCurrent(),color:'teal',idea:String(idea.body||'').trim().slice(0,1500)};
  go('newBook');
}

function wrCoverControls() {
  const draft = wrCoverDraft;
  const swatches = wrColors.map((color, i) => {
    const chosen = !draft.coverImage && draft.color === color;
    return `<button type="button" aria-label="${['墨绿', '沙金', '陶红'][i]}书衣" aria-pressed="${chosen}" class="${color} ${chosen ? 'on' : ''}" onclick="wrSetColor('${color}')">${ic('check', 14)}</button>`;
  }).join('');
  return `${wrCover(draft)}<div class="wrCoverChoices"><h2>作品封面</h2>
    <span id="wr-swatch-label">选择书衣颜色</span>
    <div class="wrSwatches" role="group" aria-labelledby="wr-swatch-label">${swatches}</div></div>
    <div class="wrCoverActions"><button type="button" class="wrPickCover" onclick="wrPickCover()">${draft.coverImage ? '从相册更换' : '从相册选图'}</button>
    ${window.wkAiAvailable?.() ? `<button type="button" class="wkArtCoverButton" onclick="wkOpenArt('cover')">AI 生成封面</button>` : ''}</div>`;
}
function wrNewBook() {
  const d = wrCoverDraft;
  if (!d) return wrEmptyBook();
  const editing = Boolean(d.id);
  return (
    topbar(editing ? '编辑封面' : '新建作品', editing ? 'chapters' : 'studio') +
    `<form class="wrBody wrForm" onsubmit="return wrCreate(event)">${d.idea ? `<aside class="wrPrompt"><strong>写作灵感</strong><p>${wrEsc(d.idea)}</p></aside>` : ''}<div class="wrNewCover">${wrCoverControls()}</div>
    <p id="wr-cover-note" class="wrHint" role="status"></p>
    <label>书名 <input id="wr-new-title" maxlength="50" required value="${wrEsc(d.title)}" placeholder="为这本书起个名字" oninput="wrNewCoverLive()"></label>
    <label>作者 <input id="wr-new-author" maxlength="40" value="${wrEsc(d.author)}" placeholder="输入笔名" oninput="wrNewCoverLive()"></label>
    <button type="submit" class="primary wrAction">${editing ? '保存修改' : '创建作品'} ${ic(editing ? 'check' : 'arrow-right', 16)}</button></form>`
  );
}
function wrSetColor(color) {
  wrCoverDraft.color = color;
  delete wrCoverDraft.coverImage;
  document.querySelector('.wrNewCover').innerHTML = wrCoverControls();
  document.getElementById('wr-cover-note').textContent = '';
}
function wrNewCoverLive() {
  wrCoverDraft.title = document.getElementById('wr-new-title').value;
  wrCoverDraft.author = document.getElementById('wr-new-author').value;
  if (wrCoverDraft.coverImage) return;
  const card = document.querySelector('.wrNewCover .wrCover');
  card.querySelector(':scope > b').textContent = wrCoverDraft.title.trim() || '新作品';
  card.querySelector(':scope > span').textContent = wrCoverDraft.author.trim() || '佚名';
}

function wrPickCover() {
  if (!wrCoverDraft || wrFileRequest) return;
  wrFileRequest = {kind: 'cover', owner: wrOwnerKey, draft: wrCoverDraft};
  try { Android.pickCover(); }
  catch (e) { window.coverPicked('', '无法打开系统图片选择器。'); }
}
window.coverPicked = function (image, message) {
  const req = wrFileRequest;
  if (!req || req.kind !== 'cover') return;
  wrFileRequest = null;
  if (req.owner !== acLocalKey(wrStorageKey) || req.draft !== wrCoverDraft ||
      (current !== 'newBook' && current !== 'editCover')) return;
  if (image && wrValidPhoto(image)) {
    wrCoverDraft.coverImage = image;
    document.querySelector('.wrNewCover').innerHTML = wrCoverControls();
  } else if (image) {
    message = '图片无法读取，请重新选择。';
  }
  document.getElementById('wr-cover-note').textContent = message || '';
};

function wrCreate(event) {
  event.preventDefault();
  const input = document.getElementById('wr-new-title');
  const title = input.value.trim();
  if (!title) {
    input.setCustomValidity('请填写书名');
    input.reportValidity();
    input.setCustomValidity('');
    return false;
  }
  const author = document.getElementById('wr-new-author').value.trim() || '佚名';
  const color = wrCoverDraft?.color || 'teal';
  const coverImage = wrCoverDraft?.coverImage;
  if (wrCoverDraft?.id) {
    const book = wrState.books.find(b => b.id === wrCoverDraft.id);
    if (!book) return false;
    Object.assign(book, {title, author, color, coverImage, edited: wrTouch(book)});
    if (wrPersist()) {
      wrCoverDraft = null;
      wrOpenBook(book.id);
    }
    return false;
  }
  const first = { id: wrId(), title: '第一章', body: '' };
  const book = {
    id: wrId(),
    title,
    author, color, coverImage,
    chapters: [first],
    edited: Date.now(),
    lastChapterId: first.id,
  };
  wrState.books.unshift(book);
  if (wrPersist()) {
    wrCoverDraft = null;
    window.acUsage?.('work_create');
    wrOpenBook(book.id);
  }
  return false;
}

function wrTouch(book){return Math.max(Date.now(),(book.edited||0)+1);}
function wrAdd() {
  const b = wrBook();
  if (!b) return;
  const chapter = { id: wrId(), title: '新章节', body: '' };
  b.chapters.push(chapter);
  b.edited = wrTouch(b);
  b.lastChapterId = chapter.id;
  if (wrPersist()) {
    window.acUsage?.('chapter_add');
    wrEdit(chapter.id);
  }
}
function wrReorder(id, delta) {
  const b = wrBook();
  if (!b) return;
  const i = b.chapters.findIndex((c) => c.id === id);
  const dest = i + delta;
  if (!delta || i < 0 || dest < 0 || dest >= b.chapters.length) return;
  b.chapters.splice(dest, 0, b.chapters.splice(i, 1)[0]);
  b.edited = wrTouch(b);
  if (wrPersist()) {
    window.acUsage?.('chapter_reorder');
    go('chapters');
  }
}
function wrRemove(kind, id) {
  const b = kind === 'book' ? wrState.books.find((x) => x.id === id) : wrBook();
  if (!b) return;
  const list = kind === 'book' ? wrState.books : b.chapters;
  const pos = list.findIndex((x) => x.id === id);
  if (pos < 0) return;
  const item = list.splice(pos, 1)[0];
  if(kind==='chapter') b.edited=wrTouch(b);
  wrState.trash.unshift({ id: wrId(), kind, pos, item, bookId: b.id, bookTitle: b.title, at: Date.now() });
  if (wrPersist()) {
    window.acUsage?.(kind === 'book' ? 'work_trash' : 'chapter_trash');
    go(kind === 'book' ? 'studio' : 'chapters');
  }
}
function wrRestoreInto(list, entry) {
  const index = wrState.trash.indexOf(entry);
  let pos = entry.pos;
  // Each position was recorded in the shorter list visible at deletion time.
  // Replay later deletions in chronological order and keep their positions valid.
  for (let i = index - 1; i >= 0; i--) {
    const later = wrState.trash[i];
    if (later.kind !== entry.kind || (entry.kind === 'chapter' && later.bookId !== entry.bookId)) continue;
    if (later.pos < pos) pos--;
    else later.pos++;
  }
  list.splice(Math.min(pos, list.length), 0, entry.item);
  wrState.trash.splice(index, 1);
}
function wrRestore(id) {
  const t = wrState.trash.find((t) => t.id === id);
  if (!t) return;
  if (t.kind === 'book') {
    wrRestoreInto(wrState.books, t);
  } else {
    let b = wrState.books.find((b) => b.id === t.bookId);
    if (!b) {
      const removed = wrState.trash.find((entry) => entry.kind === 'book' && entry.item.id === t.bookId);
      if (!removed) return;
      b = removed.item;
      wrRestoreInto(wrState.books, removed);
    }
    wrRestoreInto(b.chapters, t);
    b.edited=wrTouch(b);
  }
  if (wrPersist()) {
    window.acUsage?.(t.kind === 'book' ? 'work_restore' : 'chapter_restore');
    go('trash');
  }
}

function wrChapters() {
  const b = wrBook();
  if (!b) return wrEmptyBook();
  const manage = wrManage === 'chapters', count = wrTotal(b);
  return (
    topbar('作品目录', 'studio', wrBtn('file-output', '导出作品', "wrOpenExport('chapters')")) +
    `<div class="wrBody wrDirectory"><div class="wrBookHead">${wrCover(b, true)}<div class="wrBookInfo"><h1>${wrEsc(b.title)}</h1><p>${wrEsc(b.author)}</p><small>${b.chapters.length} 章 · ${count.toLocaleString()} 字</small></div>${wrGoalPanel(b,count)}
    <div class="wrBookTools"><button class="wrEditCover" type="button" onclick="wrEditCover()">${ic('notebook-pen',16)}编辑封面</button>
    ${window.wkAiAvailable?.() || b.characters?.length ? `<button type="button" class="wkArtBookButton" onclick="wkOpenArt('character')">${ic('user-round',16)}人物图<small data-art-count>${b.characters?.length ? b.characters.length+' 张' : ''}</small></button>` : ''}</div></div>
  <div class="wrSection"><h2>章节目录</h2><button class="wrText" onclick="wrManage=wrManage==='chapters'?'':'chapters';go('chapters')">${ic(manage ? 'check' : 'list-ordered', 15)}${manage ? '完成' : '管理章节'}</button></div>
  ${b.chapters.length > 1 && !manage ? `<div class="wrFilters"><label>${ic('search',18)}<input type="search" placeholder="搜索章节名或正文" aria-label="搜索章节" oninput="wrFilterChapters(this.value)"></label></div><p class="wrHint" role="status" id="wr-chapter-note"></p>` : ''}
  <div class="wrChapterList">${
    b.chapters
      .map(
        (c, i) =>
          `<div class="wrChapterRow"><span class="wrIndex">${String(i + 1).padStart(2, '0')}</span><button class="wrTitleBtn" onclick="wrEdit('${c.id}')"><b>${wrEsc(c.title)}</b><small>${wrCount(c.body).toLocaleString()} 字${c.id===b.lastChapterId ? '<em>最近编辑</em>' : ''}</small></button>${
            manage
              ? `<div class="wrOrder"><button aria-label="上移" onclick="wrReorder('${c.id}',-1)" ${i === 0 ? 'disabled' : ''}>${ic('arrow-up', 15)}</button><button aria-label="下移" onclick="wrReorder('${c.id}',1)" ${i === b.chapters.length - 1 ? 'disabled' : ''}>${ic('arrow-down', 15)}</button>${wrBtn('trash-2', '移除章节', `wrRemove('chapter','${c.id}')`)}</div>`
              : wrBtn('chevron-right', '编辑章节', `wrEdit('${c.id}')`)
          }</div>`,
      )
      .join('') || '<p class="wrHint">添加章节，开始写正文。</p>'
  }</div>
  <div class="wrChActions">${wrAction('添加章节', 'wrAdd()', 'plus')}${wrAction('预览与听书', "wrPreview('chapters')", 'book-open', 'secondary')}</div>
  ${manage ? `<button class="wrUtility" onclick="wrOpenTrash('chapters')">${ic('archive-restore', 16)} 回收站 <span>${wrState.trash.length}</span>${ic('chevron-right', 15)}</button>` : ''}</div>`
  );
}

function wrFilterChapters(query) {
  const key = query.trim().toLowerCase(), chapters = wrBook().chapters;
  let found = 0;
  document.querySelectorAll('.wrChapterRow').forEach((row,i)=>{
    const c = chapters[i];
    const match = c && (!key || c.title.toLowerCase().includes(key) || c.body.toLowerCase().includes(key));
    row.hidden = !match;
    if (match) found++;
  });
  document.getElementById('wr-chapter-note').textContent = key ? (found ? '找到 ' + found + ' 章' : '没有匹配的章节') : '';
}

function wrTyping() {
  const b = wrBook(),
    c = wrChapter(b);
  const input = document.getElementById('wr-text');
  if (!c || !input) return false;
  const title = document.getElementById('wr-title').value.trim() || '无题';
  const body = wrSurfaceText(input);
  input.dataset.empty = String(body.length === 0);
  const changedBody = c.body !== body && c.body.replace(/\r\n?/g, '\n') !== body;
  const changed = c.title !== title || changedBody;
  const previousBody = c.body;
  c.title = title;
  if (changedBody) c.body = body;
  const needsSave = changed || b.lastChapterId !== c.id || wrUnsaved;
  if(needsSave)b.edited = wrTouch(b);
  b.lastChapterId = c.id;
  const count = wrCount(c.body);
  wrUnsaved = needsSave && !wrPersistEdit(b, c, previousBody);
  if (!wrUnsaved && changed && !wrEditCounted) {
    wrEditCounted = true;
    window.acUsage?.('chapter_edit');
  }
  document.getElementById('wr-count').textContent = count + ' 字';
  const status = document.getElementById('wr-saved');
  if (status.saveFailed !== wrUnsaved) {
    status.saveFailed = wrUnsaved;
    if (wrUnsaved) status.innerHTML = '<button type="button" class="wrSaveRetry" onclick="wrTyping()">未能保存到本机，点此重试</button>';
    else status.textContent = window.drMessage?.(b) || '';
  }
  return !wrUnsaved;
}

function wrVisitAdvisor(button, call) {
  if (current !== 'editor' || (wrUnsaved && !wrTyping())) return;
  wrRememberPreviewPlace(button);
  if (call) wkOpenCall();
  else wkOpenAdvisor();
}

function wrEditor() {
  const b = wrBook(),
    c = wrChapter(b);
  if (!b) return wrEmptyBook();
  if (!c) return wrChapters();
  return `<main class="wrDesk">
    <header class="wrDeskBar">
      <button type="button" class="wrDeskBack" aria-label="返回作品目录" onclick="wrBack('editor')">${ic('chevron-left',22)}</button>
      <button type="button" aria-label="章节历史" onclick="wrOpenHistory()">${ic('history',19)}</button>
      <h1>编辑章节</h1>
      <button type="button" aria-label="查找与替换" aria-haspopup="dialog" onpointerdown="wrRememberEditorSelection(this)" onclick="wrOpenFind(this)">${ic('search',20)}</button>
      <button type="button" aria-label="读者预览" onpointerdown="wrRememberEditorSelection(this)"
        onclick="wrPreview('editor',this)">${ic('book-open',17)}预览</button>
    </header>
    <div class="wrDeskScroll">
      <div class="wrDeskPage">
        <div class="wrDeskFolio"><span>第${wrNum(b.chapters.indexOf(c)+1)}章</span><span>${wrEsc(b.title)}</span>
          ${window.wkAiTextButton?.() || ''}
        </div>
        <textarea id="wr-title" rows="1" class="wrDeskTitle" aria-label="章节标题" placeholder="章节标题"
          maxlength="60" enterkeyhint="next" onkeydown="wrTitleKey(event)" oninput="wrTitleInput(this)">${wrEsc(c.title)}</textarea>
        <div class="wrDeskRule" aria-hidden="true"></div>
        ${wrSurfaceMarkup(c.body)}
      </div>
    </div>
    <div id="wr-saved" role="status" aria-atomic="true"></div>
    <footer class="wrDeskFoot" aria-label="章节工具">
      <span id="wr-count">${wrCount(c.body)} 字</span>
      <button type="button" class="wrDeskLayoutOpen wrAdvisorBtn" onpointerdown="wrRememberEditorSelection(this)" onclick="wrVisitAdvisor(this,false)">${ic('sparkles',17)}周末先生</button>
      <button type="button" class="wrDeskLayoutOpen" onpointerdown="wrRememberEditorSelection(this)" onclick="wrVisitAdvisor(this,true)">${ic('mail',17)}投稿</button>
      <button id="wr-layout-open" class="wrDeskLayoutOpen" type="button" aria-haspopup="dialog" aria-expanded="false" aria-controls="wr-layout"
        onpointerdown="wrRememberEditorSelection(this)" onclick="wrOpenLayout(this)">${ic('type',17)}排版</button>
    </footer>
    ${wrLayoutPanel()}${wrFindPanel()}
  </main>`;
}
async function wrOpenHistory(version) {
  if (current === 'editor' && wrUnsaved && !wrTyping()) return;
  const b = wrBook(), c = wrChapter(b);
  if (!b || !c) return;
  const view = {bookId:b.id, chapterId:c.id, version, shown:8000, items:[], loading:true, error:''};
  wrHistoryView = view;
  go('wrHistory');
  try {
    if (!window.drOnline?.() || !drNetwork()) throw Error('联网后可以查看已保存到云端的历史版本。');
    if (!wrState.cloud?.[b.id]) { view.loading = false;return; }
    const query = '?chapter='+encodeURIComponent(c.id)+(version?'&version='+version:'');
    const result = await acApi('drafts/'+b.id+query, undefined, acSession);
    if (version) {
      if (typeof result.chapter?.body !== 'string') throw Error('当前服务器暂不支持章节历史。');
      view.chapter = result.chapter;
    } else {
      if (!Array.isArray(result.items)) throw Error('当前服务器暂不支持章节历史。');
      view.items = result.items;
    }
  } catch(error) { view.error = String(error.message || '历史版本读取失败。'); }
  finally {
    view.loading=false;
    if (wrHistoryView===view && current==='wrHistory') go('wrHistory');
  }
}

function wrHistoryPage() {
  const view=wrHistoryView;
  if(!view)return wrChapters();
  let body='';
  if(view.loading)body='<p role="status">正在读取历史版本…</p>';
  else if(view.error)body='<p>'+wrEsc(view.error)+'</p>'+wrAction('重新读取','wrOpenHistory('+Number(view.version||0)+')');
  else if(view.chapter){
    const c=view.chapter;
    body='<h2>'+wrEsc(c.title)+'</h2><p>'+wrEsc(new Date(c.saved).toLocaleString())+'</p>'+
      wrAction('恢复为新章节','wrCopyHistory()')+
      '<p style="white-space:pre-wrap;overflow-wrap:anywhere">'+wrEsc(c.body.slice(0,view.shown))+'</p>'+
      (view.shown<c.body.length?wrAction('继续预览',"wrHistoryView.shown+=8000;go('wrHistory')"):'');
  }else{
    body='<p class="wrHint">保留最近 20 个已替换的云端版本。账号历史空间满时会先清理最早的版本。</p>'+
      (view.items.map(v=>'<button class="wrUtility" onclick="wrOpenHistory('+Number(v.version)+')">'+
        wrEsc(v.title)+' · '+wrEsc(new Date(v.saved).toLocaleString())+'</button>').join('')||'<p>这章还没有历史版本。</p>');
  }
  return wrTopBack('章节历史','wrHistory','')+'<div class="wrBody wrHistory">'+body+'</div>';
}

function wrCopyHistory() {
  const view=wrHistoryView, b=wrBook();
  if(current!=='wrHistory' || !view?.chapter || !b || b.id!==view.bookId ||
      !b.chapters.some(c=>c.id===view.chapterId))return;
  const c={id:wrId(),title:view.chapter.title.slice(0,54)+'（历史副本）',body:view.chapter.body};
  b.chapters.splice(b.chapters.findIndex(c=>c.id===view.chapterId)+1,0,c);
  b.lastChapterId=c.id;b.edited=wrTouch(b);
  if(wrPersist()){wrHistoryView=null;wrEdit(c.id);}
}
function wrPreviewChapter(id) {
  wrChapterId = id;
  wrPreviewToc = false;
  wrPreviewAnchor=0;
  if(wrPreviewBack==='home'){
    rdState().positions['wr__'+wrBook().id]={chapter:id,anchor:0};rdSave();
  }
  go('preview');
}
// Keep the live page mounted so collapsing the directory preserves the exact
// column, text anchor and draft snapshot, even after a long scroll in the list.
function wrPreviewDirectory(book, chapter) {
  const rows=book.chapters.map((item,index)=>{
    const selected=item===chapter;
    const title=item.title.trim() || '无题';
    return `<button type="button" data-chapter="${wrEsc(item.id)}" ${selected?'aria-current="location"':''}
      onclick="wrChoosePreview(this.dataset.chapter)">
      <span aria-label="第 ${index+1} 章">${String(index+1).padStart(2,'0')}</span>
      <b>${wrEsc(title)}</b>
      <small>${selected?ic('book-open',15)+'当前章':wrCount(item.body).toLocaleString()+' 字'}</small>
    </button>`;
  });
  return `<header><h2 id="wr-toc-title">章节目录</h2><span>共 ${rows.length} 章</span>
    <button type="button" autofocus aria-label="收起章节目录" onclick="wrTogglePreviewToc()">收起${ic('chevron-down',17)}</button></header>
    ${rows.length>=8?`<label class="wrTocSearch">${ic('search',17)}
      <input type="search" aria-label="查找章节" placeholder="输入章节标题或章号" maxlength="60"
        autocomplete="off" oninput="wrFilterPreview(this)"></label>`:''}
    <div class="wrPreviewMenu">${rows.join('')}<p role="status" hidden>没有找到匹配的章节</p></div>`;
}
function wrPreviewCenterChapter() {
  if(!wrPreviewToc)return;
  const sheet=document.getElementById('wr-preview-toc');
  if(!sheet?.open || sheet.querySelector('input')?.value.trim())return;
  const row=sheet.querySelector('[aria-current]'),list=sheet.querySelector('.wrPreviewMenu');
  if(!row)return;
  // Aim for the middle, aligning the first visible chapter to a whole row.
  const room=list.clientHeight-row.offsetHeight;
  let first=row;
  while(first.previousElementSibling && first.offsetTop-row.offsetTop > -room/2){
    const previous=first.previousElementSibling;
    if(previous.offsetTop < row.offsetTop-room+6)break;
    first=previous;
  }
  list.scrollTop=Math.max(0,first.offsetTop-5);
}
globalThis.addEventListener?.('resize',wrPreviewCenterChapter);
function wrFilterPreview(input) {
  const query=input.value.trim().toLocaleLowerCase();
  const list=input.closest('dialog').querySelector('.wrPreviewMenu');
  let found=false;
  list.querySelectorAll('button').forEach((row,index)=>{
    row.hidden=!!query && index+1!==Number(query) && !row.querySelector('b').textContent.toLocaleLowerCase().includes(query);
    if(!row.hidden)found=true;
  });
  list.querySelector('[role="status"]').hidden=found;
  if(query)list.scrollTop=0;
  else wrPreviewCenterChapter();
}
function wrChoosePreview(id) {
  if(!wrPreviewToc || current!=='preview')return;
  wrTogglePreviewToc();
  if(id!==wrChapter()?.id && wrBook()?.chapters.some(item=>item.id===id))wrPreviewChapter(id);
}
function wrTogglePreviewToc() {
  const sheet=document.getElementById('wr-preview-toc'),book=wrBook();
  if(current!=='preview'||!sheet)return;
  const trigger=document.querySelector('[aria-controls="wr-preview-toc"]');
  if(sheet.open){
    wrPreviewToc=false;
    sheet.close();
    sheet.replaceChildren();
    trigger.setAttribute('aria-expanded','false');
    if(wrPreviewBack==='home'&&!rdToolsShown){
      rdSyncTools(sheet.closest('.wrShelfReader'));
      rdReflow();
    }
    return;
  }
  if(!book?.chapters.length)return;
  window.wkListenClose?.();
  window.rdDropFold?.();
  sheet.innerHTML=wrPreviewDirectory(book,wrChapter(book));
  sheet.oncancel=event=>{event.preventDefault();wrTogglePreviewToc();};
  sheet.onclick=event=>{
    if(event.target!==sheet)return;
    const box=sheet.getBoundingClientRect();
    if(event.clientX<box.left || event.clientX>box.right || event.clientY<box.top || event.clientY>box.bottom)wrTogglePreviewToc();
  };
  wrPreviewToc=true;
  trigger.setAttribute('aria-expanded','true');
  sheet.showModal();
  wrPreviewCenterChapter();
}
function wrPreviewColumns(b,c,reading) {
  // The editor counts every newline, even when preview omits empty paragraphs.
  let offset=0;
  const paragraphs=c?.body.split(/\r\n?|\n/).map(line=>{
    const start=offset;
    offset+=line.length+1;
    if (!line.trim()) return '';
    return `<p${reading?'':' data-draft-start="'+start+'"'}>${wrEsc(line)}</p>`;
  }).join('');
  const pages=c?`<h1>${wrEsc(c.title)}</h1><div class="wrProse">${paragraphs || '<p class="wrBlankText">这一章还没有正文。</p>'}</div>`:'<p class="wrHint">这本作品还没有章节。</p>';
  const header=reading?'':`<div class="wrPreviewHead"><span>${wrEsc(b.title)}</span><small>${wrEsc(b.author)} 著</small></div>${c?'<div class="wrPreviewLabel"><i></i>第'+wrNum(b.chapters.indexOf(c)+1)+'章<i></i></div>':''}`;
  return header+pages;
}
function wrPreviewPage() {
  const b=wrBook(), c=wrChapter(b);
  if(!b)return wrEmptyBook();
  const reading=wrPreviewBack==='home';
  wrPreviewToc=false;
  const directory=`<button type="button" ${reading?'class="wrIcon" aria-label="查看目录"':''}
    aria-haspopup="dialog" aria-controls="wr-preview-toc" aria-expanded="false"
    onclick="wrTogglePreviewToc()" ${c?'':'disabled'}>${ic('list-tree',19)}${reading?'':'目录'}</button>`;
  const canListen=c?.body.trim();
  const pager=c?`<div class="${reading?'wrPreviewFoot':'rdPager'}"><button data-previous onclick="rdTurn(-1)">${ic('chevron-left',15)} 上一页</button><span data-location></span><button data-next onclick="rdTurn(1)">下一页 ${ic('chevron-right',15)}</button></div>`:'';
  const header=reading ? rdToolsButton()+wrTopBack(wrEsc(b.title),'preview',
    (canListen?wrBtn('listen','听书','wkListenOpen()','wkListenEntry'):'')+
    (c?wrBtn('bookmark','作品书签','rdOpenWorkMarks()'):'')+directory)
    : wrTopBack('读者预览','preview','','返回');
  const footer=reading ? pager : `<footer class="rdReadFoot">${pager}
    <div class="rdReadActions">
      ${directory}
      <button type="button" class="wkListenEntry" onclick="wkListenOpen()" ${canListen?'':'disabled'}>${ic('listen',19)}听书</button>
      <button type="button" onclick="wrOpenExport('preview')">${ic('file-output',19)}导出</button>
    </div></footer>`;
  return `<div class="${reading?'rdFocusReader wrShelfReader':'wrDraftPreview'}">${header}
    <div class="rdPageStage"><div class="wrPreviewWrap"><div class="rdPageWindow"><article class="rdColumns">${wrPreviewColumns(b,c,reading)}</article></div></div></div>${footer}
    <dialog class="wrTocSheet" id="wr-preview-toc" aria-labelledby="wr-toc-title"></dialog></div>`;
}
function wrTrash() {
  return (
    topbar('回收站', wrTrashBack || 'studio') +
    `<div class="wrBody"><div class="wrSection wrTrashHead"><h2>已移除的内容</h2><small>${wrState.trash.length} 项</small></div>
  <p class="wrHint">恢复的作品会回到创作台，章节会回到原书目录。</p>
  ${wrState.trash.map((t) => `<div class="wrTrashRow"><div class="wrTintIcon">${ic(t.kind === 'book' ? 'book' : 'file-text', 20)}</div><div><b>${wrEsc(t.item.title)}</b><small>${t.kind === 'book' ? '作品 · ' + t.item.chapters.length + ' 章' : '章节 · ' + wrEsc(t.bookTitle)}</small></div><button class="wrPill" onclick="wrRestore('${t.id}')">恢复</button></div>`).join('') || `<div class="wrEmpty">${ic('archive', 32)}<h2>回收站是空的</h2><p>移除的作品和章节会出现在这里。</p></div>`}</div>`
  );
}
function wrExportText(b) {
  const chapters=b.chapters.map((c,i)=>{
    const title=c.title.trim(), label='第'+wrNum(i+1)+'章';
    const heading=/^第[一二三四五六七八九十百千万零〇两0-9]+[章节回]/.test(title)?title:[label,title].filter(Boolean).join('　');
    return heading+'\n\n'+c.body;
  });
  return [b.title,b.author+' 著',...chapters].join('\n\n');
}
function wrFileName(b,format='txt') {
  return (b.title.replace(/[\\/:*?"<>|]/g,'_').trim() || '作品')+'.'+format;
}
function wrExportPage() {
  const b=wrBook();
  if(!b)return wrEmptyBook();
  return topbar('导出作品',wrExportBack || 'chapters')+
    `<main class="wrBody wrExport"><h1>${wrEsc(b.title)}</h1><p>${b.chapters.length} 章 · ${wrTotal(b)} 字</p>
      <details class="wrExportChapters"><summary><b>查看导出目录</b>${ic('chevron-down',14)}</summary>
      <ol>${b.chapters.map(c=>'<li>'+wrEsc(c.title)+'</li>').join('')}</ol></details>
      <h2>电子书 EPUB</h2><p>保留封面与目录，可在阅读器中打开。</p>
      ${wrAction('保存 EPUB','wrWriteEpub()','file-output')}
      <h2>纯文本 TXT</h2><p>按章节顺序保存为 UTF-8 文本。</p>
      ${wrAction('保存 TXT','wrWriteTxt()','file-text','secondary')}
      <p role="status" class="wrHint">${wrEsc(wrExportNote)}</p></main>`;
}
function wrStartFile(kind, filename, mime, text) {
  if (wrFileRequest) return;
  wrFileRequest = { kind, filename, owner: wrOwnerKey };
  try {
    Android.createDocument(filename, mime, text, wrOwnerKey);
    if (kind === 'txt' || kind === 'epub') window.acUsage?.('export_start');
  } catch (e) {
    window.documentSaved(false, '系统文件选择器未能打开，请重试。');
  }
}

function wrWriteTxt() {
  const book = wrBook();
  if (book) wrStartFile('txt', wrFileName(book), 'text/plain', wrExportText(book));
}

function wrWriteEpub() {
  const book=wrBook();
  if(book)wrStartFile('epub',wrFileName(book,'epub'),'application/epub+zip',JSON.stringify(book));
}

window.documentSaved = function (ok, message) {
  const req = wrFileRequest;
  if (!req || req.kind === 'restore') return;
  wrFileRequest = null;
  if (req.owner !== acLocalKey(wrStorageKey)) return;
  if (req.kind === 'characterImage') { window.wkArtExportDone?.(req,ok,message); return; }
  if ((req.kind === 'txt' || req.kind === 'epub') && (ok || message)) acMetric('export', ok ? 'ok' : 'io');
  if (req.kind === 'backup') {
    if (ok) window.acUsage?.('backup_save');
    wrBackupNote = ok ? '作品备份已保存。' : message || '已取消保存备份。';
    go('wrBackup');
  } else if (ok) {
    wrExportComplete = message || req.filename;
    go('exportDone');
  } else {
    wrExportNote = message || '已取消导出，作品仍在创作台。';
    go('exportBook');
  }
};

function wrExportDone() {
  if (!wrExportComplete) return wrExportPage();
  return (
    topbar('导出结果', 'studio') +
    `<div class="wrBody wrDone"><div class="wrDoneMark">${ic('check', 30)}</div><h1>作品已导出</h1>
    <p>${wrEsc(wrExportComplete)}</p><p class="wrHint">文件已保存到所选位置。</p>
    ${wrAction('回到创作台', "go('studio')")}</div>`
  );
}

function wrBackupPage() {
  return (
    topbar('作品备份', 'studio') +
    `<div class="wrBody wrExport"><h1>作品备份</h1><p>备份当前账号创作台内的书名、作者、封面、人物图、章节顺序和正文。</p>
    <div class="wrFileCard"><div class="wrTintIcon">${ic('archive', 25)}</div><div><b>我的作品集</b><small>${wrState.books.length} 本作品 · JSON 备份</small></div></div>
    <button type="button" class="primary wrAction" onclick="wrBackupWrite()" ${wrState.books.length ? '' : 'disabled'}>${ic('download', 17)} 保存备份</button>
    <div class="wrSection"><h2>从备份恢复</h2></div><p>选择以前保存的作品备份。每本书会恢复为新副本，现有作品会保留。</p>
    <div class="wrBackupAction">${wrAction('选择备份文件', 'wrPickBackup()', 'folder-open', 'secondary')}</div><p class="wrHint" role="status">${wrEsc(wrBackupNote)}</p></div>`
  );
}

function wrBackupWrite() {
  if (wrState.books.length === 0) return;
  const stamp = new Date().toISOString().slice(0, 10);
  const backup = { format: 'weekend-reader/works', version: 1, books: wrState.books };
  const text = JSON.stringify(backup);
  if (new Blob([text]).size > 32 * 1024 * 1024) {
    wrBackupNote = '作品集超过单次备份的 32 MB 上限。可从作品目录分别导出 TXT。';
    go('wrBackup');
    return;
  }
  wrStartFile('backup', '周末读书-作品备份-' + stamp + '.json', 'application/json', text);
}

function wrPickBackup() {
  if (wrFileRequest) return;
  wrFileRequest = { kind: 'restore', owner: wrOwnerKey };
  try {
    Android.pickBackup();
  } catch (e) {
    window.backupPickFailed('系统文件选择器未能打开，请重试。');
  }
}

function wrCloneBackupBook(b) {
  if (
    !b ||
    typeof b.title !== 'string' ||
    !b.title.trim() ||
    typeof b.author !== 'string' ||
    (b.coverImage !== undefined && !wrValidPhoto(b.coverImage)) ||
    !wrValidCharacters(b.characters) ||
    !Array.isArray(b.chapters)
  )
    throw Error();
  let lastChapterId = '';
  const chapters = b.chapters.map((c) => {
    if (!c || typeof c.title !== 'string' || typeof c.body !== 'string') throw Error();
    const id = wrId();
    if (c.id && c.id === b.lastChapterId) lastChapterId = id;
    return { id, title: c.title || '无题', body: c.body };
  });
  return {
    id: wrId(),
    title: b.title + '（恢复）',
    author: b.author || '佚名',
    color: wrColors.includes(b.color) ? b.color : 'teal',
    coverImage: b.coverImage,
    characters: b.characters?.map(item=>({id:wrId(),prompt:item.prompt,image:item.image})),
    edited: Date.now(),
    chapters,
    lastChapterId,
  };
}

function wrTakeRestoreRequest() {
  const request = wrFileRequest;
  if (!request || request.kind !== 'restore') return false;
  wrFileRequest = null;
  return request.owner === acLocalKey(wrStorageKey);
}

window.backupPicked = function (text) {
  if (!wrTakeRestoreRequest()) return;
  try {
    const backup = JSON.parse(String(text).replace(/^\uFEFF/, ''));
    if (
      backup?.format !== 'weekend-reader/works' ||
      backup.version !== 1 ||
      !Array.isArray(backup.books) ||
      !backup.books.length
    )
      throw Error();
    const books = backup.books.map(wrCloneBackupBook);
    wrState.books = books.concat(wrState.books);
    const saved = wrPersist(false);
    if (saved) window.acUsage?.('backup_restore');
    wrBackupNote = saved
      ? '已恢复 ' + books.length + ' 本作品，可在创作台查看。'
      : '恢复未完成，请检查设备的可用空间后重试。';
  } catch (e) {
    wrBackupNote = '文件内容无法识别。请选择周末读书生成的 JSON 作品备份。';
  }
  go('wrBackup');
};

window.backupPickFailed = function (message) {
  if (!wrTakeRestoreRequest()) return;
  wrBackupNote = message || '已取消选择文件。';
  go('wrBackup');
};

function wrTopBack(title, page, tools, backLabel = '') {
  return `<header class="topbar"><button class="back" aria-label="返回" onclick="wrBack('${page}')">${ic('chevron-left', 23)}${backLabel}</button><strong>${title}</strong><span>${tools}</span></header>`;
}

function wrBack(page) {
  if (page==='editor' && window.wkTextBack?.()) return true;
  if (page==='editor' || page==='chapters' || page==='studio' || page==='me') {
    const panel = document.querySelector('.wrPanel[open]');
    if (panel) { panel.close(); return true; }
  }
  if (window.wkArtHandleBack?.()) return true;
  if (page==='wrHistory') {
    if (wrHistoryView?.version) wrOpenHistory();
    else { wrHistoryView=null;go('editor'); }
    return true;
  }
  if (page === 'editor' && document.querySelector('#wr-layout[open]')) {
    document.getElementById('wr-layout').close();
    return true;
  }
  if (page === 'editor' && wrUnsaved && !wrTyping()) {
    if (!confirm('正文未能保存。要离开并放弃未保存的修改吗？')) return true;
    wrUnsaved = false;
  }
  if (page === 'preview' && wrPreviewToc) {
    wrTogglePreviewToc();
    return true;
  }
  if (page === 'preview' && wrPreviewBack === 'editor') wrChapterId = wrEditingId;
  const back = {
    editCover: 'chapters',
    newBook: 'studio',
    chapters: 'studio',
    editor: 'chapters',
    preview: wrPreviewBack === 'home' ? wrShelfBack : wrPreviewBack,
    exportBook: wrExportBack,
    exportDone: 'studio',
    trash: wrTrashBack,
    wrBackup: 'studio',
  };
  if (!back[page]) return false;
  go(back[page]);
  return true;
}

function wrLoadFailure() {
  return (
    topbar('作品存储', 'me') +
    `<div class="wrBody wrEmpty"><h2>作品数据读取失败</h2><p>请重新读取本机作品。</p>
    ${wrAction('重新读取', "wrSwitchUser();go('studio')", 'refresh-cw')}</div>`
  );
}

const wrPages = {
  studio: wrStudio,
  newBook: wrNewBook,
  editCover: wrNewBook,
  chapters: wrChapters,
  editor: wrEditor,
  wrHistory: wrHistoryPage,
  preview: wrPreviewPage,
  exportBook: wrExportPage,
  exportDone: wrExportDone,
  trash: wrTrash,
  wrBackup: wrBackupPage,
};
Object.entries(wrPages).forEach(([id, render]) => {
  pages[id] = () => (wrEnsureAccount() ? render() : wrLoadFailure());
});
