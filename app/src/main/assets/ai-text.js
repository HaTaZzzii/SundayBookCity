'use strict';

let wkText = null;
const wkTextTabs = {polish:'选段润色', proofread:'章节纠错', selfcheck:'章节自检', generate:'按描述生成'};
const wkTextKinds = ['场景描写','人物小传','人物对话','章节大纲','其他内容'];

function wkAiTextButton() {
  if (!window.wkAiAvailable?.()) return '';
  return '<button type="button" id="wk-ai-text-open" class="wrDeskLayoutOpen wkTextOpen" aria-haspopup="dialog" onpointerdown="wrRememberEditorSelection(this)" onclick="wkTextOpen(this)">AI 助手</button>';
}

// The chapter serializer counts paragraph boundaries and ignores the placeholder
// <br> in an empty paragraph. DOM Range.toString() does neither reliably.
function wkTextOffset(field, node, offset) {
  const range = document.createRange();
  range.selectNodeContents(field);
  range.setEnd(node, offset);
  return wrSurfaceText(range.cloneContents()).length;
}

function wkTextPoint(field, offset) {
  const walker = document.createTreeWalker(field, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode:node => node.nodeType === 3 || node.nodeName === 'BR' ?
      NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP
  });
  const nodes = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node);
  let lo = 0, hi = nodes.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1, node = nodes[mid];
    if (wkTextOffset(field, node, node.length || 0) < offset) lo = mid + 1;
    else hi = mid;
  }
  const node = nodes[lo];
  if (!node) return [field, field.childNodes.length];
  if (node.nodeType === 3) return [node, Math.max(0, offset - wkTextOffset(field, node, 0))];
  return [node.parentNode, Array.prototype.indexOf.call(node.parentNode.childNodes, node)];
}

function wkTextSelect(field, from, to) {
  const range = document.createRange();
  range.setStart(...wkTextPoint(field, from));
  range.setEnd(...wkTextPoint(field, to));
  if (wkTextOffset(field, range.startContainer, range.startOffset) !== from ||
      wkTextOffset(field, range.endContainer, range.endOffset) !== to) return false;
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  return true;
}

function wkTextParts(text) {
  const parts = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(text.length, start + 32000);
    if (end < text.length) {
      const tail = text.slice(start + 24000, end);
      const stop = Math.max(...['\n','。','！','？'].map(ch => tail.lastIndexOf(ch)));
      if (stop >= 0) end = start + 24000 + stop + 1;
      else if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--;
    }
    parts.push({start, end}); start = end;
  }
  return parts.length ? parts : [{start:0,end:0}];
}

function wkTextIssues(text, issues, base) {
  return issues.map(({original,replacement,reason}) => {
    const index = text.indexOf(original);
    const located = !!original && index >= 0 && text.indexOf(original,index + 1) === -1;
    return {original,replacement,reason,start:base + index,located,applied:false};
  });
}

function wkTextCurrent(s) {
  return wkText === s && s.field.isConnected && current === 'editor' && acSessionActive() &&
    s.session === acSession && s.owner === acLocalKey(wrStorageKey) && s.book === wrBookId && s.chapter === wrChapterId;
}

function wkTextOpen(button) {
  const field = document.getElementById('wr-text');
  if (!field || !wkAiAvailable() || wkText) return;
  const selection = window.getSelection();
  const previous = button.editPosition;
  const range = previous?.range || (selection?.rangeCount && selection.getRangeAt(0));
  button.editPosition = null;
  const body = wrSurfaceText(field);
  let start = body.length, end = start;
  if (range && field.contains(range.commonAncestorContainer)) {
    start = wkTextOffset(field,range.startContainer,range.startOffset);
    end = wkTextOffset(field,range.endContainer,range.endOffset);
  }
  const dialog = document.createElement('dialog');
  dialog.className = 'wkAiSheet wkTextSheet';
  dialog.setAttribute('aria-labelledby','wk-text-title');
  dialog.addEventListener('cancel', event => {event.preventDefault();wkTextBack();});
  dialog.addEventListener('click', event => {if (event.target === dialog) wkTextBack();});
  const s = wkText = {field,dialog,button,previous,session:acSession,owner:wrOwnerKey,book:wrBookId,chapter:wrChapterId,body,
    start,end,tab:start===end?'proofread':'polish',description:'',kind:'场景描写',parts:wkTextParts(body),
    part:0,result:null,issues:null,request:null,notice:'',
    previousText:wkCheckPrevious(),includePrevious:false,notes:'',report:null};
  // Keep a report only on this live editor, so locating a passage does not cost a second request.
  const saved=field.wkCheck;
  if (saved && saved.owner===s.owner && saved.session===s.session && saved.book===s.book &&
      saved.chapter===s.chapter && saved.body===body && (!saved.includePrevious || saved.previousText===s.previousText)) {
    s.report=saved.report;s.includePrevious=saved.includePrevious;s.notes=saved.notes;
  } else delete field.wkCheck;
  field.closest('.wrDesk').appendChild(dialog);
  wkTextRender(s);
  dialog.showModal();
}

