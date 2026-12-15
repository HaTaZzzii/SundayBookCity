// The bundled sample remains available without an imported book.
const rdSamplePages = [
    ['班车停在石桥边。山脚的邮局开着门，一位老人正把昨天晾好的蓝布收进屋里。','我提着行李沿田埂往上走。雨刚停，草叶扫过鞋面，很快洇出一圈深色。'],
    ['屋子比记忆中矮了一点，也许因为那棵树长高了。门上的木闩还是从前那一根。','我把外套搭在椅背上，先去推开朝山的窗。风一进来，落在窗槽里的几粒松针就跳了起来。'],
    ['清早推开窗，山还没有完全醒来。雾从竹林那一头慢慢过来，遮住远处的屋顶，又把近处的树梢露出来。','厨房里水刚烧开。我捧着一杯茶站了好一会儿，想起外婆说过，山里最早的信，总是风送来的。','窗台上搁着一封写了一半的信。墨水已经干了，纸角被昨晚的潮气轻轻卷起。'],
    ['我把信纸摊平，写下今天看见的第一件事。一只褐色的小鸟停在篱笆上，爪子比细树枝还要细。','写到这里，太阳照到了窗框。刚才还白茫茫的地方，已经能看见坡上那条弯路。'],
    ['午后听见有人叩门。我赶下楼去，只见门槛边卧着一片卷起来的黄叶。','风从院子穿过去，把墙上的旧日历吹得翻了两页。我索性把椅子搬到廊下，等送信的人来。'],
    ['穿蓝雨衣的邮递员在石墙外按铃。他从车筐里取出一只牛皮纸袋，袋口还沾着一点松脂。','纸袋里是两张照片。那棵倒在路边的老松，在照片中仍好好地立着，投下一片浓荫。'],
    ['去松林的小路贴着水渠。走到一半，我听见细小的水声，抬头才看见坡上那间磨坊。','父亲曾在这里停下来系鞋带，让我先往前走。我走了十几步，回头时，他还坐在石头上笑。'],
    ['林子尽头立着半截界碑，字被苔盖住了。我没有伸手去擦，只坐下来闻潮湿的松针。','下山时我带回一枚松果。它正好能压住窗边的信纸，等下一阵风过来。'],
    ['天色暗下来，我把小灯搬到窗台。路上的人远远看见，就知道山腰这间屋子还住着人。','隔壁阿婆提着一把青菜来敲门。她说今年雨多，藤架上的瓜一夜就长了半寸。'],
    ['送她出门后，我留了一盏灯。月亮从云缝里出来，照得石阶比白天还要亮。','我给山下的朋友写信，说这几天过得很慢，慢到足够记住一阵风经过的方向。'],
    ['回城那天没有雾。站在桥头往上看，熟悉的屋子藏在树丛里，只有窗玻璃闪了一下。','我把钥匙放进口袋，旁边躺着那枚松果。它的尖角隔着布料轻轻碰了碰我的手。'],
    ['隔了些日子，门缝里塞进一张明信片。背面只写着几个字，山里的桂花开了。','我把它摆到书桌边。傍晚开窗的时候，忽然觉得有一阵风和那天的一模一样。']
  ];
