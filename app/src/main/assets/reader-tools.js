'use strict';

// Private, local annotations live outside reading-state (and its synchronization outbox).
// All addresses use the reader's UTF-16 text index, independent of the current pagination.
const rdNoteTones=['蓝莓','薄荷','麦芽','樱桃'];
let rdNotesCache=null,rdNoteView=null,rdEditingNote=null,rdPreviousNotes=null;
function rdResetNotebook(){
  rdNoteView=rdEditingNote=rdNotesCache=rdPreviousNotes=null;
  rdClearInk();
}
function rdNoteStore(){
  const key=acLocalKey('reader-notes-v1');
  if(rdNotesCache?.key===key)return rdNotesCache;
  try{
    const notes=acRead(key,[]);
    if(!Array.isArray(notes) || notes.some(n=>!n ||
      ![n.book,n.title,n.section,n.excerpt,n.body,n.location?.edition].every(t=>typeof t==='string') ||
      !Number.isInteger(n.tone) || !rdNoteTones[n.tone] || !Number.isFinite(n.date) ||
      !Number.isInteger(n.location.page) || !Number.isInteger(n.location.anchor)))throw Error();
    return rdNotesCache={key,notes,locations:new WeakMap()};
  }catch{
    // Never replace an unreadable record with an empty notebook.
    return {key,notes:[],error:'无法读取本机笔记，请重新打开应用。'};
  }
}
function rdNoteCount(){
  return rdNoteStore().notes.length;
}
function rdClearInk(){
  rdNoteTones.forEach((_,i)=>CSS.highlights?.delete('rd-ink-'+i));
}
function rdPaintNotes(l){
  if(!window.Highlight || !CSS.highlights || !l.index.total || rdActiveHit)return;
  const book=rdCurrentBook(),groups=rdNoteTones.map(()=>new Highlight());
  const store=rdNoteStore();
  for(const note of store.notes){
    if(note.book!==(book.cloudKey||book.id))continue;
    // A restored text-only archive may use different pagination from the original.
    const alias=store.locations.get(note);
    const loc=alias?.edition===book.id?alias:note.location,part=l.index.parts.get(loc.page);
    if(loc.edition!==book.id || part===undefined)continue;
    const start=part+loc.anchor,end=start+note.excerpt.length;
    if(start<0 || end>l.index.total || start>=end)continue;
    const text=l.text ||= l.flow.textContent;
    if(text.slice(start,end)===note.excerpt)groups[note.tone]?.add(l.index.span(start,end));
  }
  groups.forEach((group,i)=>{if(group.size)CSS.highlights.set('rd-ink-'+i,group);});
}
function rdNotePageChanged(id){
  rdClearInk();
  if(id!=='noteEdit')rdEditingNote=null;
  if(!['notebook','noteEdit'].includes(id))rdNoteView=null;
}
function rdCaptureLocation(l,start,end){
  const book=rdCurrentBook(),location=rdStamp(l,l.index.address(start),start);
  return {book:book.cloudKey||book.id,title:String(book.title||'未命名图书'),section:String(rdSection(book,location.page).title||'全文'),
    location,excerpt:l.text.slice(start,end)};
}
function rdCapturePage(){
  const l=rdLayout;
  if(!l?.width || l.preview || !l.index.total)return [];
  const start=rdFirstCharacter(l),end=rdLowerBound(l.index.total,i=>rdColumnAt(l,i)>l.column);
  // Offer whole sentences, even when one straddles two rendered screens.
  return wkSentences(l.flow).filter(item=>item.start<end && item.end>start)
    .map(item=>rdCaptureLocation(l,item.start,item.end));
}
function rdSelectionRange(){
  const l=rdLayout,selection=getSelection();
  if(!l || l.preview || !selection?.rangeCount || selection.isCollapsed || wkListen)return null;
  const range=selection.getRangeAt(0);
  if(!l.flow.contains(range.commonAncestorContainer))return null;
  const prefix=document.createRange();
  prefix.selectNodeContents(l.flow);prefix.setEnd(range.startContainer,range.startOffset);
  const start=prefix.toString().length,end=start+range.toString().length;
  if(start<0 || end>l.index.total || start>=end)return null;
  return {start,end};
}
document.addEventListener('selectionchange',()=>{
  const button=document.querySelector('.rdQuoteButton');
  if(!button)return;
  const range=rdSelectionRange();
  button.hidden=!range;
  if(range){
    button.disabled=range.end-range.start>1200;
    button.innerHTML=button.disabled?'请将选段缩短到 1200 字内':ic('notebook-pen',18)+'摘录选段';
    // Place the action away from the selection handles.
    button.classList.toggle('rdQuoteTop',getSelection().getRangeAt(0).getBoundingClientRect().bottom>innerHeight*.7);
  }
});
function rdQuoteSelection(){
  const range=rdSelectionRange();
  if(!range || range.end-range.start>1200)return;
  const selected=rdCaptureLocation(rdLayout,range.start,range.end);
  getSelection().removeAllRanges();
  rdNoteView=rdCreateNoteView(rdReaderId());
  if(rdNoteStore().error)return go('notebook');
  rdEditNote(-1,[selected],rdReaderId());
}
function rdCreateNoteView(back){
  const book=rdCurrentBook(),reader=back===rdReaderId();
  return {key:acLocalKey('reader-notes-v1'),back,scope:reader?book.cloudKey||book.id:null,title:book.title,
    page:reader?rdCapturePage():[],query:'',limit:24,message:''};
}
function rdNotebook(back=rdReaderId()){
  rdNoteView=rdCreateNoteView(back);
  go('notebook');
  window.wkMeasure?.('notebook_open');
}
function rdNotebookPage(){
  const view=rdNoteView ||= rdCreateNoteView('home');
  const {error}=rdNoteStore();
  return rdPanel(view.scope?'本书摘录':'我的摘录',view.back,`
    ${view.scope?`<div class="rdNoteBookIntro"><h2>${rdEsc(view.title)}</h2>
      <button class="primary" onclick="rdEditNote(-1)" ${!view.page.length||error?'disabled':''}>${ic('plus',18)}摘录本页</button>
    </div>`:''}
    <label class="rdPanelQuery">${ic('search',18)}
      <input type="search" aria-label="搜索摘录和批注" placeholder="搜索书名、摘录或批注" value="${rdEsc(view.query)}" oninput="rdFilterNotes(this.value)">
    </label>
    <p class="rdPanelHint" role="status">${rdEsc(error||view.message)}</p>
    <div id="rdNoteRows">${error?'':rdNoteRows()}</div>`);
}
function rdFilterNotes(value){
  if(rdNoteStore().error)return;
  if(value===undefined)rdNoteView.limit+=24;
  else{rdNoteView.query=value;rdNoteView.limit=24;}
  document.getElementById('rdNoteRows').innerHTML=rdNoteRows();
}
function rdNoteBook(note){
  return rdBook(note.book)||rdState().books.find(b=>b.cloudKey===note.book);
}
function rdNoteRows(){
  const {scope,query,limit}=rdNoteView,q=query.trim().toLocaleLowerCase();
  const rows=[];
  let count=0;
  rdNoteStore().notes.forEach((note,index)=>{
    if(scope && note.book!==scope)return;
    if(q && ![note.title,note.section,note.excerpt,note.body].some(t=>t.toLocaleLowerCase().includes(q)))return;
    if(++count>limit)return;
    const date=new Date(note.date),day=date.getFullYear()+' 年 '+(date.getMonth()+1)+' 月 '+date.getDate()+' 日';
    rows.push(`<article class="rdNoteRow">
      <header><span>${rdEsc((scope?'':'《'+note.title+'》 ')+note.section)}</span>
        <button onclick="rdEditNote(${index})" aria-label="编辑第 ${count} 条摘录">${ic('notebook-pen',16)}编辑</button></header>
      <blockquote data-tone="${note.tone}">${rdEsc(note.excerpt)}</blockquote>
      ${note.body?`<p>${rdEsc(note.body)}</p>`:''}
      <footer><time>${day}</time>
        ${rdNoteBook(note)?`<button onclick="rdOpenNote(${index})">查看原文 ${ic('chevron-right',15)}</button>`:'<span>取回原书后可定位</span>'}
      </footer>
    </article>`);
  });
  if(!count)return `<div class="rdBlank">${ic('notebook-pen',34)}
    <h2>${q?'没有匹配的摘录':'还没有摘录'}</h2>
    <p>${q?'试试其他书名或关键词。':'阅读时长按文字选择片段，或在「摘录」中挑选本页的句子。笔记仅保存在本机。'}</p></div>`;
  return `<div class="rdNoteCount" role="status"><strong>${count} 条摘录</strong>仅保存在本机</div>`+
    rows.join('')+(count>limit?'<button class="secondary rdWide" onclick="rdFilterNotes()">查看更多</button>':'');
}
function rdReturnNotebook(){
  if(rdPreviousNotes?.key!==acLocalKey('reader-notes-v1'))return go('home');
  rdNoteView=rdPreviousNotes;
  rdPreviousNotes=null;
  go('notebook');
}
function rdOpenNote(index){
  const note=rdNoteStore().notes[index],book=note&&rdNoteBook(note),view=rdNoteView;
  if(!book || rdNoteView?.key!==acLocalKey('reader-notes-v1'))return;
  rdWithLocation(book,note.location,pos=>{
    if(rdNoteView!==view || rdNoteStore().notes[index]!==note || !rdBook(book.id))return;
    if(!rdNoteView.scope){
      rdReaderBack='notebook';
      rdPreviousNotes={...rdNoteView,message:''};
    }
    if(note.location.edition!==book.id)rdNoteStore().locations.set(note,pos);
    rdState().selected=book.id;
    rdActiveHit=null;
    rdToolsShown=false;
    rdGoPage(pos.page,undefined,pos.anchor);
    const layout=rdLayout;
    if(layout){
      layout.interacted=true;
      const text=layout.text ||= layout.flow.textContent;
      if(text.slice(layout.focus,layout.focus+note.excerpt.length)!==note.excerpt){
        rdToggleTools();
        const hint=document.createElement('p');
        hint.className='rdMessage';
        hint.setAttribute('role','status');
        hint.textContent='原文已变化，已定位到相近位置。';
        document.querySelector('.rdReadFoot')?.prepend(hint);
        setTimeout(()=>hint.remove(),3200);
      }
    }
    acUsage('read_open');
  });
}
function rdEditNote(index,options=rdNoteView.page,back='notebook'){
  const store=rdNoteStore(),existing=store.notes[index];
  if(store.error || store.key!==rdNoteView?.key || (index>=0&&!existing) || (!existing&&!options.length))return;
  const choices=existing?[existing]:options;
  // Chapter titles are valid quotes, but prefer the first sentence initially.
  const first=choices.length>1 && choices[0].excerpt===choices[0].section?1:0;
  rdEditingNote={index,choices,first,selected:first,back,tone:existing?.tone??0,body:existing?.body||''};
  go('noteEdit');
}
function rdNoteEditPage(){
  const draft=rdEditingNote;
  if(!draft)return rdNotebookPage();
  const {index,choices,selected,tone,body}=draft,item=choices[selected];
  return `<section class="rdPanel ${rdSkin(rdState().theme)}">
    <header class="topbar">
      <button class="back" aria-label="返回" onclick="rdNoteBack()">${ic('chevron-left',22)}</button>
      <strong>${index<0?'添加摘录':'编辑摘录'}</strong>
      <span><button type="submit" form="rdNoteForm" class="rdSaveNote">保存</button></span>
    </header>
    <main class="rdPad">
      <form id="rdNoteForm" onsubmit="event.preventDefault();rdSaveNote()">
        <p class="rdPanelHint">《${rdEsc(item.title)}》 ${rdEsc(item.section)}</p>
        <blockquote data-tone="${tone}">${rdEsc(item.excerpt)}</blockquote>
        ${choices.length<2?'':`<details>
          <summary>从本页 ${choices.length} 句中选择</summary>
          ${choices.map((choice,i)=>`<button type="button" aria-pressed="${selected===i}" onclick="rdSelectSentence(${i})">${rdEsc(choice.excerpt)}</button>`).join('')}
        </details>`}
        <div role="group" aria-label="标记颜色" class="rdNotePalette">
          ${rdNoteTones.map((label,i)=>`<button type="button" data-tone="${i}" aria-pressed="${tone===i}" aria-label="${label}" onclick="rdChangeTone(${i})">
            <span>${ic('check',18)}</span>
          </button>`).join('')}
        </div>
        <label for="rdAnnotation">我的批注</label>
        <textarea id="rdAnnotation" maxlength="1000" rows="5" placeholder="写下读到这里的想法，也可以只保存原文。">${rdEsc(body)}</textarea>
        <p class="rdPanelHint">摘录和批注仅保存在本机，移出图书后仍可查看。</p>
        <p id="rdNoteError" role="alert"></p>
        <button type="submit" class="primary rdWide">保存摘录</button>
        ${index>=0?'<button type="button" class="rdRemoveNote" onclick="rdNoteConfirm(true)">删除摘录</button>':''}
        <div id="rdNoteConfirm" role="group" aria-label="确认操作" hidden></div>
      </form>
    </main>
  </section>`;
}
function rdSelectSentence(index){
  const draft=rdEditingNote,form=document.getElementById('rdNoteForm');
  draft.selected=index;
  form.querySelector('blockquote').textContent=draft.choices[index].excerpt;
  form.querySelectorAll('details button').forEach((b,i)=>b.setAttribute('aria-pressed',String(i===index)));
  form.querySelector('details').open=false;
  form.querySelector('summary').focus();
}
function rdChangeTone(tone){
  rdEditingNote.tone=tone;
  const form=document.getElementById('rdNoteForm');
  form.querySelector('blockquote').dataset.tone=tone;
  form.querySelectorAll('.rdNotePalette button').forEach((b,i)=>b.setAttribute('aria-pressed',String(i===tone)));
}
function rdNoteBack(){
  if(!rdEditingNote)return go('home');
  const {choices,selected,first,tone,body,back}=rdEditingNote;
  const confirmation=document.getElementById('rdNoteConfirm');
  if(!confirmation.hidden){confirmation.hidden=true;return;}
  if(selected!==first || tone!==(choices[first].tone??0) || body!==document.getElementById('rdAnnotation').value){
    rdNoteConfirm(false);return;
  }
  go(back);
}
function rdNoteConfirm(remove){
  const panel=document.getElementById('rdNoteConfirm');
  panel.hidden=false;
  panel.innerHTML=`<strong>${remove?'删除这条摘录和批注？':'放弃还未保存的修改？'}</strong>
    <button type="button" class="secondary" onclick="this.parentElement.hidden=true">继续编辑</button>
    <button type="button" class="rdRemoveNote" onclick="${remove?'rdSaveNote(true)':'go(rdEditingNote.back)'}">${remove?'确认删除':'放弃修改'}</button>`;
  panel.querySelector('button').focus();
  panel.scrollIntoView({block:'nearest'});
}
function rdSaveNote(remove=false){
  const store=rdNoteStore(),draft=rdEditingNote,error=document.getElementById('rdNoteError');
  if(!draft || !error || !acSessionActive() || rdNoteView?.key!==store.key)return;
  if(store.error){error.textContent=store.error;return;}
  const {index,choices,selected,tone}=draft,item=choices[selected];
  if(index>=0 && item!==store.notes[index])return;
  const next=store.notes.slice();
  if(remove){
    if(index<0)return;
    next.splice(index,1);
  }else{
    const body=document.getElementById('rdAnnotation').value.trim();
    const saved={...item,tone,body,date:item.date||Date.now()};
    if(index<0)next.unshift(saved);
    else{
      const alias=store.locations.get(item);
      if(alias)store.locations.set(saved,alias);
      next[index]=saved;
    }
  }
  try{acStore(store.key,next);}
  catch{
    error.textContent='本机存储空间不足，修改未保存。请腾出空间后重试。';
    error.scrollIntoView({block:'center'});return;
  }
  store.notes=next;
  if(!remove && index<0)window.wkMeasure?.('note_create');
  rdNoteView.message=remove?'已删除摘录。':'已保存摘录。';
  rdNoteView.query='';
  go('notebook');
}
Object.assign(pages,{notebook:rdNotebookPage,noteEdit:rdNoteEditPage});