function wkAiTextLeave() {
  const s = wkText;
  wkText = null;
  if (!s) return;
  s.request?.abort();
  s.dialog.remove();
}

function wkTextClose() {
  const s = wkText;
  if (!s) return;
  const restore = wkTextCurrent(s) && wrSurfaceText(s.field) === s.body;
  wkAiTextLeave();
  if (!restore) return;
  if (s.changed || s.previous?.field===s.field || s.start!==s.end) {
    s.field.focus({preventScroll:true});
    wkTextSelect(s.field,s.start,s.end);
  } else if (s.previous?.field?.id==='wr-title' && s.previous.field.isConnected) {
    const {field,start,end,direction}=s.previous;
    field.focus({preventScroll:true});field.setSelectionRange(start,end,direction);
  } else s.button.focus({preventScroll:true});
}
function wkTextBack() {
  if (!wkText) return false;
  if (wkText.picking) wkTextReturnToForm();
  else wkTextClose();
  return true;
}

function wkTextReturnToForm() {
  const s = wkText;
  s.picking = false;
  wkTextRender(s);
  s.dialog.querySelector('#wk-kind').focus({preventScroll:true});
}

function wkTextChooseKind() {
  const s = wkText;
  if (!s || s.picking || !wkTextCurrent(s) || s.tab !== 'generate' || s.request) return;
  s.picking = true;
  s.dialog.innerHTML = `<section class="wkKindSheet"><header>
    <button type="button" onclick="wkTextBack()">取消</button>
    <h2 id="wk-text-title">内容类型</h2>
    <button type="button" class="wkKindConfirm">确定</button></header>
    <div class="wkWheelFrame"><div class="wkKindWheel" role="listbox" aria-labelledby="wk-text-title" tabindex="0">
      ${wkTextKinds.map((kind,index)=>`<div role="option" id="wk-kind-${index}">${kind}</div>`).join('')}
    </div></div></section>`;
  const wheel = s.dialog.querySelector('[role="listbox"]');
  const options = Array.from(wheel.children);
  const rowHeight = () => options[0].getBoundingClientRect().height;
  const centered = () => Math.max(0,Math.min(options.length-1,Math.round(wheel.scrollTop / rowHeight())));
  function highlight(index) {
    wheel.setAttribute('aria-activedescendant',options[index].id);
    options.forEach((item,i)=>item.setAttribute('aria-selected',String(i === index)));
  }
  function move(index) {
    wheel.scrollTop = index * rowHeight();
    highlight(centered());
  }
  function confirmKind() {
    s.kind = wkTextKinds[centered()];
    wkTextReturnToForm();
  }
  wheel.onscroll = () => { if (wheel.isConnected) highlight(centered()); };
  wheel.onclick = event => {
    const index = options.indexOf(event.target);
    if (index >= 0) move(index);
  };
  wheel.onkeydown = event => {
    const index = centered();
    switch (event.key) {
      case 'ArrowDown': move(Math.min(index+1, options.length-1)); break;
      case 'ArrowUp': move(Math.max(index-1,0)); break;
      case 'Home': move(0); break;
      case 'End': move(options.length-1); break;
      case 'Enter': case ' ': confirmKind(); break;
      default: return;
    }
    event.preventDefault();
  };
  s.dialog.querySelector('.wkKindConfirm').onclick = confirmKind;
  move(wkTextKinds.indexOf(s.kind));
  wheel.focus({preventScroll:true});
}