const rdSampleBook = {
  id:'sample-mountain',title:'山窗来信',author:'沈青',kind:'样书',skin:'pine',
  pageCount:rdSamplePages.length,
  chapters:['抵达山脚','窗外的雾','等风来信','走过松林','山窗的灯','下山以后'].map((title,index)=>({title,start:index*2})),
  noChapters:false
};
const rdStoreName='weekend.read.library.v2';
let rdReadFault=false;
let rdCoverLibrary='';
let rdOwner='',rd=null,rdQuery='',rdNotice='',rdRemoveId='';
let rdShelfSearchCounted=false;
let rdPending=null,rdPicking=false,rdPickOwner='',rdIssue='',rdDuplicateId='',rdLastAdded='';
let rdCurrentRoute='',rdSearchTurn=0,rdResults=[],rdSearchPage=0,rdNeedle='',rdSearchBook='';
let rdSearchOffset=0,rdActiveHit=null,rdSearchBack='toc';
let rdToolsShown=false,rdLookup=0,rdReaderBack='home',rdSettingsFromProfile=false;
function rdEsc(text){return String(text??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function rdKey(){return typeof acLocalKey==='function'?acLocalKey(rdStoreName):rdStoreName;}
function rdFresh(){return {books:[],selected:rdSampleBook.id,positions:{},marks:{},size:19,theme:'paper',leading:1.9,filter:'全部',order:'recent'};}
function rdState(){
  const key=rdKey();
  if(rd && rdOwner===key)return rd;
  rdOwner=key;rd=rdFresh();rdReadFault=false;rdCoverLibrary='';
  try{
    rdCoverLibrary=Android.useLibrary(acLocalKey('reader-library')) || '';
    const raw=Android.loadData(key);
    const data=JSON.parse(raw||'null');
    if(data && !Array.isArray(data.books))throw Error('无效的书库');
    if(data)Object.assign(rd,data);
    for(const book of rd.books){
      if(!book.source && book.cloudArchive?.source==='push')book.source='push';
    }
    if(!['全部','导入','收到','未读','在读','读完'].includes(rd.filter))rd.filter='全部';
  }catch(e){rdReadFault=true;rdNotice='本机书架读取失败，请重新打开应用。';}
  return rd;
}
function rdSave(){
  if(rdReadFault || rdOwner!==rdKey())return false;
  try{
    if(!Android.saveData(rdKey(),JSON.stringify(rd)))throw Error('保存失败');
    return true;
  }catch(e){rdNotice='本机存储空间不足，最近的改动未能保存。';return false;}
}
function rdReleasePending(){
  const staged=rdPending; rdPending=null;
  if(staged && typeof Android!=='undefined' && Android.discardBook){try{Android.discardBook(staged.id);}catch(e){}}
}
function rdSwitchUser(){
  window.rdResetNotebook?.();window.wkResetWeekend?.();
  window.wkListenClose?.();
  rdReleasePending();rdPicking=false;rdPickOwner='';rd=null;rdQuery='';rdNotice='';rdIssue='';rdDuplicateId='';rdLastAdded='';
  rdSearchBook='';rdResults=[];rdNeedle='';rdSearchTurn++;rdLookup++;rdWorkScreen=null;rdReaderBack='home';rdShelfSearchCounted=false;rdActiveHit=null;rdState();window.rsSwitch?.();
}
const rdSettingActions={filter:'shelf_filter',order:'shelf_sort',theme:'theme_change',size:'font_change',leading:'spacing_change'};
function rdSet(k,v,to){
  const s=rdState(),before=s[k];
  if(before!==v){
    s[k]=v;
    if(!rdSave())s[k]=before;
    else if(rdSettingActions[k]){acUsage(rdSettingActions[k]);if(k==='filter')window.wkMeasure?.('shelf_filter');}
  }
  go(to);
}
function rdEntries(){
  const state=rdState(), seen=new Set(state.books.flatMap(book=>[book.id,book.cloudKey]));
  const pushed=[];
  for(const resource of state.pushes || []){
    if(seen.has(resource.digest) || seen.has(resource.cloudKey))continue;
    seen.add(resource.digest);
    pushed.push({id:resource.digest,title:resource.title,author:resource.author,kind:resource.format.toUpperCase(),
      source:'push',resource,added:resource.pushedAt||0});
  }
  return [...pushed,...state.books].sort((a,b)=>(b.added||0)-(a.added||0));
}
function rdBook(id=rdState().selected){return rdState().books.find(b=>b.id===id)||(id===rdSampleBook.id?rdSampleBook:window.wkShortBook?.(id)||null);}
function rdCurrentBook(){return rdBook()||rdSampleBook;}
function rdLocation(b){
  const pos=rdState().positions[b.id]||{};
  return {page:Math.max(0,Math.min(b.pageCount-1,Number(pos.page)||0)),offset:Math.max(0,Number(pos.offset)||0),anchor:Math.max(0,Number(pos.anchor)||0)};
}
function rdSection(b,p){
  if(b.noChapters||!b.chapters.length)return {title:'全文',start:0,index:0};
  let low=0,high=b.chapters.length-1;
  while(low<high){const mid=Math.ceil((low+high)/2);if(b.chapters[mid].start<=p)low=mid;else high=mid-1;}
  return {...b.chapters[low],index:low};
}
function rdPercent(b){
  const pos=rdState().positions[b.id];
  if(!pos)return 0;
  if(pos.progress!==undefined)return pos.progress;
  if(!b.pageCount)return 0;
  return Math.min(99,Math.floor(100*(pos.page||0)/b.pageCount));
}
function rdOnline(){return typeof arOnline==='function' && arOnline();}
function rdRemember(id,position,opening){
  const state=rdState(),changedBook=state.lastRead!==id;
  if(JSON.stringify(position)===JSON.stringify(state.positions[id]) && state.lastRead===id)return;
  state.lastRead=id;state.positions[id]=position;
  window.rsPosition?.(id,position,opening,changedBook);
  rdSave();
}
function rdNumber(i){return ['一','二','三','四','五','六','七','八','九','十'][i]||String(i+1);}
function rdIco(name,label,act,cls=''){return `<button type="button" class="rdIco ${cls}" aria-label="${label}" title="${label}" onclick="${act}">${ic(name,20)}</button>`;}
function rdCover(b,cls=''){
  if(b.kind==='自制' && b.id.startsWith('wr__')) return `<div class="rdCover rdOwnCover ${cls}">${wrCover(b)}</div>`;
  const jacket=b.kind==='样书'&&window.wkShortCover?.(b.id);
  if(jacket)return `<div class="rdCover rdJacket ${cls}" aria-hidden="true"><img src="${rdEsc(jacket)}" alt=""></div>`;
  const skin=b.skin||['river','rain','journal'][parseInt(b.id.slice(0,2),16)%3]||'river';
  const art=skin==='pine'&&typeof coverArt==='string'&&coverArt;
  const imported = b.kind === 'EPUB' || b.kind === 'TXT';
  const original = b.kind === 'EPUB' && b.hasCover === true &&
    /^[0-9a-f]{64}$/.test(b.id) && /^[0-9a-f]{64}$/.test(rdCoverLibrary);
  const image = original ? `<img class="rdOriginalCover" src="/book-covers/${rdCoverLibrary}/${b.id}.jpg" alt="" decoding="async" loading="lazy" onerror="this.remove()">` : '';
  return `<div class="rdCover ${skin} ${cls} ${art?'rdIllustrated':''} ${imported?'rdImported shade'+(parseInt(b.id.slice(2,4),16)%6):''}" aria-hidden="true"><div class="rdPattern" ${art?'style="background-image:url('+rdEsc(coverArt)+')"':''}><i></i><i></i><i></i><b></b></div><span class="rdCoverTitle">${rdEsc(b.title)}</span><small>${rdEsc(b.author)}</small>${image}</div>`;
}
function rdChoice(name,title,sub,act,end='chevron-right'){
  return `<button class="rdChoice" onclick="${act}"><span class="rdChoiceIcon">${ic(name,21)}</span><span class="rdChoiceText"><b>${rdEsc(title)}</b><small>${rdEsc(sub)}</small></span>${ic(end,17)}</button>`;
}
function rdHead(){
  return `<header class="rdShelfHead"><div class="rdHeading">${acBrand('rdMark')}<h1>我的书架</h1></div><div class="rdTools">${rdIco('search','搜索书架',"go('shelfSearch')")}<button type="button" class="rdImportAction" aria-label="导入图书" onclick="rdStartImport()">${ic('plus',18)}<span>导入<span>图书</span></span></button></div></header>`;
}
function rdReaderId(){return rdState().theme==='dark'?'nightReader':'reader';}
function rdWithLocation(book,location,open){
  const ticket=++rdLookup,owner=rdKey(),route=rdCurrentRoute;
  if(!location?.quote || !location.edition || location.edition===book.id){open(location);return;}
  const current=()=>ticket===rdLookup && owner===rdKey() && route===rdCurrentRoute;
  rdTranslateLocation(book,location,current).then(found=>{if(current())open(found);});
}
async function rdTranslateLocation(book,location,current){
  // Older archives may contain a reconstructed TXT with different part
  // boundaries. Search outwards from the old address using surrounding prose.
  const cache=new Map();
  function part(page){
    if(!cache.has(page)){
      let text='';try{text=rdText(book,page);}catch(_){}
      const section=rdSection(book,page);
      cache.set(page,(rdChapterHeading(book,section,page,text)?section.title:'')+text.replace(/\n/g,''));
    }
    return cache.get(page);
  }
  const center=Math.min(book.pageCount-1,location.page),needle=location.quote;
  for(let distance=0;center-distance>=0 || center+distance<book.pageCount;distance++){
    if(!current())break;
    for(const page of distance?[center-distance,center+distance]:[center]){
      if(page<0 || page>=book.pageCount)continue;
      const first=part(page);
      let text=first,end=page;
      while(end+1<book.pageCount && text.length-first.length<needle.length-1)text+=part(++end);
      let hit=text.indexOf(needle),best=-1;
      while(hit>=0 && hit<first.length){
        if(best<0 || Math.abs(hit+location.pivot-location.anchor)<Math.abs(best+location.pivot-location.anchor))best=hit;
        hit=text.indexOf(needle,hit+1);
      }
      if(best>=0){
        let target=page,anchor=best+location.pivot;
        while(anchor>=part(target).length && target<end)anchor-=part(target++).length;
        return {...location,page:target,anchor,edition:book.id,offset:0};
      }
    }
    if(distance%24===23){cache.clear();await new Promise(resolve=>setTimeout(resolve,0));}
  }
  return {...location,page:Math.max(0,Math.min(book.pageCount-1,location.page)),edition:book.id};
}
function rdQuoteIndex(text,position){
  if(!position?.quote)return -1;
  const expected=Math.max(0,(position.anchor||0)-(position.pivot||0));
  if(text.startsWith(position.quote,expected))return expected+(position.pivot||0);
  const left=text.lastIndexOf(position.quote,expected),right=text.indexOf(position.quote,expected);
  const match=right<0 || (left>=0 && expected-left<=right-expected)?left:right;
  return match<0?-1:match+(position.pivot||0);
}
function rdStamp(layout,location,index){
  const text=layout.text ||= layout.flow.textContent,start=Math.max(0,index-10);
  location.edition=layout.preview?'wr__'+wrBook().id:layout.body.dataset.book;
  location.quote=text.slice(start,index+26);
  location.pivot=index-start;
  return location;
}
function rdOpen(id,countUsage=true,listen=false){
  rdActiveHit=null;
  if(id.startsWith('wr__')){wrOpenPreviewFromShelf(id.slice(4));return;}
  if(!rdBook(id)){
    const pushed=rdEntries().find(book=>book.id===id && book.resource);
    if(pushed)window.arOpenPush?.(pushed.resource);
    return;
  }
  rdToolsShown=false;
  if(!['reader','nightReader'].includes(rdCurrentRoute)){
    rdReaderBack=['discover','edition','listBooks','organize','readingLog','shelfSearch','cloudShelf','paperSelection','paperChat','paperSearch'].includes(rdCurrentRoute)?rdCurrentRoute:'home';
  }
  const state=rdState();
  rdWithLocation(rdBook(id),state.positions[id],position=>{
    if(position)state.positions[id]=position;
    rdNotice='';state.selected=id;rdSave();go(rdReaderId());if(countUsage)acUsage('read_open');
    if(listen)window.wkListenOpen?.();
  });
}
function rdBookKey(b){return b.cloudKey||b.id;}
function rdStage(b){
  if(rdState().finished?.[rdBookKey(b)])return '读完';
  return rdState().positions[b.id]?'在读':'未读';
}
function rdTiles(items,empty){
  if(!items.length)return `<div class="rdEmpty">${ic('library',34)}<strong>${empty}</strong></div>`;
  return items.map(b=>{
    const stage=rdStage(b),progress=stage==='读完'?'已读完':stage==='在读'?rdPercent(b)+'%':b.resource?'待下载':'未读';
    return `<div class="wkTile">
      <button type="button" class="rdTile" data-id="${rdEsc(b.id)}" onclick="rdOpen(this.dataset.id)">
        ${rdCover(b)}<strong>${rdEsc(b.title)}</strong><span>${rdEsc(b.author||b.kind)}</span>
        <small class="wkStage" data-state="${stage}">${progress}</small>
      </button>
      <button class="wkMore" data-id="${rdEsc(b.id)}" aria-label="整理《${rdEsc(b.title)}》" onclick="wkOrganize(this.dataset.id)">${ic('more',18)}</button>
    </div>`;
  }).join('');
}
const rdShelfOrders = [{value:'recent',label:'上架顺序'},{value:'name',label:'书名排序'}];
function rdPickOrder(button){
  const currentOrder=rdState().order;
  wkOpenPicker(button,'排列藏书',rdShelfOrders,currentOrder,value=>{
    if(value!==currentOrder){
      const top=document.querySelector('.rdHome').scrollTop;
      rdSet('order',value,'home');
      document.querySelector('.rdHome').scrollTop=top;
    }
  });
}
function rdFeatured(entries){
  const s=rdState();
  return entries.find(b=>b.id===s.lastRead)||rdBook(s.lastRead||'')||entries.find(b=>b.id===s.selected)||entries[0]||rdSampleBook;
}
function rdHomeFeature(entries){
  const s=rdState(),b=rdFeatured(entries),started=Boolean(s.positions[b.id]);
  const chapter=started&&!b.resource?rdSection(b,rdLocation(b).page):null;
  const subtitle=b.resource?'来自书库的推荐':chapter?.title||b.author||b.kind;
  const ordinal=chapter&&b.kind==='样书'?` data-ordinal="第${rdNumber(chapter.index)}章"`:'';
  return `<section class="rdFeature"><div class="rdFeatureCopy">
    <div class="rdBadge">${started?'最近阅读':b.kind==='样书'?'周末短篇':'最近加入'}
    ${started?`<span class="rdFeatureFoot">${rdPercent(b)}%</span>`:''}</div>
    <h2>${rdEsc(b.title)}</h2><p${ordinal}>${rdEsc(subtitle)}</p>
    <div class="wkStart"><button class="rdContinue" data-id="${rdEsc(b.id)}" onclick="rdOpen(this.dataset.id)">${started?'继续阅读':'开始阅读'}${ic('arrow-right',16)}</button>
    ${b.resource?'':`<button class="wkHear" data-id="${rdEsc(b.id)}" aria-label="听书" onclick="rdOpen(this.dataset.id,true,true)">${ic('listen',20)}</button>`}</div>
  </div></section>`;
}
function rdHomeTiles(entries){
  const s=rdState();
  if(!entries.length)return window.wkShelfWelcome?.()||rdTiles([],'导入第一本书');
  const items=entries.filter(x=>s.filter==='全部'||s.filter===rdStage(x)||s.filter===(x.source==='push'||x.source==='friend'?'收到':'导入'));
  if(s.order==='name')items.sort((a,b)=>a.title.localeCompare(b.title,'zh-CN'));
  return rdTiles(items,'暂无符合条件的图书');
}
function rdHome(){
  const s=rdState(),entries=rdEntries();
  return `${rdHead()}<div class="rdHome"><div class="rdPull" role="status"></div>${rdHomeFeature(entries)}
  ${window.wkShelfTools?.()||''}
  <section class="rdLibrary"><div class="rdLibraryHead"><h2>藏书 <small>${entries.length}</small></h2>
    <div class="rdSortWrap">${rdOnline()?rdIco('cloud','云端藏书',"go('cloudShelf')",'rdCloudLink'):''}
      <button class="rdSort" aria-haspopup="dialog" onclick="rdPickOrder(this)">${ic('arrow-up-down',15)} ${s.order==='name'?'书名排序':'上架顺序'}</button>
      <button class="wkView" aria-label="切换为${s.rows?'封面':'列表'}模式" onclick="wkToggleView(this)">${ic(s.rows?'grid':'list',19)}</button>
      <button class="rdShelfManage" onclick="go('shelfManage')">管理</button></div></div>
  <div class="rdChips">${['全部','在读','未读','读完','导入','收到'].map(t=>`<button class="${s.filter===t?'on':''}" aria-pressed="${s.filter===t}" onclick="wkFilter('${t}')">${t}</button>`).join('')}</div>
  ${rdShelfNotice()}<div class="rdGrid${s.rows?' wkRows':''}">${rdHomeTiles(entries)}</div>
  <div class="rdShelfActions"><button onclick="rdStartImport()">${ic('file-plus',17)}导入图书</button><button onclick="go('discover')">${ic('compass',17)}周末选读</button></div></section></div>${tabs('home')}`;
}

// Background downloads and reading sync must not reset scroll or dismiss the sort picker.
function rdUpdateHome(progressOnly=false){
  const home=rdCurrentRoute==='home' && document.querySelector('.rdHome');
  if(!home)return;
  const entries=rdEntries();
  home.querySelector('.rdFeature').outerHTML=rdHomeFeature(entries);
  if(progressOnly){window.wkUpdateProgress?.(home);return;}
  home.querySelector('.rdLibraryHead small').textContent=entries.length;
  home.querySelector('.rdGrid').innerHTML=rdHomeTiles(entries);
}
function rdShelfNotice(){
  return '<p id="rd-shelf-notice" role="status" class="rdSmallNotice" '+(rdNotice?'':'hidden')+'>'+rdEsc(rdNotice)+'</p>';
}
function rdShelfHits(){const q=rdQuery.trim().toLocaleLowerCase();return rdTiles(rdEntries().filter(b=>(b.title+' '+b.author).toLocaleLowerCase().includes(q)),'没有找到这本书');}
function rdTypeShelfSearch(value){
  rdQuery=value;
  document.getElementById('rdHits').innerHTML=rdShelfHits();
  if(!value.trim())rdShelfSearchCounted=false;
  else if(!rdShelfSearchCounted)rdShelfSearchCounted=acUsage('shelf_search');
}
function rdShelfSearch(){return topbar('搜索书架','home')+`<section class="rdPad"><label class="rdSearch">${ic('search',18)}<input aria-label="书名或作者" placeholder="输入书名或作者" value="${rdEsc(rdQuery)}" oninput="rdTypeShelfSearch(this.value)"></label><h2 class="rdH">书架中的图书</h2>${rdShelfNotice()}<div class="rdGrid" id="rdHits">${rdShelfHits()}</div></section>`;}
function rdManage(){
  const books=rdEntries();
  if(window.wkManage)return wkManage(books);
  return topbar('管理藏书','home')+`<div class="rdPad"><div class="rdList">${books.map(b=>rdChoice('book-open',b.title,(b.source==='push'?'书库推送 · ':b.source==='friend'?'好友分享 · ':'')+b.kind,'rdAskRemove(\''+b.id+'\')','trash-2')).join('')||'<div class="rdEmpty">暂时没有已导入的藏书。</div>'}</div></div>`;
}
function rdAskRemove(id){rdRemoveId=id;go('removeBook');}
function rdRemovePage(){
  const b=rdEntries().find(book=>book.id===rdRemoveId);if(!b)return rdManage();
  const pushed=(rdState().pushes||[]).some(r=>r.digest===b.id || r.cloudKey===(b.cloudKey||b.id)) || b.source==='push';
  return topbar('移出书架','shelfManage')+`<div class="rdPad rdImport"><div class="rdIntroArt rdAmber">${ic('trash-2',32)}</div><h1>移出这本书？</h1><p>${pushed?'《'+rdEsc(b.title)+'》将移出本机。此账号的其他设备联网后也会移除这次书库推送。':rdOnline()?'《'+rdEsc(b.title)+'》将移出本机。已同步的图书可从云端藏书取回，阅读进度和书签也会恢复。':'《'+rdEsc(b.title)+'》的本账号阅读进度和书签也会移除。原文件保留在导入位置。'}摘录仍保留在本机笔记中。</p><button class="primary rdWide" onclick="rdRemove()">确认移出</button><button class="secondary rdWide" onclick="go('shelfManage')">保留图书</button></div>`;
}
function rdRemove(){
  const s=rdState(),id=rdRemoveId;if(!rdEntries().some(b=>b.id===id))return go('shelfManage');
  const before=JSON.stringify(s),book=rdBook(id);
  const removed=(s.pushes||[]).filter(r=>r.digest===id || r.cloudKey===(book?.cloudKey||id));
  const ids=new Set(removed.map(r=>r.id));
  if(book?.source==='push' && book.cloudArchive?.id)ids.add(book.cloudArchive.id);
  if(ids.size){
    s.dismissPushes=[...new Set([...(s.dismissPushes||[]),...ids])];
    s.pushes=(s.pushes||[]).filter(r=>!ids.has(r.id));
  }
  s.books=s.books.filter(b=>b.id!==id);delete s.positions[id];delete s.marks[id];
  if(s.lastRead===id)delete s.lastRead;
  if(s.selected===id)s.selected=s.books[0]?.id||rdSampleBook.id;
  if(!rdSave()){rd=JSON.parse(before);go('home');return;}
  acUsage('book_remove');rdFreeIfUnused(id);window.arPushSoon?.();rdNotice='已移出书架';go('home');
}
function rdBytes(n){return n>=1048576?(n/1048576).toFixed(1)+' MB':n>=1024?Math.round(n/1024)+' KB':n+' B';}
function rdImportMetric(code){
  if(typeof acMetric==='function'){try{acMetric('import',code);}catch(e){}}
}
function rdErrorCode(message){
  if(/上限|过大|过多|超过/.test(message))return 'limit';
  if(/编码|解码/.test(message))return 'encoding';
  if(/格式|请选择 TXT|不支持|加密|DRM/i.test(message))return 'unsupported';
  if(/没有.*正文|没有.*文字|空白|文件是空/.test(message))return 'empty_txt';
  if(/存储|空间|保存/.test(message))return 'storage';
  if(/EPUB|压缩|书脊|ZIP|容器|结构/i.test(message))return 'invalid_epub';
  if(/无法读取|选择器/.test(message))return 'io';
  return 'invalid';
}
function rdStartImport(){rdReleasePending();rdIssue='';rdDuplicateId='';go('importBook');}
function rdImportPage(){
  const hasOldBooks=rdState().books.some(book=>book.kind==='EPUB' && book.hasCover===undefined);
  return topbar('导入图书','home')+`<section class="rdPad rdImport"><div class="rdIntroArt">${ic('files',35)}</div><h1>把书放进书架</h1><p>从手机选择文字版图书，导入后即可离线阅读。</p><div class="wkFormats"><span><b>EPUB</b>48 MB 以内</span><span><b>TXT</b>16 MB 以内</span></div><p>${rdOnline()?(arState?.enabled?'已开启导入书同步，可在云端藏书中关闭。':'已暂停导入书同步，文件将保留在本机。'):'图书将保留在此设备的当前账号中。'}</p><button class="primary rdWide" ${rdPicking?'disabled':''} onclick="rdChooseFile()">${ic('folder-open',18)}${rdPicking?'正在读取文件…':'选择文件'}</button>${hasOldBooks?'<p class="rdExplain">给旧书补封面时，重新选择原 EPUB 即可。原有进度和书签会保留。</p>':''}</section>`;
}
function rdChooseFile(){
  if(rdPicking)return;
  rdIssue='';rdDuplicateId='';rdPicking=true;rdPickOwner=acLocalKey('saf-owner');go('importBook');
  try{Android.pickBook();acUsage('import_start');}catch(e){window.bookPickFailed('无法打开文件选择器。请重试。');}
}
window.rdResumePicker=function(owner){
  if(!acSessionActive()||owner!==acLocalKey('saf-owner'))return false;
  rdState();rdPicking=true;rdPickOwner=owner;rdIssue='';rdDuplicateId='';go('importBook');return true;
};
function rdParseResult(value){
  const obj=typeof value==='string'?JSON.parse(value):value;
  if(obj?.error)throw Error(String(obj.error));
  if(!obj||!/^[a-f0-9]{64}$/.test(obj.id)||!['EPUB','TXT'].includes(obj.kind)||
     !Number.isSafeInteger(obj.pageCount)||obj.pageCount<=0||!Array.isArray(obj.chapters)){throw Error('未能识别书籍内容。');}
  if(!obj.chapters.every((c,i)=>typeof c.title==='string'&&Number.isSafeInteger(c.start)&&c.start>=0&&c.start<obj.pageCount&&(!i||c.start>=obj.chapters[i-1].start)))throw Error('书籍章节目录损坏。');
  return obj;
}
window.bookPicked=function(value,shareMessageId){
  const wanted=rdPicking&&acLocalKey('saf-owner')===rdPickOwner;rdPicking=false;
  try{
    const b=rdParseResult(value);
    if(!wanted)return;
    if(shareMessageId)b.shareMessageId=shareMessageId;
    rdPending=b;rdDuplicateId='';
    const existing=rdState().books.find(x=>x.id===b.id);
    if(existing){
      rdDuplicateId=b.id;rdReleasePending();
      if(b.hasOriginal && !existing.hasOriginal && (!existing.cloudKey || existing.id===existing.cloudKey)){
        existing.hasOriginal=true;existing.archiveRevision=Date.now();
        if(rdSave()) window.arChanged?.();
        else {delete existing.hasOriginal;delete existing.archiveRevision;}
      }
      if(b.kind==='EPUB' && b.hasCover===true && !existing.hasCover){
        const previous=existing.hasCover;
        existing.hasCover=true;
        if(rdSave()){
          rdNotice='《'+existing.title+'》的原书封面已补上，阅读进度和书签已保留。';
          go('home');return;
        }
        existing.hasCover=previous;
        rdIssue='封面索引未能保存，请检查本机空间并重新选择原文件。';
      }else rdIssue=b.kind==='EPUB' && !b.hasCover
        ? '书架中已有这本书。此文件未找到可用的内嵌封面，继续阅读会回到上次的位置。'
        : '书架已收录同一文件，继续阅读会回到上次的位置。';
      go('importProblem');return;
    }
    go('importReview');
  }catch(e){rdIssue=String(e.message||e);if(wanted){rdImportMetric(rdErrorCode(rdIssue));go('importProblem');}}
};
window.bookPickFailed=function(message){
  const wanted=rdPicking&&acLocalKey('saf-owner')===rdPickOwner;rdPicking=false;
  if(!wanted)return;
  if(!message){go('importBook');return;}
  rdIssue=String(message);rdImportMetric(rdErrorCode(rdIssue));go('importProblem');
};
function rdReview(){
  const b=rdPending;if(!b)return rdImportPage();
  return topbar('确认导入','importBook')+`<div class="rdPad"><div class="rdReviewCover">${rdCover(b)}</div><h1 class="rdCentered">${rdEsc(b.title)}</h1><p class="rdSubCenter">${rdEsc(b.author)}</p><dl class="rdFacts"><dt>源文件</dt><dd>${rdEsc(b.filename)}</dd><dt>格式 / 大小</dt><dd>${b.kind} / ${rdBytes(b.size)}</dd><dt>阅读方式</dt><dd>${b.noChapters?'按全文阅读':b.chapters.length+' 章'} · ${b.pageCount} 页</dd>${b.kind==='TXT'?`<dt>文字编码</dt><dd>${rdEsc(b.encoding)} ${b.canRecode?'<button class="rdTextBtn" onclick="go(\'importEncoding\')">更改</button>':''}</dd>`:''}</dl>
  ${b.preview?`<div class="rdTextPreview"><small>正文预览</small><p>${rdEsc(b.preview.slice(0,190))}</p></div>`:''}<button class="primary rdWide" onclick="rdCommit()">${b.noChapters?'按全文导入':'确认导入'}</button></div>`;
}
function rdEncodingPage(){
  const b=rdPending;if(!b||!b.canRecode)return rdReview();
  const choices=[...new Set([b.encoding,'UTF-8','GB18030','UTF-16LE','UTF-16BE'])].filter(Boolean);
  return topbar('选择 TXT 编码','importReview')+`<section class="rdPad"><h2 class="rdH">检查正文</h2><p class="rdExplain">选择编码后，核对下方文字。</p><div class="rdEncodingOptions">${choices.map(v=>`<button class="secondary ${b.encoding===v?'on':''}" data-encoding="${rdEsc(v)}" onclick="rdRecode(this.dataset.encoding)" aria-pressed="${b.encoding===v}">${rdEsc(v)}</button>`).join('')}</div><div class="rdTextPreview"><small>正文预览</small><p>${rdEsc(b.preview.slice(0,300))}</p></div>${rdIssue?`<p class="rdSmallNotice" role="status">${rdEsc(rdIssue)}</p>`:''}<button class="primary rdWide" onclick="rdIssue='';go('importReview')">使用此编码</button></section>`;
}
function rdRecode(encoding){
  if(!rdPending||!rdPending.canRecode)return;
  if(encoding===rdPending.encoding)return;
  const before=rdPending.encoding;
  try{
    const messageId=rdPending.shareMessageId;
    rdPending=rdParseResult(Android.recodeBook(rdPending.id,encoding));rdIssue='';
    if(messageId)rdPending.shareMessageId=messageId;
    if(rdPending.encoding!==before)acUsage('encoding_change');
  }
  catch(e){rdIssue=e.message?.startsWith('Unexpected')?'该编码无法解读此文件，请选择另一种。':String(e.message||'编码不兼容');}
  go('importEncoding');
}
function rdShelfItem(b){
  const item={id:b.id,title:b.title||'未命名图书',author:b.author||'佚名',kind:b.kind,pageCount:b.pageCount,noChapters:b.noChapters,chapters:b.chapters,added:Date.now(),size:b.size};
  if(b.shareMessageId)item.source='friend';
  if(b.kind==='EPUB')item.hasCover=b.hasCover===true;
  item.hasOriginal=true;
  return item;
}
// A legacy cloud TXT and its original EPUB can have different content hashes.
function rdInstallEdition(item,select){
  const s=rdState(),key=item.cloudKey||item.id;
  const old={books:s.books,positions:s.positions,marks:s.marks,selected:s.selected,lastRead:s.lastRead,filter:s.filter};
  const replaced=old.books.filter(b=>b.id!==item.id && (b.cloudKey||b.id)===key);
  s.books=[item,...old.books.filter(b=>b.id!==item.id && !replaced.includes(b))];
  if(replaced.length){
    s.positions={...s.positions};s.marks={...s.marks};
    for(const b of replaced){
      if(s.positions[b.id] && !s.positions[item.id])s.positions[item.id]=s.positions[b.id];
      if(s.marks[b.id] && !s.marks[item.id])s.marks[item.id]=s.marks[b.id];
      delete s.positions[b.id];delete s.marks[b.id];
      if(s.selected===b.id)s.selected=item.id;
      if(s.lastRead===b.id)s.lastRead=item.id;
    }
  }
  if(select){s.selected=item.id;s.filter='全部';}
  if(!rdSave()){Object.assign(s,old);rdFreeIfUnused(item.id);return false;}
  for(const b of replaced)rdFreeIfUnused(b.id);
  return true;
}
function rdCommit(){
  const b=rdPending;if(!b)return go('importBook');
  const s=rdState();if(s.books.some(x=>x.id===b.id)){rdDuplicateId=b.id;rdIssue='书架已收录这本书。';rdReleasePending();go('importProblem');return;}
  let fail='';try{fail=Android.commitBook(b.id)||'';}catch(e){fail='保存书籍失败，请检查存储空间后重试。';}
  if(fail){rdIssue=String(fail);rdImportMetric('storage');go('importProblem');return;}
  const item=rdShelfItem(b);
  if(!rdInstallEdition(item,true)){rdIssue='书架索引保存失败。请检查本机空间后重新导入。';rdReleasePending();rdImportMetric('storage');go('importProblem');return;}
  window.arChanged?.();
  if(b.shareMessageId)window.acShareShelved?.(b.shareMessageId);
  rdLastAdded=item.id;rdImportMetric('ok');rdReleasePending();rdIssue='';rdNotice='';go('importDone');
}
function rdFreeIfUnused(id){
  if(!/^[a-f0-9]{64}$/.test(id)||rdReadFault||rdOwner!==rdKey())return;
  try{
    // Confirm the durable index removed the entry before deleting the account's private files.
    const index=JSON.parse(Android.loadData(rdKey())||'null');
    if(Array.isArray(index?.books)&&!index.books.some(b=>b.id===id))Android.deleteBook(id);
  }catch(e){/* Keep the private copy if the durable index cannot be read. */}
}
function rdImportDone(){
  const b=rdBook(rdLastAdded);if(!b)return rdImportPage();
  return topbar('已导入','home')+`<section class="rdPad rdImport"><div class="rdIntroArt">${ic('circle-check',35)}</div><h1>图书已上架</h1><p>《${rdEsc(b.title)}》已保存到本机，共 ${b.pageCount} 页。</p><button class="primary rdWide" onclick="rdOpen(rdLastAdded)">开始阅读</button><button class="secondary rdWide" onclick="go('home')">回到书架</button></section>`;
}
function rdImportProblem(){
  return topbar('导入提示','importBook')+`<section class="rdPad rdImport"><div class="rdIntroArt rdAmber">${ic(rdDuplicateId?'library':'file-warning',35)}</div><h1>${rdDuplicateId?'书架已有这本书':'导入未完成'}</h1><p>${rdEsc(rdIssue||'请重新选择文件。')}</p>${rdDuplicateId?`<button class="primary rdWide" onclick="rdOpen(rdDuplicateId)">打开书架中的图书</button>`:''}<button class="${rdDuplicateId?'secondary':'primary'} rdWide" onclick="rdStartImport();rdChooseFile()">重新选择文件</button></section>`;
}
function rdText(b,page){return b.id===rdSampleBook.id?rdSamplePages[page].join('\n'):b.parts?b.parts[page]:String(Android.readPage(b.id,page)||'');}
function rdSkin(theme){return theme==='dark'?'rdDark':theme==='mist'?'rdMist':'rdPaper';}
function rdLeave(id){if(id==='home')rdActiveHit=null;go(id);}

// The native index is a stable address into the book. CSS columns lay those
// characters into screens without splitting lines, regardless of the font size.
let rdLayout=null;
function rdBlock(b,page){
  const section=rdSection(b,page);
  const first=section.start+Math.floor((page-section.start)/24)*24;
  return {first,end:Math.min(first+24,b.chapters[section.index+1]?.start??b.pageCount),section};
}
function rdStoredHtml(b,first,end,section){
  const html=[],paragraph=[];
  function flush(){if(paragraph.length){html.push('<p>'+paragraph.join('')+'</p>');paragraph.length=0;}}
  for(let page=first;page<end;page++){
    let text='';
    try{text=rdText(b,page);}catch(_){}
    const heading=rdChapterHeading(b,section,page,text);
    if(heading){flush();html.push('<div data-part="'+page+'">'+heading+'</div>');}
    if(b.id===rdSampleBook.id||b.parts)flush();
    let rawOffset=0;
    const highlight=rdActiveHit?.book===b.id && rdActiveHit.spans.find(span=>span.page===page);
    const lines=(text||'此页无法读取。请重新导入原文件。').split('\n');
    for(let i=0;i<lines.length;i++){
      if(i)flush();
      const line=lines[i],lo=Math.max(0,(highlight?.from??0)-rawOffset),hi=Math.min(line.length,(highlight?.to??0)-rawOffset);
      if(line){
        const marked=lo<hi?rdEsc(line.slice(0,lo))+'<mark class="rdSearchHit">'+rdEsc(line.slice(lo,hi))+'</mark>'+rdEsc(line.slice(hi)):rdEsc(line);
        paragraph.push('<span data-part="'+page+'">'+marked+'</span>');
      }
      rawOffset+=line.length+1;
    }
  }
  flush();return html.join('');
}
function rdLowerBound(end,test){
  let lo=0,hi=end;
  while(lo<hi){const mid=lo+Math.floor((hi-lo)/2);if(test(mid))hi=mid;else lo=mid+1;}
  return lo;
}
function rdIndexText(flow){
  const runs=[],parts=new Map();
  const walk=document.createTreeWalker(flow,NodeFilter.SHOW_TEXT);
  let total=0,node;
  while((node=walk.nextNode())){
    if(!node.length)continue;
    const page=Number(node.parentElement.closest('[data-part]')?.dataset.part||0);
    if(!parts.has(page))parts.set(page,total);
    runs.push({node,page,start:total,end:total+node.length});total+=node.length;
  }
  const range=document.createRange();
  function runAt(i){return runs[rdLowerBound(runs.length,n=>runs[n].end>i)];}
  function rect(i){
    const run=runAt(i);
    range.setStart(run.node,i-run.start);range.setEnd(run.node,i-run.start+1);
    return range.getBoundingClientRect();
  }
  function address(i){
    const page=runAt(i)?.page||0;
    return {page,anchor:i-(parts.get(page)||0)};
  }
  function span(start,end){
    const a=runAt(start),b=runAt(end-1);
    const result=document.createRange();
    result.setStart(a.node,start-a.start);result.setEnd(b.node,end-b.start);
    return result;
  }
  return {total,parts,rect,address,span};
}
function rdLegacyAnchor(layout,pos){
  // Older versions saved vertical pixels within an indexed segment. Measure
  // that segment once at the current width to migrate it to a character anchor.
  if(!pos.offset || !layout.index.parts.has(pos.page))return pos.anchor||0;
  const block=layout.flow.cloneNode(false);
  block.classList.add('rdLegacyMeasure');
  block.innerHTML=rdStoredHtml(rdCurrentBook(),pos.page,pos.page+1,rdSection(rdCurrentBook(),pos.page));
  layout.window.appendChild(block);
  try{
    const index=rdIndexText(block),top=block.getBoundingClientRect().top;
    return Math.max(0,Math.min(index.total-1,rdLowerBound(index.total,i=>index.rect(i).bottom-top>pos.offset)));
  }finally{block.remove();}
}
function rdColumnAt(layout,i){
  const {flow,index,width}=layout;
  if(!index.total)return 0;
  const box=index.rect(Math.max(0,Math.min(index.total-1,i)));
  return Math.max(0,Math.floor((box.left+box.width/2-flow.getBoundingClientRect().left)/width));
}
function rdPlace(layout,column){
  layout.column=Math.max(0,Math.min(layout.count-1,column));
  rdPaintColumn(layout.body,layout.flow,layout.width,layout.column);
}
function rdPaintColumn(body,flow,width,column){
  // The sheet behind a turning page and the current one must agree on the chapter art.
  body.classList.toggle('rdOpening',column===0 && body.dataset.book===rdSampleBook.id && !!flow.querySelector('h1'));
  flow.style.transform='translateX('+(-width*column)+'px)';
}
function rdFirstCharacter(layout){
  return rdLowerBound(layout.index.total,i=>rdColumnAt(layout,i)>=layout.column);
}
function rdSaveScreen(layout,focus){
  if(!layout.width || !layout.index.total)return;
  const opening=focus!==undefined;
  if(!opening){layout.interacted=true;focus=rdFirstCharacter(layout);}
  const i=Math.max(0,Math.min(layout.index.total-1,focus));
  layout.focus=i;
  const lastColumn=layout.column===layout.count-1;
  if(layout.preview){
    wrPreviewAnchor=i;
    if(wrPreviewBack!=='home')return;
    const book=wrBook(),chapter=wrChapter();
    if(!chapter)return;
    const part=book.chapters.indexOf(chapter);
    const progress=lastColumn && part===book.chapters.length-1?100:Math.min(99,Math.floor(100*(part+i/layout.index.total)/book.chapters.length));
    rdRemember('wr__'+book.id,rdStamp(layout,{chapter:chapter.id,anchor:i,progress},i),opening);
  }else{
    const book=rdCurrentBook(),position=layout.index.address(i);
    const start=layout.index.parts.get(position.page)??0;
    const end=layout.index.parts.get(position.page+1)??layout.index.total;
    position.progress=lastColumn && Number(layout.body.dataset.end)===book.pageCount?100:
      Math.min(99,Math.floor(100*(position.page+position.anchor/Math.max(1,end-start))/book.pageCount));
    rdRemember(book.id,rdStamp(layout,position,i),opening);
  }
}
function rdReflow(layout=rdLayout){
  if(!layout || layout!==rdLayout || !layout.body.isConnected)return;
  if(rdFold && (rdFold.width!==layout.body.clientWidth || rdFold.height!==layout.body.clientHeight))rdDropFold();
  layout.width=layout.window.getBoundingClientRect().width;
  if(!layout.width||!layout.window.clientHeight)return;
  layout.count=1+rdColumnAt(layout,layout.index.total-1);
  rdPlace(layout,rdColumnAt(layout,layout.focus));
  rdUpdatePager();
}
function rdMount(body,preview){
  const flow=body.querySelector('.rdColumns');
  const layout={body,flow,preview,window:flow.parentElement,index:rdIndexText(flow),column:0,count:1,focus:0};
  rdLayout=layout;
  if(preview){
    layout.focus=wrPreviewAnchor;
    if(wrPreviewBack!=='home' && wrChapter()){
      // Sync may replace the draft while the author listens to this snapshot.
      layout.draft={book:wrBook().id,chapter:wrChapter().id,body:wrChapter().body};
    }
    if(wrPreviewBack==='home'){
      const pos=rdState().positions['wr__'+wrBook().id];
      if(pos?.quote && pos.chapter===wrChapter()?.id && pos.anchor===wrPreviewAnchor){
        const anchor=rdQuoteIndex(layout.text ||= flow.textContent,pos);
        if(anchor>=0)layout.focus=anchor;
      }
    }
  }
  else{
    const book=rdCurrentBook(),pos=rdLocation(book);
    layout.focus=(layout.index.parts.get(pos.page)||0)+rdLegacyAnchor(layout,pos);
    const marks=rdState().marks[book.id]||[];
    let changed=false;const migrated=[];
    for(const mark of [rdState().positions[book.id],...marks]){
      if(!mark?.offset || !layout.index.parts.has(mark.page))continue;
      if(marks.includes(mark) && typeof rsMarkKey==='function'){mark.syncKey=rsMarkKey(mark);migrated.push(mark);}
      mark.anchor=rdLegacyAnchor(layout,mark);delete mark.offset;changed=true;
    }
    if(changed){window.rsMigrateMarks?.(book.id,migrated);rdSave();}
  }
  rdReflow(layout);
  rdSaveScreen(layout,layout.focus);
  if(!preview){rdUpdatePager();window.rdPaintNotes?.(layout);}
  if(typeof ResizeObserver!=='undefined'){
    layout.observer=new ResizeObserver(()=>rdReflow(layout));
    layout.observer.observe(layout.window);
  }
  document.fonts?.ready.then(()=>rdReflow(layout));
  rdBindSwipe(body);
}
function rdMarkOnScreen(mark){
  const l=rdLayout;
  if(!l || l.preview)return false;
  if(mark.quote && mark.edition!==l.body.dataset.book){
    const hit=rdQuoteIndex(l.text ||= l.flow.textContent,mark);
    return hit>=0 && rdColumnAt(l,hit)===l.column;
  }
  if(!l.index.parts.has(mark.page))return false;
  return rdColumnAt(l,l.index.parts.get(mark.page)+(mark.anchor||0))===l.column;
}
function rdUpdatePager(){
  const l=rdLayout;if(!l)return;
  const root=l.body.closest('.rdReading,.wrShelfReader,.wrDraftPreview');
  const pager=root?.querySelector('.rdPager,.wrPreviewFoot');
  if(!pager)return;
  const first=l.preview?wrBook().chapters.indexOf(wrChapter()):Number(l.body.dataset.first);
  const end=l.preview?first+1:Number(l.body.dataset.end);
  const total=l.preview?wrBook().chapters.length:rdCurrentBook().pageCount;
  pager.querySelector('[data-previous]').disabled=first<=0 && l.column===0;
  const last=end>=total && l.column===l.count-1,next=pager.querySelector('[data-next]');
  next.disabled=l.preview && last;
  if(!l.preview){
    const mark=root.querySelector('.rdReadHead button:last-child');
    const marked=(rdState().marks[rdCurrentBook().id]||[]).some(rdMarkOnScreen);
    mark.classList.toggle('rdMarked',marked);
    mark.setAttribute('aria-pressed',String(marked));
    const book=rdCurrentBook(),percent=rdPercent(book);
    root.querySelector('.rdFolio output').textContent=percent+'%';
    const progress=pager.querySelector('input');
    progress.value=percent;
    progress.style.setProperty('--rd-filled',percent+'%');
    progress.setAttribute('aria-valuetext',percent+'%');
    mark.setAttribute('aria-label',marked?'移除本页书签':'添加本页书签');mark.title=mark.getAttribute('aria-label');
    if(next.dataset.end!==String(last)){
      next.dataset.end=String(last);
      next.innerHTML=last?(rdReaderBack==='home'?'回书架'+ic('library',16):'返回'+ic('arrow-left',16)):'下一页'+ic('chevron-right',16);
    }
  }
  const section=l.preview?'第'+(first+1)+'章':rdCurrentBook().noChapters?'全文':'第'+(rdSection(rdCurrentBook(),first).index+1)+'章';
  let detail=(l.column+1)+' / '+l.count+' 屏';
  if(!l.preview){
    const {section:s}=rdBlock(rdCurrentBook(),first),chapterEnd=rdCurrentBook().chapters[s.index+1]?.start??total;
    if(first!==s.start || end!==chapterEnd)detail='全书 '+rdPercent(rdCurrentBook())+'%';
  }
  pager.querySelector('[data-location]').textContent=section+' · '+detail;
}
function rdTurnTarget(layout,direction){
  if(!layout?.width || (direction!==1 && direction!==-1) || (layout.preview && wrPreviewToc))return null;
  const column=layout.column+direction;
  if(column>=0 && column<layout.count)return {direction,column,within:true};
  const next=layout.preview?wrBook().chapters[wrBook().chapters.indexOf(wrChapter())+direction]:
    direction>0?Number(layout.body.dataset.end):Number(layout.body.dataset.first)-1;
  if(layout.preview?!next:next<0 || next>=rdCurrentBook().pageCount)return null;
  return {direction,column,within:false,next};
}
// This second face is only for painting. Mounting it must not move the live
// text columns, save an anchor or run the chapter navigation lifecycle.
function rdNextFace(layout,target,container){
  let face,column=target.column;
  if(target.within){
    // Import blocks and long manuscripts often span many screens. Reuse a
    // single visual copy throughout this layout instead of cloning it on each drag.
    face=layout.turnFace ||= layout.body.cloneNode(true);
  }else{
    face=layout.body.cloneNode(false);
    const frame=layout.window.cloneNode(false),flow=layout.flow.cloneNode(false);
    if(layout.preview){
      flow.innerHTML=wrPreviewColumns(wrBook(),target.next,wrPreviewBack==='home');
    }else{
      const book=rdCurrentBook(),{first,end,section}=rdBlock(book,target.next);
      face.dataset.first=first;face.dataset.end=end;
      flow.innerHTML=rdStoredHtml(book,first,end,section);
    }
    frame.appendChild(flow);face.appendChild(frame);
    column=0;
  }
  face.setAttribute('aria-hidden','true');face.setAttribute('inert','');
  container.appendChild(face);
  const flow=face.querySelector('.rdColumns');
  if(!target.within && target.direction<0){
    const index=rdIndexText(flow);
    column=rdColumnAt({flow,index,width:layout.width},index.total-1);
  }
  rdPaintColumn(face,flow,layout.width,column);
  return face;
}
function rdCommitTurn(layout,target){
  if(layout!==rdLayout || !layout.body.isConnected)return;
  // The listening panel and the normal footer have different heights.
  // Carry the first character of the destination across the reflow.
  const anchor=target.within && layout.body.closest('.wkListening')
    ? rdLowerBound(layout.index.total,i=>rdColumnAt(layout,i)>=target.column) : null;
  window.wkListenClose?.();
  if(target.within)rdPlace(layout,anchor===null?target.column:rdColumnAt(layout,anchor));
  else{
    if(layout.preview)wrPreviewChapter(target.next.id);
    else rdGoPage(target.next);
    if(!rdLayout)return;
    rdPlace(rdLayout,target.direction<0?rdLayout.count-1:0);
  }
  rdSaveScreen(rdLayout);rdUpdatePager();
  if(!layout.preview)acUsage('page_turn');
}
// Only the turn in progress owns a visual layer. Reading position changes at landing.
let rdFold=null;
function rdDropFold(){
  if(!rdFold)return;
  cancelAnimationFrame(rdFold.frame);
  rdFold.reveal.replaceChildren();
  rdFold.leaf.remove();
  rdFold=null;
}
function rdBeginFold(layout,target,fromRight,fromBottom){
  const stage=layout.body.parentElement;
  const leaf=document.createElement('div'),reveal=document.createElement('div'),canvas=document.createElement('canvas');
  const fold={layout,target,leaf,reveal,canvas,fromRight,fromBottom,width:stage.clientWidth,height:stage.clientHeight,
    x:0,y:0,frame:0,settling:false};
  if(!fold.width || !fold.height)return null;
  leaf.className='rdLeaf';leaf.setAttribute('aria-hidden','true');leaf.setAttribute('inert','');
  reveal.className='rdFoldReveal';leaf.append(reveal,canvas);stage.appendChild(leaf);
  rdFold=fold;
  rdPrepareFold(fold,stage);
  rdNextFace(layout,target,reveal);
  return fold;
}
function rdPaintDrag(fold,x,y){
  fold.x=x;fold.y=y;
  if(!fold.frame)fold.frame=requestAnimationFrame(()=>{
    fold.frame=0;
    if(rdFold===fold)rdDrawFold(fold,fold.x,fold.y);
  });
}
function rdSettleFold(fold,commit,velocity=0){
  if(rdFold!==fold || fold.settling)return;
  fold.settling=true;
  cancelAnimationFrame(fold.frame);
  const startX=fold.x,startY=fold.y,endX=commit?2*fold.width+2:0;
  const distance=endX-startX;
  const duration=commit?250+90*Math.abs(distance)/(2*fold.width):150+65*Math.min(1,startX/fold.width);
  const tangent=distance?Math.max(0,Math.min(2.4,velocity*duration/distance)):0;
  const arch=commit?Math.min(.2*fold.height,.24*fold.width)*Math.min(1,Math.abs(distance)/fold.width):0;
  const start=performance.now();
  function frame(now){
    if(rdFold!==fold || rdLayout!==fold.layout)return;
    const time=Math.min(1,Math.max(0,(now-start)/duration)),rest=1-time;
    const eased=time*time*(3-2*time)+tangent*time*rest*rest;
    rdDrawFold(fold,startX+distance*eased,startY*(1-eased)+arch*Math.sin(Math.PI*eased));
    if(time<1){fold.frame=requestAnimationFrame(frame);return;}
    rdDropFold();
    if(commit)rdCommitTurn(fold.layout,fold.target);
  }
  fold.frame=requestAnimationFrame(frame);
}
function rdMotionEnabled(){
  return rdState().motion!=='instant' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
function rdTurn(direction){
  const layout=rdLayout;
  if(rdFold || !layout)return;
  const target=rdTurnTarget(layout,direction);
  if(!target)return;
  if(rdMotionEnabled()){
    const fold=rdBeginFold(layout,target,direction>0,true);
    if(fold){rdSettleFold(fold,true);return;}
  }
  rdCommitTurn(layout,target);
}
function rdBindSwipe(body){
  let start=null;
  const options={passive:true};
  function cancel(){
    if(start?.fold===rdFold && rdFold)rdSettleFold(rdFold,false);
    start=null;
  }
  body.addEventListener('touchstart',event=>{
    cancel();
    if(rdFold || event.touches.length!==1 || event.target.closest('button,input,textarea,a') ||
       window.getSelection()?.isCollapsed===false)return;
    const p=event.touches[0],layout=rdLayout;
    start={id:p.identifier,x:p.clientX,y:p.clientY,time:event.timeStamp,lastTime:event.timeStamp,lastPull:0,velocity:0};
    if(layout?.body!==body)return;
    const bounds=body.getBoundingClientRect(),x=p.clientX-bounds.left,y=p.clientY-bounds.top;
    const fromRight=x>bounds.width/2,fromBottom=y>bounds.height/2;
    const edgeX=fromRight?bounds.width-x:x,edgeY=fromBottom?bounds.height-y:y;
    if(edgeX<=Math.min(80,bounds.width*.24) && edgeY<=Math.min(128,bounds.height*.23)){
      start.corner={fromRight,fromBottom,edgeX,edgeY};
    }
  },options);
  function moveCorner(p,time){
    const {corner}=start,dx=(start.x-p.clientX)*(corner.fromRight?1:-1);
    const dy=(p.clientY-start.y)*(corner.fromBottom?-1:1);
    const elapsed=time-start.lastTime;
    if(elapsed>0){
      start.velocity=(dx-start.lastPull)/Math.max(12,elapsed);
      start.lastTime=time;start.lastPull=dx;
    }
    if(!start.engaged){
      if(Math.abs(dy)>12 && Math.abs(dy)>2*Math.max(0,dx)){cancel();return;}
      if(dx<8)return;
      const target=rdTurnTarget(rdLayout,corner.fromRight?1:-1);
      if(!target){cancel();return;}
      start.engaged=true;
      if(!rdMotionEnabled())return;
      start.fold=rdBeginFold(rdLayout,target,corner.fromRight,corner.fromBottom);
    }
    const fold=start.fold;
    if(!fold || rdFold!==fold)return;
    const pull=Math.max(0,dx),grip=Math.min(1,pull/50);
    rdPaintDrag(fold,pull+corner.edgeX*grip,
      Math.max(0,Math.min(fold.height*.5,pull*2,dy+corner.edgeY*grip+Math.min(26,pull*.14))));
  }
  body.addEventListener('touchmove',event=>{
    if(!start)return;
    const p=event.touches[0];
    if(event.touches.length!==1 || p.identifier!==start.id || window.getSelection()?.isCollapsed===false){cancel();return;}
    if(start.corner){moveCorner(p,event.timeStamp);return;}
    const dx=p.clientX-start.x,dy=p.clientY-start.y;
    if(Math.abs(dy)>12 && Math.abs(dy)>Math.abs(dx))cancel();
  },options);
  body.addEventListener('touchcancel',cancel,options);
  body.addEventListener('touchend',event=>{
    if(!start)return;
    const origin=start,p=event.changedTouches[0];start=null;
    if(event.touches.length || !p || p.identifier!==origin.id || window.getSelection()?.isCollapsed===false){
      if(origin.fold)rdSettleFold(origin.fold,false);
      return;
    }
    const dx=p.clientX-origin.x,dy=p.clientY-origin.y;
    if(origin.fold || origin.engaged){
      const inward=dx*(origin.corner.fromRight?-1:1);
      const velocity=event.timeStamp-origin.lastTime>90?0:origin.velocity;
      const commit=(inward>=Math.min(140,body.clientWidth*.29) && velocity>-.4) ||
        (inward>=40 && velocity>.4) || inward>=body.clientWidth*.6;
      if(origin.fold)rdSettleFold(origin.fold,commit,velocity);
      else if(commit)rdTurn(origin.corner.fromRight?1:-1);
    }else if(Math.abs(dx)>=Math.max(36,Math.min(64,body.clientWidth*.13)) && Math.abs(dx)>1.4*Math.abs(dy)){
      rdTurn(dx<0?1:-1);
    }
  },options);
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)rdDropFold();});

// A keyboard or accessibility service can reveal the same tools without tapping text.
function rdToolsButton(){
  return '<button type="button" class="rdToolsToggle" onclick="rdToggleTools()">阅读工具</button>';
}
function rdSyncTools(frame){
  frame.classList.toggle('rdToolsHidden',!rdToolsShown);
  frame.querySelector('.rdToolsToggle').setAttribute('aria-expanded',String(rdToolsShown));
  Android.setReadingImmersive?.(!rdToolsShown);
}
function rdToggleTools(){
  const frame=document.querySelector('.rdFocusReader');
  if(!frame)return;
  rdToolsShown=!rdToolsShown;
  if(!rdToolsShown && frame.classList.contains('wrShelfReader') && wrPreviewToc){
    wrTogglePreviewToc();
    return;
  }
  rdSyncTools(frame);
  rdReflow();
}

function rdBindToolsTap(body){
  let down=null,allowClick=false;
  body.addEventListener('pointerdown',event=>{
    allowClick=false;
    down=event.isPrimary && event.button===0 && !event.target.closest('button,a,input') &&
      window.getSelection()?.isCollapsed!==false ? {id:event.pointerId,x:event.clientX,y:event.clientY,time:event.timeStamp,top:body.scrollTop}:null;
  });
  body.addEventListener('pointermove',event=>{
    if(down && Math.hypot(event.clientX-down.x,event.clientY-down.y)>10)down=null;
  });
  body.addEventListener('pointercancel',()=>{down=null;allowClick=false;});
  body.addEventListener('pointerup',event=>{
    allowClick=down && down.id===event.pointerId && event.timeStamp-down.time<500 &&
      Math.hypot(event.clientX-down.x,event.clientY-down.y)<=10 && Math.abs(body.scrollTop-down.top)<=2;
    down=null;
  });
  body.addEventListener('click',event=>{
    if((allowClick || event.detail===0) && !event.target.closest('button,a,input') &&
       window.getSelection()?.isCollapsed!==false && !body.parentElement.querySelector('.rdLeaf'))rdToggleTools();
    allowClick=false;
  });
}

function rdChapterHeading(b,section,page,content){
  if(b.noChapters || page!==section.start)return '';
  // The EPUB's TOC may join several lines of title text that are already on the page.
  const compact=value=>value.replace(/\s+/g,'');
  const title=compact(section.title);
  if(!title || compact(content).startsWith(title))return '';
  // Decorative numbering stays outside the text index used by marks, search and speech.
  const ordinal=b.kind==='样书'?` data-ordinal="第${rdNumber(section.index)}章"`:'';
  return `<h1${ordinal}>${rdEsc(section.title)}</h1>`;
}
function rdGoPage(page,action,anchor=0){
  const b=rdCurrentBook(),previous=rdLocation(b).page;
  if(!Number.isInteger(page)||page<0||page>=b.pageCount)return;
  rdState().positions[b.id]={page,anchor};
  rdNotice='';rdSave();go(rdReaderId());
  if(action==='toc_jump' || (action==='page_turn' && previous!==page))acUsage(action);
}
function rdBack(id=rdCurrentRoute){
  if(id==='noteEdit'){window.rdNoteBack?.();return true;}
  if(id!=='reader'&&id!=='nightReader')return false;
  rdActiveHit=null;
  if(rdReaderBack==='notebook')window.rdReturnNotebook?.();
  else rdLeave(rdReaderBack);
  return true;
}
function rdWriteMarks(id,next,removed,added){
  const state=rdState(),previous=state.marks[id]||[];
  state.marks[id]=next;
  const undo=window.rsMarkEdits?.(id,removed,added);
  if(!rdSave()){
    state.marks[id]=previous;undo?.();
    return false;
  }
  acUsage(removed.length?'bookmark_remove':'bookmark_add');return true;
}
function rdToggleMark(){
  const b=rdCurrentBook(),p=rdLocation(b),s=rdState(),marks=s.marks[b.id]||[];
  const match=m=>rdLayout?rdMarkOnScreen(m):m.page===p.page && (m.anchor||0)===p.anchor;
  const found=marks.some(match);
  const location=rdLayout?rdLayout.index.address(rdFirstCharacter(rdLayout)):p;
  if(rdLayout && !found){
    const at=rdFirstCharacter(rdLayout);
    rdStamp(rdLayout,location,at);
    const heading=rdLayout.flow.querySelector('h1');
    const start=at===0&&heading?heading.textContent.length:at;
    location.excerpt=Array.from(rdLayout.flow.textContent.slice(start,start+56)).slice(0,28).join('');
  }
  const removed=found?marks.filter(match):[],added=found?[]:[location];
  const saved=rdWriteMarks(b.id,found?marks.filter(m=>!match(m)):[location,...marks],removed,added);
  if(saved)rdNotice='';
  go(rdReaderId());
  const label=saved && document.querySelector('.rdReading .rdPager label');
  if(label){
    // Keep line breaks and page position stable during the short confirmation.
    const status=document.createElement('span');
    status.className='rdMarkStatus';
    status.setAttribute('role','status');
    status.textContent=found?'已移除本页书签':'已添加本页书签';
    label.appendChild(status);
    setTimeout(()=>status.remove(),2100);
  }
}
function rdReader(){
  const b=rdCurrentBook(),s=rdState(),p=rdLocation(b),{first,end,section}=rdBlock(b,p.page);
  if(!s.positions[b.id]){s.positions[b.id]=p;rdSave();}
  const marked=(s.marks[b.id]||[]).some(m=>m.page===p.page);
  return `<div class="rdReading rdFocusReader ${rdSkin(s.theme)}">${rdToolsButton()}
    <div class="rdReadHead">
      ${rdIco('chevron-left',rdReaderBack==='home'?'回到书架':'返回','rdBack()')}
      <div><strong>${rdEsc(b.title)}</strong><small>${rdEsc(section.title)}</small></div>
      ${rdIco('search','书内查找','rdStartSearch()')}
      ${rdIco('bookmark',marked?'移除本页书签':'添加本页书签','rdToggleMark()',marked?'rdMarked':'')}
    </div>
    <div class="rdPageStage">
      <div class="rdReadBody" data-book="${rdEsc(b.id)}" data-first="${first}" data-end="${end}">
        <div class="rdPageWindow"><article class="rdColumns rdTextBody ${s.face==='sans'?'rdSans':''}" style="font-size:${s.size}px;line-height:${s.leading}">${rdStoredHtml(b,first,end,section)}</article></div>
      </div>
    </div>
    <div class="rdFolio"><span>${rdEsc(b.title)}</span><i></i><output></output></div>
    <button type="button" class="rdQuoteButton" hidden onpointerdown="event.preventDefault()" onclick="rdQuoteSelection()">${ic('notebook-pen',18)}摘录选段</button>
    <div class="rdReadFoot">
      ${rdNotice?`<div class="rdMessage" role="status">${rdEsc(rdNotice)}</div>`:''}
      ${rdHitBar()}
      <div class="rdPager">
        <button data-previous ${p.page===0?'disabled':''} onclick="rdTurn(-1)">${ic('chevron-left',16)}上一页</button>
        <label><span data-location>${p.page+1} / ${b.pageCount} 页</span>
          <input aria-label="全书阅读进度" type="range" min="0" max="100" value="${rdPercent(b)}" oninput="rdPreviewSeek(this)" onchange="rdSeekBook(Number(this.value))">
        </label>
        <button data-next onclick="this.dataset.end==='true'?rdBack():rdTurn(1)">下一页${ic('chevron-right',16)}</button>
      </div>
      <div class="rdReadActions">
        <button onclick="rdLeave('toc')">${ic('list',22)}目录</button>
        <button onclick="rdLeave('bookmarks')">${ic('book-marked',22)}书签</button>
        <button onclick="wkListenOpen()" class="rdAudio">${ic('listen',22)}听书</button>
        <button onclick="rdNotebook()">${ic('notebook-pen',22)}摘录</button>
        <button onclick="rdLeave('readSettings')" aria-label="阅读设置">${ic('settings-2',22)}排版</button>
      </div>
    </div>
  </div>`;
}
function rdPreviewSeek(input){
  const b=rdCurrentBook(),value=Number(input.value);
  const page=Math.min(b.pageCount-1,Math.floor(value*b.pageCount/100));
  input.style.setProperty('--rd-filled',value+'%');
  input.setAttribute('aria-valuetext',value+'%');
  input.previousElementSibling.textContent=value+'% · '+rdSection(b,page).title;
}
function rdSeekBook(percent){
  const b=rdCurrentBook(),offset=percent*b.pageCount/100,page=Math.min(b.pageCount-1,Math.floor(offset));
  let text='';try{text=rdText(b,page);}catch(_){}
  const section=rdSection(b,page),heading=rdChapterHeading(b,section,page,text)?section.title.length:0;
  const length=text.replace(/\n/g,'').length+heading;
  rdActiveHit=null;
  rdGoPage(page,'toc_jump',Math.max(0,Math.min(length-1,Math.floor((offset-page)*length))));
}
function rdPanel(title,back,body,tools=''){
  return `<section class="rdPanel ${rdSkin(rdState().theme)}">${topbar(title,back,tools)}<main class="rdPad">${body}</main></section>`;
}
function rdBookStrip(b){
  return `<div class="rdTocBook">${rdCover(b)}
    <div><h2>${rdEsc(b.title)}</h2>
      <p>${rdEsc(b.author||'佚名')} · ${b.noChapters?'全文阅读':b.chapters.length+' 章'}</p>
      <b>已读 ${rdPercent(b)}%</b>
    </div>
  </div>`;
}
function rdToc(){
  const b=rdCurrentBook();
  return rdPanel('目录',rdReaderId(),rdBookStrip(b)+
    (b.chapters.length>1?`<div class="rdContentsTools">
       <label class="rdPanelQuery">${ic('filter',17)}<input type="search" placeholder="筛选章节" aria-label="筛选章节" oninput="rdFilterChapters()"></label>
       <button type="button" onclick="rdLocateChapter()">当前章</button>
       <button type="button" onclick="rdFilterChapters(true)" aria-pressed="false" id="rdReverse">${ic('arrow-up-down',15)}倒序</button>
     </div>`:'')+
     `<div class="rdTocList">${rdTocRows()}</div>`,rdIco('search','书内查找',"rdStartSearch('toc')"));
}
function rdTocRows(query='',reverse=false){
  const b=rdCurrentBook(),active=rdSection(b,rdLocation(b).page);
  const items=b.chapters.length?b.chapters:[{title:'全文',start:0}];
  const rows=[];
  items.forEach((c,i)=>{
    if(query && !(c.title+' '+(i+1)).toLocaleLowerCase().includes(query))return;
    rows.push(`<button class="${active.index===i?'on':''}" ${active.index===i?'aria-current="location"':''}
       onclick="rdActiveHit=null;rdGoPage(${c.start},'toc_jump')"><small>${b.noChapters?'正文':String(i+1).padStart(2,'0')}</small>
       <strong>${rdEsc(c.title)}</strong>${active.index===i?'<em>正在读</em>':ic('chevron-right',16)}</button>`);
  });
  return (reverse?rows.reverse():rows).join('') || '<p class="rdPanelHint">没有找到该章节，请换个关键词。</p>';
}
function rdFilterChapters(flip=false){
  const label=document.getElementById('rdReverse'),field=document.querySelector('.rdContentsTools input');
  const reverse=(label.getAttribute('aria-pressed')==='true')!==flip;
  label.setAttribute('aria-pressed',String(reverse));
  label.innerHTML=ic('arrow-up-down',15)+(reverse?'正序':'倒序');
  document.querySelector('.rdTocList').innerHTML=rdTocRows(field.value.trim().toLocaleLowerCase(),reverse);
}
function rdLocateChapter(){
  document.querySelector('.rdContentsTools input').value='';
  rdFilterChapters();
  const row=document.querySelector('.rdTocList .on');
  row?.scrollIntoView({block:'center'});
  row?.focus({preventScroll:true});
}
function rdJumpMark(i){
  const b=rdCurrentBook(),mark=(rdState().marks[b.id]||[])[i];if(!mark)return;
  rdWithLocation(b,mark,position=>{
    Object.assign(mark,position);rdActiveHit=null;
    rdState().positions[b.id]={page:position.page,anchor:position.anchor||0,offset:position.offset||0};
    rdNotice='';rdSave();go(rdReaderId());acUsage('bookmark_jump');
  });
}
function rdBookmarks(){
  const b=rdCurrentBook(),marks=rdState().marks[b.id]||[];
  return rdPanel('书签',rdReaderId(),rdBookStrip(b)+
    (marks.length?`<h2 class="rdSubhead">${marks.length} 枚书签</h2>
      ${marks.map((m,i)=>`<div class="rdBookmarkLine">
          <button onclick="rdJumpMark(${i})">
            <b>${ic('bookmark',16)}${rdEsc(rdSection(b,m.page).title)}</b>
            <span>${rdEsc(m.excerpt||('第 '+(m.page+1)+' 页'))}</span>
          </button>
          ${rdIco('trash-2','移除第 '+(i+1)+' 枚书签','rdRemoveMark('+i+',this)')}
        </div>`).join('')}`:
      `<div class="rdBlank">${ic('bookmark',32)}<h2>还没有书签</h2><p>点书页右上角的书签，标记想再读的位置。</p>
        <button class="secondary rdWide" onclick="rdToggleMark()">标记当前页</button></div>`));
}
function rdRemoveMark(index,button){
  const id=rdCurrentBook().id,marks=rdState().marks[id]||[],mark=marks[index];
  if(!mark)return;
  if(!button.dataset.confirm){
    button.dataset.confirm='true';
    button.textContent='确认移除';
    button.setAttribute('aria-label','确认移除书签');
    button.onblur=()=>{
      delete button.dataset.confirm;
      button.innerHTML=ic('trash-2');
      button.setAttribute('aria-label','移除第 '+(index+1)+' 枚书签');
    };
    return;
  }
  if(rdWriteMarks(id,marks.filter(m=>m!==mark),[mark],[]))go('bookmarks');
  else button.textContent='保存失败，请重试';
}
let rdWorkScreen=null;
function rdOpenWorkMarks(){
  const layout=rdLayout,chapter=wrChapter();
  if(!layout?.preview || wrPreviewBack!=='home' || !chapter)return;
  const anchor=rdFirstCharacter(layout);
  const end=rdLowerBound(layout.index.total,i=>rdColumnAt(layout,i)>layout.column);
  rdWorkScreen=rdStamp(layout,{book:'wr__'+wrBook().id,chapter:chapter.id,anchor,end,excerpt:layout.flow.textContent.slice(anchor,anchor+28)},anchor);
  rdWorkScreen.text=layout.text;
  go('workBookmarks');
}
function rdWorkMarkHere(mark){
  if(mark.chapter!==rdWorkScreen.chapter)return false;
  const match=rdQuoteIndex(rdWorkScreen.text,mark),anchor=match<0?mark.anchor:match;
  return anchor>=rdWorkScreen.anchor && anchor<rdWorkScreen.end;
}
function rdToggleWorkMark(){
  if(!rdWorkScreen || rdWorkScreen.book!=='wr__'+wrBook()?.id)return;
  const {book,chapter,anchor,excerpt}=rdWorkScreen,marks=rdState().marks[book]||[],found=marks.filter(rdWorkMarkHere);
  const item={chapter,anchor,excerpt,edition:book,quote:rdWorkScreen.quote,pivot:rdWorkScreen.pivot};
  rdWriteMarks(book,found.length?marks.filter(mark=>!rdWorkMarkHere(mark)):[item,...marks],found,found.length?[]:[item]);
  go('workBookmarks');
}
function rdOpenWorkMark(index){
  const mark=(rdState().marks[rdWorkScreen?.book]||[])[index];
  if(!wrBook()?.chapters.some(chapter=>chapter.id===mark?.chapter))return;
  wrChapterId=mark.chapter;wrPreviewAnchor=mark.anchor;wrPreviewToc=false;
  rdState().positions[rdWorkScreen.book]={...mark};
  go('preview');acUsage('bookmark_jump');
}
function rdWorkBookmarks(){
  const book=wrBook(),marks=rdState().marks['wr__'+book?.id]||[];
  if(!book || rdWorkScreen?.book!=='wr__'+book.id)return rdHome();
  const button=marks.some(rdWorkMarkHere)?'移除本页书签':'标记当前页';
  const rows=marks.map((mark,i)=>{
    const chapter=book.chapters.find(c=>c.id===mark.chapter);
    return chapter?rdChoice('bookmark',chapter.title,mark.excerpt||'章节书签','rdOpenWorkMark('+i+')'):'';
  }).join('');
  return rdPanel('作品书签','preview','<h2 class="rdSubhead">《'+rdEsc(book.title)+'》的书签</h2>'+
    '<button class="secondary rdWide" onclick="rdToggleWorkMark()">'+button+'</button><div class="rdList">'+
    (rows||'<p class="rdPanelHint">还没有书签。</p>')+'</div>');
}
function rdSettings(){
  if(rdCurrentRoute!=='readSettings'){
    rdSettingsFromProfile=rdCurrentRoute==='me';
    rdNotice='';
  }
  const back=rdSettingsFromProfile?'me':rdReaderId();
  const s=rdState(),tones={paper:'纸白',mist:'薄荷',dark:'夜间'};
  function choices(key,values,labels,active){
    return `<div class="rdSeg">${values.map((v,i)=>`<button class="${active===v?'on':''}" aria-pressed="${active===v}" onclick="rdSettingChange(this,'${key}',${rdEsc(JSON.stringify(v))})">${labels[i]}</button>`).join('')}</div>`;
  }
  return rdPanel('阅读设置',back,`
    <div class="rdSettingSample ${rdSkin(s.theme)}">
      <span>${ic('book-open',16)}正文预览</span>
      <p class="${s.face==='sans'?'rdSans':''}" style="font-size:${s.size}px;line-height:${s.leading}">我给山下的朋友写信，说这几天过得很慢，慢到足够记住一阵风经过的方向。</p>
    </div>
    <p class="rdPanelHint" role="status">${rdEsc(rdNotice)}</p>
    <section class="rdSetting"><h2>阅读底色</h2>
      <div class="rdSwatches">${Object.keys(tones).map(k=>`<button class="${s.theme===k?'on':''}" onclick="rdSettingChange(this,'theme','${k}')" aria-pressed="${s.theme===k}"><i class="${rdSkin(k)}">${s.theme===k?ic('check',16):''}</i>${tones[k]}</button>`).join('')}</div>
    </section>
    <section class="rdSetting"><h2>文字大小 <small>${s.size} px</small></h2>
      ${choices('size',[16,19,22,25,28],[16,19,22,25,28],s.size)}
    </section>
    <section class="rdSetting"><h2>正文字体</h2>${choices('face',['serif','sans'],['宋体','黑体'],s.face||'serif')}</section>
    <section class="rdSetting"><h2>行距</h2>${choices('leading',[1.6,1.9,2.2],['紧凑','标准','宽松'],s.leading)}</section>
    <section class="rdSetting"><h2>翻页方式</h2>${choices('motion',['fold','instant'],['仿真翻页','无动画'],s.motion||'fold')}</section>
    <button class="primary rdWide" onclick="go('${back}')">${rdSettingsFromProfile?'完成':'返回阅读'}</button>`);
}
function rdSettingChange(button,key,value){
  const panel=button.closest('.rdPad'),scroll=panel.scrollTop;
  const i=Array.from(panel.querySelectorAll('button')).indexOf(button);
  rdNotice='';
  rdSet(key,value,'readSettings');
  const next=document.querySelector('.rdPanel .rdPad');
  next.scrollTop=scroll;
  next.querySelectorAll('button')[i]?.focus({preventScroll:true});
  if(rdNotice)next.querySelector('[role=status]').scrollIntoView({block:'center'});
}
function rdStartSearch(back=rdReaderId()){
  rdSearchBack=back;
  go('bookSearch');
  document.querySelector('.rdPanelQuery input')?.focus();
}
function rdHitBar(){
  const hit=rdActiveHit;
  if(!hit||hit.book!==rdCurrentBook().id)return '';
  const more=rdSearchPage<rdCurrentBook().pageCount;
  return `<div class="rdHitBar">
    <button onclick="rdStartSearch()" aria-label="查看匹配列表">${ic('search',16)}<span>${rdEsc(rdNeedle)}</span></button>
    <span>${hit.index+1} / ${rdResults.length}${more?'+':''}</span>
    <button aria-label="上一处匹配" onclick="rdJumpHit(${hit.index-1})" ${hit.index?'':'disabled'}>${ic('arrow-up',18)}</button>
    <button aria-label="下一处匹配" onclick="rdNextHit()" ${more||hit.index+1<rdResults.length?'':'disabled'}>${ic('arrow-down',18)}</button>
    <button aria-label="结束查找" onclick="rdActiveHit=null;go(rdReaderId())">${ic('listenClose',18)}</button>
  </div>`;
}
async function rdNextHit(){
  const index=rdActiveHit.index+1;
  if(index===rdResults.length){
    rdSearchBack=rdReaderId();
    go('bookSearch');
    await rdFind(rdNeedle,true);
    if(rdCurrentRoute!=='bookSearch' || rdActiveHit?.index!==index-1)return;
    if(!rdResults[index]){
      document.getElementById('rdSearchStatus').textContent='已到最后一处匹配。';
      return;
    }
  }
  rdJumpHit(index);
}
function rdJumpHit(index){
  const hit=rdResults[index],book=rdCurrentBook();
  if(!hit || rdSearchBook!==book.id)return;
  rdToolsShown=true;
  rdActiveHit={...hit,index,book:book.id};
  const text=rdText(book,hit.page),section=rdSection(book,hit.page);
  const heading=rdChapterHeading(book,section,hit.page,text)?section.title.length:0;
  rdGoPage(hit.page,undefined,heading+text.slice(0,hit.spans[0].from).replace(/\n/g,'').length);
}
function rdSearchRows(){
  return rdResults.map((r,i)=>`<button class="rdResultRow" onclick="rdJumpHit(${i})">
    <b>${rdEsc(rdSection(rdCurrentBook(),r.page).title)}</b>
    <span>${rdEsc(r.before)}<mark>${rdEsc(r.matched)}</mark>${rdEsc(r.after)}</span>
    ${ic('chevron-right',16)}</button>`).join('');
}
function rdMoreButton(){
  return rdNeedle && rdSearchPage<rdCurrentBook().pageCount?'<button class="secondary rdWide" onclick="rdFind(rdNeedle,true)">继续查找</button>':'';
}
function rdSearchBookPage(){
  const b=rdCurrentBook();
  if(rdSearchBook!==b.id){rdSearchBook=b.id;rdResults=[];rdNeedle='';rdSearchPage=rdSearchOffset=0;}
  return rdPanel('书内查找',rdSearchBack,`<form class="rdPanelQuery" onsubmit="event.preventDefault();rdFind(this.query.value)">
      ${ic('search',18)}<input name="query" maxlength="120" value="${rdEsc(rdNeedle)}" type="search" aria-label="查找正文" placeholder="搜索本书正文"><button class="rdTextBtn">查找</button>
    </form>
    <p id="rdSearchStatus" class="rdPanelHint" role="status">${rdNeedle?'已找到 '+rdResults.length+' 处匹配':'搜索范围为《'+rdEsc(b.title)+'》全文。'}</p>
    <div id="rdSearchResults">${rdSearchRows()}</div><div id="rdSearchMore">${rdMoreButton()}</div>`);
}
async function rdFind(value,more=false){
  const q=value.trim().slice(0,120),b=rdCurrentBook(),turn=++rdSearchTurn,result=document.getElementById('rdSearchResults'),status=document.getElementById('rdSearchStatus'),next=document.getElementById('rdSearchMore');
  if(!result||!status||!next)return;
  if(!more){rdNeedle=q;rdSearchPage=rdSearchOffset=0;rdResults=[];rdActiveHit=null;result.innerHTML='';}
  next.innerHTML='';if(!q){status.textContent='请输入要查找的文字。';return;}
  const max=rdResults.length+30;status.textContent='正在查找…';
  const escaped=Array.from(q,c=>'\\^$.*+?()[]{}|'.includes(c)?'\\'+c:c).join('');
  const expression=new RegExp(escaped,'giu'),cache=new Map();
  function read(page){
    if(!cache.has(page)){try{cache.set(page,rdText(b,page));}catch(_){cache.set(page,'');}}
    return cache.get(page);
  }
  while(rdSearchPage<b.pageCount && rdResults.length<max){
    if(turn!==rdSearchTurn||!status.isConnected)return;
    const p=rdSearchPage,first=read(p),parts=[{page:p,start:0,end:first.length}];
    let text=first;
    const section=rdSection(b,p),end=b.chapters[section.index+1]?.start??b.pageCount;
    for(let n=p+1;first.length && n<end && text.length-first.length<q.length-1;n++){
      if(b.id===rdSampleBook.id||b.parts)text+='\n';
      const start=text.length;
      text+=read(n).slice(0,q.length-1);
      parts.push({page:n,start,end:text.length});
    }
    expression.lastIndex=rdSearchOffset;
    let match;
    while(rdResults.length<max && (match=expression.exec(text)) && match.index<first.length){
      const start=match.index,end=start+match[0].length;
      const spans=parts.filter(part=>start<part.end && end>part.start).map(part=>({
        page:part.page,from:Math.max(0,start-part.start),to:Math.min(part.end,end)-part.start
      }));
      rdResults.push({page:p,spans,before:(start>20?'…':'')+text.slice(Math.max(0,start-20),start),
        matched:match[0],after:text.slice(end,end+45)+(end+45<text.length?'…':'')});
      rdSearchOffset=expression.lastIndex;
    }
    if(rdResults.length===max && rdSearchOffset<first.length)break;
    rdSearchPage++;rdSearchOffset=0;cache.delete(p);
    if(p%8===0){status.textContent='正在查找…';await new Promise(resolve=>setTimeout(resolve,0));}
  }
  if(turn!==rdSearchTurn||!status.isConnected)return;
  if(!more){acUsage('book_search');window.wkMeasure?.('book_search');}
  result.innerHTML=rdSearchRows();status.textContent=rdResults.length?'已找到 '+rdResults.length+' 处匹配':'未找到匹配的文字。';
  next.innerHTML=rdMoreButton();
}
function rdAfterRender(id){
  rdDropFold();
  rdLayout?.observer?.disconnect();rdLayout=null;
  rdCurrentRoute=id;
  window.rdNotePageChanged?.(id);
  if(id==='home')window.rdBindShelfPull?.(document.querySelector('.rdHome'));
  if(id!=='shelfSearch')rdShelfSearchCounted=false;
  if(rdPicking&&id!=='importBook')rdPickOwner=null;
  if(!['importReview','importEncoding','importProblem'].includes(id))rdReleasePending();
  if(id!=='bookSearch')rdSearchTurn++;
  const reading=id==='reader'||id==='nightReader'||(id==='preview' && wrPreviewBack==='home');
  const frame=reading && document.querySelector('.rdFocusReader');
  if(frame){
    rdSyncTools(frame);
    rdBindToolsTap(frame.querySelector('.rdPageStage > .rdReadBody,.rdPageStage > .wrPreviewWrap'));
  }else Android.setReadingImmersive?.(false);
  if(id==='reader'||id==='nightReader'||id==='preview'){
    const body=document.querySelector('.rdPageStage > .rdReadBody,.rdPageStage > .wrPreviewWrap');
    if(body)rdMount(body,id==='preview');
  }
}
window.addEventListener('resize',()=>rdReflow());
Object.assign(pages,{
  home:rdHome,shelfSearch:rdShelfSearch,shelfManage:rdManage,removeBook:rdRemovePage,
  importBook:rdImportPage,importReview:rdReview,importEncoding:rdEncodingPage,importDone:rdImportDone,importProblem:rdImportProblem,
  reader:rdReader,nightReader:rdReader,toc:rdToc,bookmarks:rdBookmarks,workBookmarks:rdWorkBookmarks,readSettings:rdSettings,bookSearch:rdSearchBookPage
});
