'use strict';

// All data in this section belongs to the active device or remote account.
// The reading engine keeps the actual book positions, bookmarks and notes.
let wkPaperStack=[], wkPaperSet=0, wkPaperQuery='', wkChatTurns=[];
function wkResetPaper(){
  wkPaperStack=[];wkPaperSet=0;wkPaperQuery='';wkChatTurns=[];
}
function wkPaperStart(page){
  if(!current.startsWith('paper'))wkPaperStack=[];
  if(page===current)return;
  const revisit=wkPaperStack.findIndex(entry=>entry.page===page);
  if(revisit>=0){
    const dest=wkPaperStack[revisit];
    wkPaperStack.length=revisit;
    return wkPaperReturn(dest);
  }
  const container=document.querySelector('.wkPaperBody,.wkExplore,.wrStudio,.ac-me');
  wkPaperStack.push({page:current,scroll:container?.scrollTop||0});
  go(page);
}
function wkPaperReturn(dest){
  go(dest?.page || 'discover');
  const body=document.querySelector('.wkPaperBody,.wkExplore,.wrStudio,.ac-me');
  if(body && dest?.scroll)body.scrollTop=dest.scroll;
}
function wkPaperBack(){wkPaperReturn(wkPaperStack.pop());}
function wkPaperAfter(page,previous){
  if(page==='paperSearch' && !['reader','nightReader'].includes(previous))document.getElementById('wkPaperQuery')?.focus();
  if(page==='paperChat')wkChatScroll();
}
function wkPaperTop(title,actions=''){
  return `<header class="topbar wkPaperTop"><button class="back" aria-label="返回" onclick="wkPaperBack()">${ic('chevron-left',22)}</button><strong>${title}</strong><span>${actions}</span></header>`;
}
function wkPaperItem(action,icon,title,sub=''){
  return `<button type="button" class="wkPaperItem" onclick="${action}"><i>${ic(icon,21)}</i><span><b>${rdEsc(title)}</b>${sub?`<small>${rdEsc(sub)}</small>`:''}</span>${ic('chevron-right',16)}</button>`;
}
function wkPaperData(){
  const data=acRead(acLocalKey('paper-library-v1'),{});
  if(!data||typeof data!=='object'||Array.isArray(data))throw Error('无法读取收藏。');
  return data;
}
function wkPaperSaved(key){
  try{return wkPaperData()[key]===true;}catch{return false;}
}
function wkPaperToggle(key){
  if(!acSessionActive())return go('login');
  const root=document.querySelector('.wkPaperBody'),y=root?.scrollTop||0;
  try{
    const data=wkPaperData();
    data[key]=!data[key];
    acStore(acLocalKey('paper-library-v1'),data);
    go(current);
    document.querySelector('.wkPaperBody').scrollTop=y;
  }catch{
    const status=document.getElementById('paperError');
    if(status){status.hidden=false;status.textContent='本机资料未能保存，请检查存储空间。';}
  }
}
const wkPaperStatus='<p id="paperError" class="wkPaperError" role="alert" hidden></p>';
function wkShortCover(id){
  const book=wkShortBook(id);
  const n=['pine','tide','clock','island','fields','voyage'].indexOf(book?.skin);
  return n<0?'':'paper/cover'+(n+1)+'.jpg';
}
function wkPaperVolume(book,detail){
  const pos=rdState().positions[book.id];
  const progress=pos?'已读 '+rdPercent(book)+'%':book.chapters.length+' 章';
  return `<button class="wkVolume" type="button" onclick="rdOpen('${book.id}')"><img src="${wkShortCover(book.id)}" alt="">
    <span><b>${rdEsc(book.title)}</b><small>${rdEsc(book.author)} · ${progress}</small>${detail?`<em>${rdEsc(detail)}</em>`:''}</span>${ic('chevron-right',17)}</button>`;
}
function wkDiscoverBooks(){
  // First show different stories from the three on an empty bookshelf.
  return wkShortGrid(wkPaperSet?undefined:wkShorts.slice(3));
}
function wkPaperSwap(){
  wkPaperSet=1-wkPaperSet;
  document.getElementById('wkPaperBooks').innerHTML=wkDiscoverBooks();
}
function wkOpenSelection(){wkPaperStart('paperSelection');}
function wkOpenSavedCalls(){wkPaperStart('paperSaved');}
function wkOpenSearch(){wkPaperQuery='';wkPaperStart('paperSearch');}
function wkBoat(n=46){
  return `<svg width="${n}" height="${n}" viewBox="0 0 60 60" aria-hidden="true"><circle cx="19" cy="16" r="8.3" fill="#ffbd4b"/><path fill="#7095fa" d="M6 39 30 24l6 12Z"/><path fill="#2a56dc" d="m13 36 37-30-9 39z"/><path fill="#82c3ff" d="M50 6 31 37l-14 9Z"/><path fill="#112eaa" d="m31 37-1 11 11-5z"/><path fill="#315ce0" d="m5 34 25 7v12l-15-3Z"/><path fill="#1533ac" d="m30 41 26-11-12 19-14 4Z"/><path fill="#fff" d="M11 33 30 39 53 30 30 42Z"/></svg>`;
}
function wkAskCard(desc='帮我选书，或聊一聊投稿'){
  return `<button type="button" class="wkAsk" onclick="wkOpenAdvisor()">${wkBoat(45)}<span><b>问周末先生</b><small>${rdEsc(desc)}</small></span><i>${ic('arrow-up-right',20)}</i></button>`;
}
const wkPaperDirs=[
  ['calendar-days','征稿日历'],['trophy','文学奖项'],['newspaper','文学期刊'],['layers-3','写作平台']
];
function wkPaperBanner(action){
  const content=`<small>本周书单</small><strong>去海边读书</strong>`;
  return action?`<button type="button" class="wkPaperSea" onclick="wkOpenSelection()">${content}<span>打开书单 ${ic('arrow-right',16)}</span></button>`:
    `<div class="wkPaperSea">${content}</div>`;
}
function wkDiscover(){
  return `<main class="wkBody wkExplore">
    <header><h1>周末选读</h1>${rdIco('search','搜索选读','wkOpenSearch()')}${rdIco('bookmark','我的收藏','wkOpenSavedCalls()')}</header>
    ${wkPaperBanner(true)}
    <div class="wkPaperDirs">${wkPaperDirs.map(([icon,label],i)=>`<button onclick="wkDirectory(${i})"><i>${ic(icon,21)}</i>${label}</button>`).join('')}</div>
    ${wkAskCard()}
    <h2>编辑推荐<button class="wkPaperMinor" onclick="wkPaperSwap()">${ic('refresh-cw',15)}换一组</button></h2>
    <div id="wkPaperBooks" aria-live="polite">${wkDiscoverBooks()}</div>
    <h2 class="wkStoryHead">文学消息${rdOnline()?rdIco('refresh-cw','刷新选读','wkFetchEditions()'):''}</h2>
    <div id="wkEditions"></div>
    <button class="wkPaperNews" onclick="wkOpenCall()"><img src="paper/mountain.jpg" alt=""><span><small>${wkCallExpired()?'已截稿':'征稿'} · 中国作家网</small><b>“人民法院纪事”文学作品征文</b></span></button>
    <button class="wkPaperNews" onclick="wkDirectory(1)"><img src="paper/typewriter.jpg" alt=""><span><small>奖项 · 文艺报</small><b>第九届鲁迅文学奖获奖名单</b></span></button>
    <h2>周末练习</h2>${wkPickRows(wkLocalPicks,false)}
    <button class="wkLink" onclick="wkLists('discover')">${ic('layers')}我的书单 ${ic('chevron-right',17)}</button>
  </main>${tabs('discover')}`;
}
pages.paperSelection=()=>{
  const saved=wkPaperSaved('sea');
  const selection=[[3,'等雾散去，给一座岛拍最后一张合影。'],[0,'岛上的售票员，记得一笔十五年前的账。'],[5,'从云海的另一侧，等一位旅客盼望的日出。']];
  return wkPaperTop('周末书单')+`<main class="wkPaperBody">${wkPaperBanner(false)}
    <div class="wkSetHead"><h2>三篇海边故事</h2><button class="wkPill wkSoft" aria-pressed="${saved}" onclick="wkPaperToggle('sea')">${ic(saved?'bookmark-check':'bookmark',17)}${saved?'已收藏':'收藏书单'}</button></div>
    ${wkPaperStatus}${selection.map(([i,s])=>wkPaperVolume(wkShorts[i],s)).join('')}</main>`;
};
pages.paperSaved=()=>wkPaperTop('我的收藏')+`<main class="wkPaperBody">
  <h2>选读书单</h2>${wkPaperItem('wkOpenSelection()','book-open','去海边读书',wkPaperSaved('sea')?'已收藏 · 3 篇短篇':'本周推荐 · 打开即可收藏')}
  ${wkPaperItem("wkLists('paperSaved')",'layers','我的书单','查看与整理个人藏书')}
  <h2>收藏的征稿</h2>${wkPaperSaved('court')?wkPaperItem('wkOpenCall()','bookmark-check','人民法院纪事',wkCallExpired()?'已截稿':'2027 年 6 月 30 日截止'):wkPaperItem('wkDirectory(0)','calendar-days','还没有收藏征稿','前往征稿日历')}
  </main>`;