function wkTextChange(tab, part = wkText.part) {
  const s = wkText;
  if (tab === s.tab && part === s.part) return;
  s.request?.abort(); s.request = null;
  if (tab === 'proofread') {
    // Accepted corrections may have expanded a full chunk. Review the
    // corrected text in bounded requests when the author revisits it.
    const bounds = s.parts[part];
    if (bounds.end-bounds.start > 32000) {
      const pieces = wkTextParts(s.body.slice(bounds.start,bounds.end));
      s.parts.splice(part,1,...pieces.map(p=>({start:bounds.start+p.start,end:bounds.start+p.end})));
    }
  }
  Object.assign(s,{tab,part,result:null,issues:null,notice:''});
  wkTextRender(s);
}

function wkTextSource(s) {
  if (s.tab === 'selfcheck') return s.body;
  if (s.tab === 'polish') return s.body.slice(s.start,s.end);
  if (s.tab === 'generate') return s.description;
  const part = s.parts[s.part];
  return s.body.slice(part.start,part.end);
}

function wkCheckPrevious() {
  const chapters=wrBook()?.chapters;
  const index=chapters?.findIndex(c=>c.id===wrChapterId);
  if (!(index>0)) return '';
  // Keep the excerpt within the API limit without splitting a surrogate pair.
  return chapters[index-1].body.trimEnd().slice(-1500).replace(/^[\uDC00-\uDFFF]/,'');
}

function wkTextUnchanged(s) {
  return wrSurfaceText(s.field)===s.body &&
    (s.tab!=='selfcheck' || !s.includePrevious || wkCheckPrevious()===s.previousText);
}

function wkCheckPrompt(s) {
  const title='<p>'+wrEsc(wrChapter()?.title)+' · '+wrCount(s.body)+' 字</p>';
  if (!s.body.trim()) return title+'<p class="wkSub">写好正文后就可以自检。</p>';
  if (s.body.length>32000) return title+'<p class="wkTextNotice">整章自检最多支持 32,000 个字符（含标点和换行）。请先拆分章节。</p>';
  if (s.report) {
    const scope=['本章正文',s.includePrevious && '上章末尾',s.notes.trim() && '设定或大纲'].filter(Boolean);
    return title+'<p class="wkSub">本次范围包括'+scope.join('、')+'。建议供你判断，不会修改正文。</p>';
  }
  return title+`<p>检查人物与视角、情节逻辑与时间线，以及重复描写和叙事节奏。</p>
    ${s.previousText?`<label class="wkCheckPrevious"><input type="checkbox" id="wk-check-previous" ${s.includePrevious?'checked':''} onchange="wkText.includePrevious=this.checked">
      对照上章末尾（最多 1,500 个字符）</label>`:''}
    <div class="wkPromptBox"><label for="wk-check-notes">人物设定或故事大纲（选填）</label>
    <textarea id="wk-check-notes" maxlength="2000" rows="3" placeholder="例如，林川还不知道信是谁写的。" oninput="wkText.notes=this.value">${wrEsc(s.notes)}</textarea></div>
    <p class="wkSub wkPromptPrivacy">自检时会将本章全文、${s.previousText?'勾选的上章片段和':''}填写的内容发给豆包。建议供你判断，不会修改正文。</p>`;
}

function wkCheckReview(s) {
  const list=s.report.map((item,index)=>{
    const {original,category,reason,suggestion,reference,source}=item;
    const start=s.body.indexOf(original);
    const unique=start>=0 && s.body.indexOf(original,start+1)<0;
    const paragraph=unique?' · 第 '+s.body.slice(0,start).split('\n').length+' 段':'';
    return `<li><strong>${wrEsc(category)}${paragraph}</strong>
      <blockquote>${wrEsc(original)}</blockquote>
      ${reference?`<p>${wrEsc(source)}原文「${wrEsc(reference)}」</p>`:''}
      <p class="wkCheckReason">${wrEsc(reason)}</p><p>建议　${wrEsc(suggestion)}</p>
      <button type="button" ${unique?'':'disabled'} onclick="wkCheckLocate(${index})">${unique?'定位原文':'原文重复，请手动查找'}</button></li>`;
  }).join('');
  return (list?'<h3 role="status">建议复核 · '+s.report.length+' 处</h3><ol class="wkIssues wkCheckList">'+list+'</ol>':
    '<p role="status">在本次检查范围内，未发现明显问题。</p>')+
    '<button type="button" class="wkCheckReset" onclick="wkCheckReset()">调整检查范围</button>';
}

