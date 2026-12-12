'use strict';

// Lists use canonical archive keys so a restored TXT can be replaced with its original EPUB.
let wkSelectedList='', wkSelectedBook='', wkBookBack='home', wkListBack='home';
function wkToggleView(button){
  const state=rdState();
  state.rows=!state.rows;
  if(!rdSave()){state.rows=!state.rows;return rdPushNotice(rdNotice);}
  document.querySelector('.rdGrid').classList.toggle('wkRows',state.rows);
  button.setAttribute('aria-label','切换为'+(state.rows?'封面':'列表')+'模式');
  button.innerHTML=ic(state.rows?'grid':'list',19);
}
function wkFilter(filter){
  if(rdState().filter===filter)return;
  const top=document.querySelector('.rdHome').scrollTop;
  rdSet('filter',filter,'home');
  document.querySelector('.rdHome').scrollTop=top;
}
function wkUpdateShorts(){
  for(const book of wkShorts){
    const label=document.querySelector('.wkShorts [data-book="'+book.id+'"] > small');
    if(label&&rdState().positions[book.id])label.textContent='已读 '+rdPercent(book)+'%';
  }
}
function wkUpdateProgress(home){
  const items=rdEntries();
  if(!items.length)return wkUpdateShorts();
  if(rdState().rows || ['未读','在读','读完'].includes(rdState().filter)){
    home.querySelector('.rdGrid').innerHTML=rdHomeTiles(items);
    return;
  }
  const lookup=new Map(items.map(b=>[b.id,b]));
  for(const tile of home.querySelectorAll('.rdTile')){
    const b=lookup.get(tile.dataset.id),label=tile.querySelector('.wkStage');
    if(!b||!label)continue;
    label.dataset.state=rdStage(b);
    if(rdStage(b)==='在读')label.textContent=rdPercent(b)+'%';
  }
}
function wkManage(books){
  return topbar('管理藏书','home')+`<main class="wkBody">
    <button class="wkLink" onclick="wkLists('shelfManage')">${ic('layers')}我的书单 ${ic('chevron-right',17)}</button>
    <h2>整理藏书 <small>${books.length}</small></h2>
    ${books.map(b=>`<div class="wkManaged"><button data-id="${rdEsc(b.id)}" onclick="wkOrganize(this.dataset.id)">
      ${rdCover(b)}<span><b>${rdEsc(b.title)}</b><small>${rdEsc(b.author||b.kind)} · ${rdStage(b)}</small></span>
    </button><button aria-label="移出${rdEsc(b.title)}" data-id="${rdEsc(b.id)}" onclick="rdAskRemove(this.dataset.id)">${ic('trash-2')}</button></div>`).join('')||
    '<p class="wkHint">你的书架还没有藏书。可以先从手机导入。</p><button class="primary rdWide" onclick="rdStartImport()">导入第一本书</button>'}
    </main>`;
}
function wkLists(origin='home'){
  wkListBack=origin;
  go('lists');
}
const wkListLimit=1000;
function wkAllLists(){return rdState().lists||[];}
function wkList(){return wkAllLists().find(l=>l.id===wkSelectedList);}
function wkInList(list,books=rdEntries()){
  const keys=new Set(list.keys);
  return books.filter(b=>keys.has(rdBookKey(b)));
}
function wkEditList(id=''){
  wkSelectedList=id;
  go('editList');
}
function wkViewList(id){
  wkSelectedList=id;
  go('listBooks');
}
function wkShelfWrite(changes){
  const s=rdState(),before={};
  for(const k of Object.keys(changes))before[k]=s[k];
  Object.assign(s,changes);
  if(rdSave())return true;
  Object.assign(s,before);
  acMessage('未能保存，请检查设备空间。');
  return false;
}
function wkSaveList(form){
  const title=form.elements.title.value.trim();
  if(!title)return acMessage('请输入书单名称。');
  const existing=wkList();
  if(!existing&&wkAllLists().length>=wkListLimit)return acMessage('最多可保存 '+wkListLimit+' 个书单。');
  if(wkAllLists().some(l=>l.id!==existing?.id&&l.title===title))return acMessage('已有同名书单，换个名字吧。');
  const keys=Array.from(form.querySelectorAll('input:checked'),el=>el.value);
  // Keep links to books that are temporarily absent from this device.
  const available=new Set(rdEntries().map(rdBookKey));
  const missing=(existing?.keys||[]).filter(key=>!available.has(key));
  const next={id:existing?.id||acRandom(10),title,keys:[...new Set([...keys,...missing])]};
  if(!wkShelfWrite({lists:[next,...wkAllLists().filter(l=>l.id!==next.id)]}))return;
  wkMeasure('list_save');
  wkViewList(next.id);
}
function wkDeleteList(){
  if(!wkList())return go('lists');
  if(wkShelfWrite({lists:wkAllLists().filter(l=>l.id!==wkSelectedList)}))go('lists');
}
function wkOrganize(id){
  wkSelectedBook=id;
  wkBookBack=current;
  go('organize');
}
function wkSaveBook(form){
  const book=rdEntries().find(b=>b.id===wkSelectedBook);
  if(!book)return go('home');
  const key=rdBookKey(book), finished={...rdState().finished}, wasDone=!!finished[key];
  if(form.elements.done.checked)finished[key] ||= Date.now();else delete finished[key];
  const lists=wkAllLists().map(l=>{
    const chosen=form.elements.namedItem('list-'+l.id).checked;
    const keys=new Set(l.keys);
    if(chosen)keys.add(key);else keys.delete(key);
    return {...l,keys:[...keys]};
  });
  const name=form.elements.newList.value.trim();
  if(name){
    if(lists.length>=wkListLimit)return acMessage('最多可保存 '+wkListLimit+' 个书单。');
    if(lists.some(l=>l.title===name))return acMessage('已有同名书单，请直接勾选。');
    lists.unshift({id:acRandom(10),title:name,keys:[key]});
  }
  const changed=JSON.stringify(lists)!==JSON.stringify(wkAllLists());
  if(!wkShelfWrite({lists,finished}))return;
  if(!wasDone&&finished[key])wkMeasure('book_finish');
  if(changed)wkMeasure('list_save');
  go(wkBookBack);
}
function wkCheck(name,title,active,value='1',sub='',id=''){
  return `<label class="wkCheck"><input type="checkbox" ${id?'id="'+rdEsc(id)+'"':''} name="${name}" value="${rdEsc(value)}" ${active?'checked':''}><span>${rdEsc(title)}${sub?`<small>${rdEsc(sub)}</small>`:''}</span></label>`;
}
const wkErrorBox='<p role="status" class="ac-alert" hidden id="ac-message"></p>';
Object.assign(pages,{
  lists(){
    const entries=rdEntries();
    return topbar('我的书单',wkListBack,`<button class="wkText" onclick="wkEditList()">新建</button>`)+
      `<main class="wkBody"><p class="wkHint">书单仅在本机保存，同一本书可以加入多个书单。</p>
      ${wkAllLists().map(l=>{
        const books=wkInList(l,entries);
        return `<button class="wkListRow" onclick="wkViewList('${l.id}')"><span class="wkStack">${books.length?books.slice(0,3).reverse().map(b=>rdCover(b)).join(''):ic('layers',26)}</span>
          <span><b>${rdEsc(l.title)}</b><small>${books.length} 本，已读完 ${books.filter(b=>rdStage(b)==='读完').length} 本</small></span>${ic('chevron-right',18)}</button>`;
      }).join('')||'<h2>想把哪些书放在一起？</h2><p class="wkHint">可以从「通勤短篇」或「下个月想读」开始。</p>'}
      <button class="primary rdWide" onclick="wkEditList()">${ic('plus',18)}新建书单</button></main>`;
  },
  listBooks(){
    const l=wkList();
    if(!l)return pages.lists();
    return topbar('书单','lists',`<button class="wkText" onclick="wkEditList('${l.id}')">编辑</button>`)+
      `<main class="wkBody"><h1>${rdEsc(l.title)}</h1>${rdShelfNotice()}<div class="rdGrid">${rdTiles(wkInList(l),'点右上角编辑，添加本机藏书')}</div></main>`;
  },
  editList(){
    const l=wkList();
    return topbar(l?'编辑书单':'新建书单',l?'listBooks':'lists')+`<main class="wkBody"><form onsubmit="event.preventDefault();wkSaveList(this)">
      ${acField('title','书单名称',{placeholder:'例如，睡前短篇',value:l?.title,max:32})}
      <h2>选择藏书</h2>
      ${rdEntries().map(b=>wkCheck('book',b.title,l?.keys.includes(rdBookKey(b)),rdBookKey(b),b.author||b.kind)).join('')||'<p class="wkHint">可以先保存书单，导入图书后再来选。</p>'}
      ${wkErrorBox}<button class="primary rdWide" type="submit">保存书单</button>
      ${l?`<details class="wkDanger"><summary>删除书单</summary><p>书架中的图书和阅读记录都会保留。</p><button type="button" class="secondary rdWide" onclick="wkDeleteList()">确认删除书单</button></details>`:''}
      </form></main>`;
  },
  organize(){
    const book=rdEntries().find(b=>b.id===wkSelectedBook);
    if(!book)return topbar('整理图书',wkBookBack)+'<p class="wkHint">这本书已移出书架。</p>';
    return topbar('整理图书',wkBookBack)+`<main class="wkBody"><div class="wkBookHead">${rdCover(book)}<div><b>${rdEsc(book.title)}</b><small>${rdEsc(book.author)} · ${book.kind}</small><small>已读 ${rdPercent(book)}%　${(rdState().marks[book.id]||[]).length} 个书签</small></div></div>
      <form onsubmit="event.preventDefault();wkSaveBook(this)">
      ${wkCheck('done','标记为读完',rdStage(book)==='读完','1','保留原来的阅读位置')}
      <h2>加入书单</h2>${wkAllLists().map(l=>wkCheck('list-'+l.id,l.title,l.keys.includes(rdBookKey(book)))).join('')}
      <label class="ac-fieldbox"><input name="newList" aria-label="新建书单名称" placeholder="新建书单并加入（选填）" maxlength="32"></label>
      ${wkErrorBox}<button class="primary rdWide">保存</button></form>
      ${rdShelfNotice()}<button class="secondary rdWide" data-id="${rdEsc(book.id)}" onclick="rdOpen(this.dataset.id)">打开图书</button></main>`;
  }
});