function wkPaperMatches(value){
  wkPaperQuery=value;
  const q=value.trim().toLowerCase();
  const books=wkShorts.filter(b=>(b.title+' '+b.author+' '+b.chapters.map(c=>c.title).join(' ')).toLowerCase().includes(q));
  const dirs=wkPaperDirs.map(([icon,name],i)=>name.includes(q)?wkPaperItem('wkDirectory('+i+')',icon,name):'').join('');
  const media=q&&'人民法院纪事 征文 投稿 天平阳光杯'.includes(q)?wkPaperItem('wkOpenCall()','mail','人民法院纪事'):q&&'鲁迅文学奖 获奖'.includes(q)?wkPaperItem('wkDirectory(1)','trophy','第九届鲁迅文学奖'):'';
  return books.map(b=>wkPaperVolume(b)).join('')+media+dirs||'<p class="wkPaperHint">未找到匹配的选读内容，试试书名、作者或章节名。</p>';
}
pages.paperSearch=()=>wkPaperTop('搜索选读')+`<main class="wkPaperBody">
  <label class="wkPaperQuery">${ic('search',19)}<input id="wkPaperQuery" type="search" aria-label="搜索书名、作者或章节" placeholder="书名、作者、章节或栏目" value="${rdEsc(wkPaperQuery)}" oninput="document.getElementById('wkPaperHits').innerHTML=wkPaperMatches(this.value)"></label>
  <div id="wkPaperHits" aria-live="polite">${wkPaperMatches(wkPaperQuery)}</div></main>`;