function wkCheckInvalidate() { delete this.wkCheck; }

function wkCheckReset() {
  const s=wkText;
  if (!s || !wkTextCurrent(s) || s.tab!=='selfcheck' || s.request) return;
  s.report=null;s.notice='';delete s.field.wkCheck;
  wkTextRender(s);
}

function wkCheckLocate(index) {
  const s=wkText;
  if (!s || !wkTextCurrent(s) || s.tab!=='selfcheck' || s.request) return;
  const original=s.report?.[index]?.original;
  if (!original) return;
  const start=s.body.indexOf(original);
  if (start<0 || s.body.indexOf(original,start+1)>=0) return;
  if (!wkTextUnchanged(s)) {
    s.notice='原文已变动，请关闭并重新检查。';wkTextRender(s);return;
  }
  s.dialog.close();
  s.field.focus({preventScroll:true});
  if (!wkTextSelect(s.field,start,start+original.length)) {
    s.notice='未能准确定位，请按引文手动查找。';wkTextRender(s);s.dialog.showModal();return;
  }
  const scroller=s.field.closest('.wrDeskScroll');
  const rect=window.getSelection().getRangeAt(0).getBoundingClientRect();
  if (scroller) scroller.scrollTop+=rect.top-scroller.getBoundingClientRect().top-scroller.clientHeight/3;
  wkAiTextLeave();
}

function wkTextPrompt(s) {
  if (s.tab === 'selfcheck') return wkCheckPrompt(s);
  if (s.tab === 'generate') return `<button type="button" id="wk-kind" class="wkKindTrigger" aria-haspopup="listbox" onclick="wkTextChooseKind()">
    <span>内容类型</span><strong>${wrEsc(s.kind)}</strong>${ic('chevron-down',16)}</button>
    <div class="wkPromptBox"><label for="wk-description">创作描述</label>
    <textarea id="wk-description" maxlength="2000" rows="3" placeholder="写下人物、情境或希望的篇幅…" oninput="wkText.description=this.value">${wrEsc(s.description)}</textarea></div>
    <p class="wkSub wkPromptPrivacy">生成时会将这段描述发送给豆包。</p>`;
  if (s.tab === 'polish') {
    const quote = wkTextSource(s);
    return quote ? '<h3>原文选段</h3><blockquote>'+wrEsc(quote)+'</blockquote><p class="wkSub">获取建议时会将选段发送给豆包。</p>' :
      '<p>回到正文，长按并选中想润色的文字，再打开 AI 助手。</p>';
  }
  const part = s.parts[s.part], split = s.parts.length > 1;
  const nav = split ? '<div class="wkPart"><button type="button" '+(s.part?'':'disabled')+' onclick="wkTextChange(\'proofread\',wkText.part-1)">上一段</button><span>第 '+(s.part+1)+' / '+s.parts.length+' 段</span><button type="button" '+(s.part+1<s.parts.length?'':'disabled')+' onclick="wkTextChange(\'proofread\',wkText.part+1)">下一段</button></div>' : '';
  return '<p>'+wrEsc(wrChapter()?.title)+' · '+wrCount(s.body)+' 字</p>'+nav+
    (split?'<blockquote>'+wrEsc(s.body.slice(part.start,Math.min(part.end,part.start+90)))+'…</blockquote>':'')+
    '<p class="wkSub">校对时会将'+(split?'当前段落':'本章正文')+'发送给豆包，疑似问题可逐条确认。</p>';
}

function wkTextReview(s) {
  if (s.tab === 'selfcheck' && s.report) return wkCheckReview(s);
  if (s.result !== null) {
    const button = s.tab === 'polish' ? '替换选段' : '插入正文';
    return '<h3>'+(s.tab==='polish'?'润色建议':'生成内容')+'</h3><div class="wkTextResult">'+wrEsc(s.result)+'</div>'+
      '<button type="button" class="wkTextPrimary" onclick="wkTextApply()">'+button+'</button>';
  }
  if (s.issues !== null) return s.issues.length ? '<h3>校对建议 · '+s.issues.length+' 处</h3>'+
    '<ol class="wkIssues">'+s.issues.map((issue,index)=>'<li><del>'+wrEsc(issue.original)+'</del><ins>'+wrEsc(issue.replacement || '（删除）')+'</ins><p>'+wrEsc(issue.reason)+'</p>'+
      '<button type="button" '+(issue.applied || !issue.located?'disabled':'')+' onclick="wkTextApply('+index+')">'+
      (issue.applied?'已采纳':issue.located?'采纳此处':'请人工定位')+'</button></li>').join('')+'</ol>' :
    '<p role="status">本次校对未发现明显问题。</p>';
  return '<button type="button" class="wkTextPrimary" onclick="wkTextRun()" '+
    ((s.tab==='selfcheck' && s.body.length>32000) || (s.tab!=='generate' && !wkTextSource(s).trim())?'disabled':'')+'>'+
    ({polish:'获取润色建议',proofread:'开始校对',selfcheck:'开始整章自检',generate:'生成内容'})[s.tab]+'</button>';
}

function wkTextCancel() {
  const s = wkText;
  if (!s?.request) return;
  s.request.abort();
  s.request = null;
  wkTextRender(s);
}

function wkTextRender(s) {
  const content = s.request ? wkAiLoading(s.tab) +
    '<button class="wkAiCancel" type="button" onclick="wkTextCancel()">取消本次操作</button>' :
    (s.tab==='generate' && s.result!==null ? '<p>'+wrEsc(s.kind)+' · '+wrEsc(s.description)+'</p>' : wkTextPrompt(s))+
    (s.notice?'<p role="status" class="wkTextNotice">'+wrEsc(s.notice)+'</p>':'')+wkTextReview(s);
  s.dialog.innerHTML = '<section><header><h2 id="wk-text-title">AI 助手</h2><button type="button" class="wkTextClose" onclick="wkTextClose()" autofocus>关闭</button></header>'+
    '<div class="wkTextTabs" role="group" aria-label="写作工具">'+Object.entries(wkTextTabs).map(([key,name])=>
      '<button type="button" aria-pressed="'+(s.tab===key)+'" onclick="wkTextChange(\''+key+'\')">'+name+'</button>').join('')+'</div>'+
    '<div class="wkTextContent">'+content+'</div></section>';
  if (s.request) s.dialog.scrollTop = 0;
}

async function wkTextRun() {
  const s = wkText;
  if (!s || !wkTextCurrent(s) || s.request) return;
  if (s.tab==='selfcheck' && (s.report || !s.body.trim() || s.body.length>32000)) return;
  if (!wkTextUnchanged(s)) {
    s.notice='原文已变动，请关闭并重新检查。';wkTextRender(s);return;
  }
  const text = wkTextSource(s);
  if (!text.trim()) {s.notice='请先填写创作描述。';wkTextRender(s);return;}
  if (s.tab==='polish' && text.length>6000) {s.notice='选段较长，请缩小选区至 6000 个字符以内。';wkTextRender(s);return;}
  const request = new AbortController();
  s.notice='';s.request=request;wkTextRender(s);
  try {
    const payload={task:s.tab,text};
    if (s.tab==='generate') payload.kind=s.kind;
    if (s.tab==='selfcheck') {
      if (s.includePrevious && s.previousText) payload.previous=s.previousText;
      if (s.notes.trim()) payload.notes=s.notes.trim();
    }
    const data = await wkAiRequest('text',payload,request.signal);
    if (!wkTextCurrent(s) || s.request!==request) return;
    if (!wkTextUnchanged(s)) {s.notice='原文已变动，请关闭并重新检查。';return;}
    if (s.tab==='selfcheck') {
      if (!Array.isArray(data?.findings) || data.findings.some(item=>!item?.original ||
          !text.includes(item.original) || !item.category || !item.reason || !item.suggestion)) {
        throw Error('自检结果不完整，请重试。');
      }
      s.report=data.findings;
      const {owner,session,book,chapter,body,report,includePrevious,previousText,notes}=s;
      s.field.wkCheck={owner,session,book,chapter,body,report,includePrevious,previousText:includePrevious?previousText:'',notes};
      s.field.addEventListener('input',wkCheckInvalidate,{once:true});
    } else if (s.tab==='proofread') s.issues = wkTextIssues(text,data.issues,s.parts[s.part].start);
    else s.result=data.text;
  } catch (error) {
    if (wkTextCurrent(s) && s.request===request) s.notice=error.message || '暂时无法取得建议，请重试。';
  } finally {
    if (wkTextCurrent(s) && s.request===request) {s.request=null;wkTextRender(s);}
  }
}

// Use the editor's native plain-text insertion path. This preserves IME undo,
// existing markup around the change, and the normal oninput save journal.
function wkTextReplace(field, start, end, replacement) {
  field.focus({preventScroll:true});
  if (!wkTextSelect(field,start,end)) return false;
  return replacement ? document.execCommand('insertText',false,replacement) : document.execCommand('delete');
}

function wkTextApply(index) {
  const s=wkText;
  if (!s || !wkTextCurrent(s) || s.request || s.tab==='selfcheck') return;
  const issue = s.tab==='proofread' ? s.issues?.[index] : null;
  if (s.tab==='proofread' ? !issue || issue.applied || !issue.located : !s.result) return;
  const before=wrSurfaceText(s.field), start=issue?issue.start:s.tab==='generate'?s.end:s.start;
  const end=issue?start+issue.original.length:s.end, replacement=issue?issue.replacement:s.result;
  if (before!==s.body || (issue && before.slice(start,end)!==issue.original)) {
    s.notice='原文已变动，请关闭并重新检查。';wkTextRender(s);return;
  }
  // A modal dialog makes the editing surface inert. Close it before focusing
  // the exact target range, then reopen it for any remaining proofread issues.
  s.dialog.close();
  const expected=before.slice(0,start)+replacement+before.slice(end);
  const ok=wkTextReplace(s.field,start,end,replacement);
  const after=wrSurfaceText(s.field);
  if (!ok || after!==expected) {
    if (ok && after!==before) document.execCommand('undo');
    s.notice='未能准确定位这段正文，请关闭并重新选段。';wkTextRender(s);s.dialog.showModal();return;
  }
  const old=before.slice(start,end);
  s.field.wkUndo={start,end:start+replacement.length,original:old,after};
  wkTextBanner(s.field,wrUnsaved?'本机保存失败，请重试':'已应用到正文');
  s.report=null;s.changed=true;s.body=after; s.start=s.end=start+replacement.length;
  if (!issue) {wkTextClose();return;}
  issue.applied=true;
  const delta=replacement.length-old.length;
  for (const next of s.issues) {
    if (next===issue || next.applied || !next.located) continue;
    if (next.start>=end) next.start+=delta;
    else if (next.start+next.original.length>start) next.located=false;
  }
  s.parts.forEach((part,i)=>{
    if (i>s.part) part.start+=delta;
    if (i>=s.part) part.end+=delta;
  });
  s.notice=wrUnsaved?'本机保存失败，请回到编辑器重试。':'';
  wkTextRender(s);s.dialog.showModal();
}

function wkTextBanner(field, message) {
  let bar=document.getElementById('wk-text-saved');
  if (!bar) {
    bar=document.createElement('div');bar.id='wk-text-saved';
    field.closest('.wrDesk').querySelector('.wrDeskFoot').before(bar);
  }
  bar.innerHTML='<span role="status">'+wrEsc(message)+'</span><button type="button" onclick="wkTextUndo()">撤销</button>';
  // Later ordinary typing invalidates this restore operation. Native undo is
  // still available even after the scoped banner is dismissed.
  field.addEventListener('input',()=>{field.wkUndo=null;bar.remove();},{once:true});
}

function wkTextUndo() {
  const field=document.getElementById('wr-text'), undo=field?.wkUndo;
  if (!undo || wrSurfaceText(field)!==undo.after || !acSessionActive() || wrOwnerKey!==acLocalKey(wrStorageKey)) return;
  wkTextReplace(field,undo.start,undo.end,undo.original);
}
