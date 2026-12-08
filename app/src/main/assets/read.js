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
let rdOwner='',rd=null,rdQuery='',rdSortOpen=false,rdNotice='',rdRemoveId='';
let rdShelfSearchCounted=false;
let rdPending=null,rdPicking=false,rdPickOwner='',rdIssue='',rdDuplicateId='',rdLastAdded='';
let rdCurrentRoute='',rdSearchTurn=0,rdResults=[],rdSearchPage=0,rdNeedle='',rdSearchBook='';
let rdToolsShown=false;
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
  rdReleasePending();rdPicking=false;rdPickOwner='';rd=null;rdQuery='';rdSortOpen=false;rdNotice='';rdIssue='';rdDuplicateId='';rdLastAdded='';
  rdSearchBook='';rdResults=[];rdNeedle='';rdSearchTurn++;rdShelfSearchCounted=false;rdState();
}
const rdSettingActions={filter:'shelf_filter',order:'shelf_sort',theme:'theme_change',size:'font_change',leading:'spacing_change'};
function rdSet(k,v,to){
  const s=rdState(),before=s[k];
  if(before!==v){
    s[k]=v;
    if(rdSave())acUsage(rdSettingActions[k]);
    else s[k]=before;
  }
  go(to);
}
function rdEntries(){
  const own=typeof wrShelfBooks==='function'?wrShelfBooks():[];
  return [...rdState().books,...own.map(b=>({...b,id:'wr__'+b.id,kind:'自制',skin:'journal'}))];
}
function rdBook(id=rdState().selected){return rdState().books.find(b=>b.id===id)||(id===rdSampleBook.id?rdSampleBook:null);}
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
function rdPercent(b){return Math.round((rdLocation(b).page+1)/b.pageCount*100);}
function rdNumber(i){return ['一','二','三','四','五','六','七','八','九','十'][i]||String(i+1);}
function rdIco(name,label,act,cls=''){return `<button type="button" class="rdIco ${cls}" aria-label="${label}" title="${label}" onclick="${act}">${ic(name,20)}</button>`;}
function rdCover(b,cls=''){
  if(b.kind==='自制' && b.id.startsWith('wr__')) return `<div class="rdCover rdOwnCover ${cls}">${wrCover(b)}</div>`;
  const skin=b.skin||['river','rain','journal'][parseInt(b.id.slice(0,2),16)%3]||'river';
  const art=skin==='pine'&&typeof coverArt==='string'&&coverArt;
  const imported = b.kind === 'EPUB' || b.kind === 'TXT';
  const original = b.kind === 'EPUB' && b.hasCover === true &&
    /^[0-9a-f]{64}$/.test(b.id) && /^[0-9a-f]{64}$/.test(rdCoverLibrary);
  const image = original ? `<img class="rdOriginalCover" src="/book-covers/${rdCoverLibrary}/${b.id}.jpg" alt="" decoding="async" loading="lazy" onerror="this.remove()">` : '';
  return `<div class="rdCover ${skin} ${cls} ${art?'rdIllustrated':''} ${imported?'rdImported':''}" aria-hidden="true"><div class="rdPattern" ${art?'style="background-image:url('+rdEsc(coverArt)+')"':''}><i></i><i></i><i></i><b></b></div><span class="rdCoverTitle">${rdEsc(b.title)}</span><small>${rdEsc(b.author)}</small>${image}</div>`;
}
function rdChoice(name,title,sub,act,end='chevron-right'){
  return `<button class="rdChoice" onclick="${act}"><span class="rdChoiceIcon">${ic(name,21)}</span><span class="rdChoiceText"><b>${rdEsc(title)}</b><small>${rdEsc(sub)}</small></span>${ic(end,17)}</button>`;
}
function rdHead(){
  return `<header class="rdShelfHead"><div><div class="rdKicker"><span></span>周末读书</div><h1>我的书架</h1></div><div class="rdTools">${rdIco('search','搜索书架',"go('shelfSearch')")}${rdIco('plus','导入图书',"rdStartImport()", 'rdTint')}</div></header>`;
}
function rdReaderId(){return rdState().theme==='dark'?'nightReader':'reader';}
function rdOpen(id){
  if(id.startsWith('wr__')){wrOpenPreviewFromShelf(id.slice(4));return;}
  if(!rdBook(id))return;
  rdToolsShown=false;
  rdNotice='';rdState().selected=id;rdSave();go(rdReaderId());acUsage('read_open');
}
function rdTiles(items,empty){
  if(!items.length)return `<div class="rdEmpty"><strong>${empty}</strong></div>`;
  return items.map(b=>`<button type="button" class="rdTile" data-id="${rdEsc(b.id)}" onclick="rdOpen(this.dataset.id)">${rdCover(b)}<strong>${rdEsc(b.title)}</strong><span>${rdEsc(b.author||b.kind)}</span></button>`).join('');
}
function rdHome(){
  const s=rdState(),entries=rdEntries(),b=rdBook(s.selected)||s.books[0]||rdSampleBook;
  const owned=s.books.some(item=>item.id===b.id),loc=rdLocation(b),sec=rdSection(b,loc.page);
  const items=entries.filter(x=>s.filter==='全部'||(s.filter==='自制'?x.kind==='自制':x.kind!=='自制'));
  if(s.order==='name')items.sort((a,b)=>a.title.localeCompare(b.title,'zh-CN'));
  const orderMenu=rdSortOpen?`<div class="rdOrder">${['recent','name'].map((k,i)=>`<button onclick="rdSortOpen=false;rdSet('order','${k}','home')">${['上架顺序','书名排序'][i]}${s.order===k?ic('check',16):''}</button>`).join('')}<button onclick="rdSortOpen=false;go('shelfManage')">管理藏书${ic('library',15)}</button></div>`:'';
  const hasStarted=Boolean(s.positions[b.id]);
  const subtitle=owned||hasStarted?(b.noChapters?'全文':sec.title)+' · 第 '+(loc.page+1)+' 页':'沈青 · 山居随笔';
  return `<div class="rdHome">${rdHead()}<div class="rdFeature"><div class="rdFeatureCopy"><div class="rdBadge"><i></i>${owned?(hasStarted?'正在读':'最近加入'):'免费样书'}</div><h2>${rdEsc(b.title)}</h2><p>${rdEsc(subtitle)}</p><button class="rdContinue" data-id="${rdEsc(b.id)}" onclick="rdOpen(this.dataset.id)">${hasStarted?'继续阅读':owned?'开始阅读':'打开示例书'}${ic('arrow-right',15)}</button></div><div class="rdHeroArt">${rdCover(b,'rdHeroCover')}</div>${hasStarted?`<div class="rdFeatureFoot"><span>已读 ${rdPercent(b)}%</span><i><b style="width:${rdPercent(b)}%"></b></i></div>`:''}</div>
  <section class="rdLibrary"><div class="rdLibraryHead"><h2>藏书 <small>${entries.length}</small></h2><div class="rdSortWrap"><button class="rdSort" aria-label="排序和管理藏书" aria-expanded="${rdSortOpen}" onclick="rdSortOpen=!rdSortOpen;go('home')">${ic('arrow-up-down',14)} ${s.order==='name'?'书名排序':'上架顺序'}</button>${orderMenu}</div></div>
  <div class="rdChips">${['全部','导入','自制'].map(t=>`<button class="${s.filter===t?'on':''}" aria-pressed="${s.filter===t}" onclick="rdSet('filter','${t}','home')">${t}</button>`).join('')}</div><div class="rdGrid">${rdTiles(items,'暂无图书')}</div>${rdNotice?`<p class="rdSmallNotice" role="status">${rdEsc(rdNotice)}</p>`:''}<div class="rdShelfActions"><button onclick="rdStartImport()">${ic('file-plus',17)}导入图书</button><button onclick="go('studio')">${ic('notebook-pen',17)}去创作</button></div></section></div>${tabs('home')}`;
}
function rdShelfHits(){const q=rdQuery.trim().toLocaleLowerCase();return rdTiles(rdEntries().filter(b=>(b.title+' '+b.author).toLocaleLowerCase().includes(q)),'没有找到这本书');}
function rdTypeShelfSearch(value){
  rdQuery=value;
  document.getElementById('rdHits').innerHTML=rdShelfHits();
  if(!value.trim())rdShelfSearchCounted=false;
  else if(!rdShelfSearchCounted)rdShelfSearchCounted=acUsage('shelf_search');
}
function rdShelfSearch(){return topbar('搜索书架','home')+`<section class="rdPad"><label class="rdSearch">${ic('search',18)}<input aria-label="书名或作者" placeholder="输入书名或作者" value="${rdEsc(rdQuery)}" oninput="rdTypeShelfSearch(this.value)"></label><h2 class="rdH">书架中的图书</h2><div class="rdGrid" id="rdHits">${rdShelfHits()}</div></section>`;}
function rdManage(){
  const books=rdState().books;
  return topbar('管理藏书','home')+`<div class="rdPad"><div class="rdList">${books.map(b=>rdChoice('book-open',b.title,b.kind,'rdAskRemove(\''+b.id+'\')','trash-2')).join('')||'<div class="rdEmpty">暂时没有已导入的藏书。</div>'}</div></div>`;
}
function rdAskRemove(id){rdRemoveId=id;go('removeBook');}
function rdRemovePage(){
  const b=rdBook(rdRemoveId);if(!b)return rdManage();
  return topbar('移出书架','shelfManage')+`<div class="rdPad rdImport"><div class="rdIntroArt rdAmber">${ic('trash-2',32)}</div><h1>移出这本书？</h1><p>《${rdEsc(b.title)}》的本账号阅读进度和书签也会移除。原文件保留在导入位置。</p><button class="primary rdWide" onclick="rdRemove()">确认移出</button><button class="secondary rdWide" onclick="go('shelfManage')">保留图书</button></div>`;
}
function rdRemove(){
  const s=rdState(),id=rdRemoveId;if(!s.books.some(b=>b.id===id))return go('shelfManage');
  const before=JSON.stringify(s);
  s.books=s.books.filter(b=>b.id!==id);delete s.positions[id];delete s.marks[id];
  if(s.selected===id)s.selected=s.books[0]?.id||rdSampleBook.id;
  if(!rdSave()){rd=JSON.parse(before);go('home');return;}
  acUsage('book_remove');rdFreeIfUnused(id);rdNotice='已移出书架';go('home');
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
  return topbar('导入图书','home')+`<section class="rdPad rdImport"><div class="rdIntroArt">${ic('files',35)}</div><h1>把书放进书架</h1><p>选择本机的文字版 .epub（48 MB 以内）或 .txt（16 MB 以内），导入后即可离线阅读。</p><button class="primary rdWide" ${rdPicking?'disabled':''} onclick="rdChooseFile()">${ic('folder-open',18)}${rdPicking?'正在读取文件…':'选择文件'}</button>${hasOldBooks?'<p class="rdExplain">给旧书补封面时，重新选择原 EPUB 即可。原有进度和书签会保留。</p>':''}</section>`;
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
window.bookPicked=function(value){
  const wanted=rdPicking&&acLocalKey('saf-owner')===rdPickOwner;rdPicking=false;
  try{
    const b=rdParseResult(value);
    if(!wanted)return;
    rdPending=b;rdDuplicateId='';
    const existing=rdState().books.find(x=>x.id===b.id);
    if(existing){
      rdDuplicateId=b.id;rdReleasePending();
      if(b.hasOriginal && !existing.hasOriginal){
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
    rdPending=rdParseResult(Android.recodeBook(rdPending.id,encoding));rdIssue='';
    if(rdPending.encoding!==before)acUsage('encoding_change');
  }
  catch(e){rdIssue=e.message?.startsWith('Unexpected')?'该编码无法解读此文件，请选择另一种。':String(e.message||'编码不兼容');}
  go('importEncoding');
}
function rdCommit(){
  const b=rdPending;if(!b)return go('importBook');
  const s=rdState();if(s.books.some(x=>x.id===b.id)){rdDuplicateId=b.id;rdIssue='书架已收录这本书。';rdReleasePending();go('importProblem');return;}
  let fail='';try{fail=Android.commitBook(b.id)||'';}catch(e){fail='保存书籍失败，请检查存储空间后重试。';}
  if(fail){rdIssue=String(fail);rdImportMetric('storage');go('importProblem');return;}
  const old=JSON.stringify(s);
  const item={id:b.id,title:b.title||'未命名图书',author:b.author||'佚名',kind:b.kind,pageCount:b.pageCount,noChapters:b.noChapters,chapters:b.chapters,added:Date.now(),size:b.size};
  if(b.kind==='EPUB')item.hasCover=b.hasCover===true;
  item.hasOriginal=true;
  s.books.unshift(item);s.filter='全部';s.selected=item.id;
  if(!rdSave()){rd=JSON.parse(old);rdIssue='书架索引保存失败。请检查本机空间后重新导入。';rdReleasePending();rdFreeIfUnused(b.id);rdImportMetric('storage');go('importProblem');return;}
  window.arChanged?.();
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
function rdText(b,page){return b.id===rdSampleBook.id?rdSamplePages[page].join('\n'):String(Android.readPage(b.id,page)||'');}
function rdSkin(theme){return theme==='dark'?'rdDark':theme==='mist'?'rdMist':'rdPaper';}
function rdLeave(id){go(id);}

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
    if(b.id===rdSampleBook.id)flush();
    const lines=(text||'此页无法读取。请重新导入原文件。').split('\n');
    for(let i=0;i<lines.length;i++){
      if(i)flush();
      if(lines[i])paragraph.push('<span data-part="'+page+'">'+rdEsc(lines[i])+'</span>');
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
  return {total,parts,rect,address};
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
  layout.flow.style.transform='translateX('+(-layout.width*layout.column)+'px)';
}
function rdFirstCharacter(layout){
  return rdLowerBound(layout.index.total,i=>rdColumnAt(layout,i)>=layout.column);
}
function rdSaveScreen(layout){
  const i=rdFirstCharacter(layout);
  layout.focus=i;
  if(layout.preview){
    wrPreviewAnchor=i;
    if(wrPreviewBack==='home'){
      rdState().positions['wr__'+wrBook().id]={chapter:wrChapter()?.id,anchor:i};rdSave();
    }
  }else{
    rdState().positions[layout.body.dataset.book]=layout.index.address(i);rdSave();
  }
}
function rdReflow(layout=rdLayout){
  if(!layout || layout!==rdLayout || !layout.body.isConnected)return;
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
  if(preview){layout.focus=wrPreviewAnchor;}
  else{
    const book=rdCurrentBook(),pos=rdLocation(book);
    layout.focus=(layout.index.parts.get(pos.page)||0)+rdLegacyAnchor(layout,pos);
    const marks=rdState().marks[book.id]||[];
    let changed=false;
    for(const mark of [rdState().positions[book.id],...marks]){
      if(!mark?.offset || !layout.index.parts.has(mark.page))continue;
      mark.anchor=rdLegacyAnchor(layout,mark);delete mark.offset;changed=true;
    }
    if(changed)rdSave();
  }
  rdReflow(layout);
  if(typeof ResizeObserver!=='undefined'){
    layout.observer=new ResizeObserver(()=>rdReflow(layout));
    layout.observer.observe(layout.window);
  }
  document.fonts?.ready.then(()=>rdReflow(layout));
  rdBindSwipe(body);
}
function rdMarkOnScreen(mark){
  const l=rdLayout;
  if(!l || l.preview || !l.index.parts.has(mark.page))return false;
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
    mark.setAttribute('aria-label',marked?'移除本页书签':'添加本页书签');mark.title=mark.getAttribute('aria-label');
    if(next.dataset.end!==String(last)){
      next.dataset.end=String(last);
      next.innerHTML=last?'回书架'+ic('library',16):'下一页'+ic('chevron-right',16);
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
function rdTurn(direction){
  const l=rdLayout;
  if(!l || !l.width || l.body.parentElement.querySelector('.rdLeaf') || (l.preview && wrPreviewToc))return;
  const column=l.column+direction,within=column>=0 && column<l.count;
  const next=l.preview?wrBook().chapters[wrBook().chapters.indexOf(wrChapter())+direction]:
    direction>0?Number(l.body.dataset.end):Number(l.body.dataset.first)-1;
  if(!within && (l.preview?!next:next<0 || next>=rdCurrentBook().pageCount))return;
  const animate=!window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const face=animate && (!within || l.index.total<16000)?(within?l.body.cloneNode(true):l.body):null;
  if(within)rdPlace(l,column);
  else{
    if(l.preview)wrPreviewChapter(next.id);
    else rdGoPage(next);
    if(!rdLayout)return;
    rdPlace(rdLayout,direction<0?rdLayout.count-1:0);
  }
  rdSaveScreen(rdLayout);rdUpdatePager();
  if(!l.preview)acUsage('page_turn');
  if(!animate)return;
  const leaf=document.createElement('div');
  leaf.className='rdLeaf '+(direction>0?'rdLeafForward':'rdLeafBack');
  leaf.setAttribute('aria-hidden','true');leaf.setAttribute('inert','');
  if(face)leaf.appendChild(face);
  rdLayout.body.parentElement.appendChild(leaf);
  leaf.addEventListener('animationend',()=>leaf.remove(),{once:true});
  setTimeout(()=>leaf.remove(),430);
}
function rdBindSwipe(body){
  let start=null;
  const options={passive:true};
  body.addEventListener('touchstart',event=>{
    start=null;
    if(event.touches.length!==1 || event.target.closest('button,input,textarea,a') ||
       window.getSelection()?.isCollapsed===false)return;
    const p=event.touches[0];
    start={id:p.identifier,x:p.clientX,y:p.clientY};
  },options);
  body.addEventListener('touchmove',event=>{
    if(!start)return;
    const p=event.touches[0];
    if(event.touches.length!==1 || p.identifier!==start.id ||
       (Math.abs(p.clientY-start.y)>12 && Math.abs(p.clientY-start.y)>Math.abs(p.clientX-start.x)))start=null;
  },options);
  body.addEventListener('touchcancel',()=>{start=null;},options);
  body.addEventListener('touchend',event=>{
    if(!start)return;
    const origin=start,p=event.changedTouches[0];start=null;
    if(event.touches.length || p.identifier!==origin.id || window.getSelection()?.isCollapsed===false)return;
    const dx=p.clientX-origin.x,dy=p.clientY-origin.y;
    if(Math.abs(dx)>=Math.max(36,Math.min(64,body.clientWidth*.13)) && Math.abs(dx)>1.4*Math.abs(dy)){
      rdTurn(dx<0?1:-1);
    }
  },options);
}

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
  return '<h1>'+rdEsc(section.title)+'</h1>';
}
function rdGoPage(page,action){
  const b=rdCurrentBook(),previous=rdLocation(b).page;
  if(!Number.isInteger(page)||page<0||page>=b.pageCount)return;
  rdState().positions[b.id]={page,offset:0};
  rdNotice='';rdSave();go(rdReaderId());
  if(action==='toc_jump' || (action==='page_turn' && previous!==page))acUsage(action);
}
function rdBack(id=rdCurrentRoute){
  if(id!=='reader'&&id!=='nightReader')return false;
  rdLeave('home');return true;
}
function rdToggleMark(){
  const b=rdCurrentBook(),p=rdLocation(b),s=rdState(),marks=s.marks[b.id]||[];
  const match=m=>rdLayout?rdMarkOnScreen(m):m.page===p.page && (m.anchor||0)===p.anchor;
  const found=marks.some(match);
  const location=rdLayout?rdLayout.index.address(rdFirstCharacter(rdLayout)):p;
  if(rdLayout && !found){
    const at=rdFirstCharacter(rdLayout);
    location.excerpt=Array.from(rdLayout.flow.textContent.slice(at,at+56)).slice(0,28).join('');
  }
  s.marks[b.id]=found?marks.filter(m=>!match(m)):[location,...marks];
  rdNotice=found?'已移除本页书签':'已添加本页书签';
  if(rdSave())acUsage(found?'bookmark_remove':'bookmark_add');
  else s.marks[b.id]=marks;
  go(rdReaderId());
}
function rdReader(){
  const b=rdCurrentBook(),s=rdState(),p=rdLocation(b),{first,end,section}=rdBlock(b,p.page);
  if(!s.positions[b.id]){s.positions[b.id]=p;rdSave();}
  const marked=(s.marks[b.id]||[]).some(m=>m.page===p.page);
  return `<div class="rdReading rdFocusReader ${rdSkin(s.theme)}">${rdToolsButton()}<div class="rdReadHead">${rdIco('arrow-left','回到书架','rdBack()')}<span>${rdEsc(b.title)}</span>${rdIco('bookmark',marked?'移除本页书签':'添加本页书签','rdToggleMark()',marked?'rdMarked':'')}</div>
  <div class="rdPageStage"><div class="rdReadBody" data-book="${rdEsc(b.id)}" data-first="${first}" data-end="${end}"><div class="rdPageWindow"><article class="rdColumns rdTextBody" style="font-size:${s.size}px;line-height:${s.leading}">${rdStoredHtml(b,first,end,section)}</article></div></div></div>
  <div class="rdReadFoot">${rdNotice?`<div class="rdMessage" role="status">${rdEsc(rdNotice)}</div>`:''}<div class="rdPager"><button data-previous ${p.page===0?'disabled':''} onclick="rdTurn(-1)">${ic('chevron-left',16)}上一页</button><span data-location aria-live="polite">${p.page+1} / ${b.pageCount} 页</span><button data-next onclick="this.dataset.end==='true'?rdBack():rdTurn(1)">下一页${ic('chevron-right',16)}</button></div><div class="rdReadActions"><button onclick="rdLeave('toc')">${ic('list-tree',19)}目录</button><button onclick="rdLeave('bookmarks')">${ic('book-marked',19)}书签</button><button onclick="rdLeave('readSettings')">${ic('settings-2',19)}阅读设置</button></div></div></div>`;
}
function rdToc(){
  const b=rdCurrentBook(),p=rdLocation(b),active=rdSection(b,p.page);
  const items=b.chapters.length?b.chapters:[{title:'全文',start:0}];
  return topbar('目录',rdReaderId(),rdIco('search','书内查找',"go('bookSearch')"))+`<div class="rdPad"><div class="rdTocBook">${rdCover(b)}<div><h2>${rdEsc(b.title)}</h2><p>${rdEsc(b.author)} · ${b.noChapters?'全文阅读':items.length+' 章'}</p></div></div><div class="rdTocList">${items.map((c,i)=>`<button class="${active.index===i?'on':''}" onclick="rdGoPage(${c.start},'toc_jump')"><small>${b.noChapters?'正文':'第'+rdNumber(i)+'章'}</small><strong>${rdEsc(c.title)}</strong>${active.index===i?'<em>正在读</em>':ic('chevron-right',16)}</button>`).join('')}</div></div>`;
}
function rdJumpMark(i){
  const b=rdCurrentBook(),mark=(rdState().marks[b.id]||[])[i];if(!mark)return;
  rdState().positions[b.id]={page:mark.page,anchor:mark.anchor||0,offset:mark.offset||0};rdNotice='';rdSave();go(rdReaderId());acUsage('bookmark_jump');
}
function rdBookmarks(){
  const b=rdCurrentBook(),marks=rdState().marks[b.id]||[];
  return topbar('书签',rdReaderId())+`<div class="rdPad"><h2 class="rdH">《${rdEsc(b.title)}》的书签</h2>${marks.length?`<div class="rdList">${marks.map((m,i)=>rdChoice('bookmark',rdSection(b,m.page).title,m.excerpt||'第 '+(m.page+1)+' 页','rdJumpMark('+i+')')).join('')}</div>`:`<div class="rdBlank">${ic('bookmark',32)}<h2>还没有书签</h2><p>点书页右上角的书签，标记想再读的位置。</p><button class="secondary rdWide" onclick="rdToggleMark()">标记当前页</button></div>`}</div>`;
}
function rdSettings(){
  const s=rdState(),tones={paper:'纸白',mist:'薄雾',dark:'夜间'};
  return topbar('阅读设置',rdReaderId())+`<section class="rdPad"><div class="rdSettingSample ${rdSkin(s.theme)}"><span>正文预览</span><p style="font-size:${s.size}px;line-height:${s.leading}">风从窗缝里进来，纸上的字有了轻轻的回响。</p></div>
  <section class="rdSetting"><h2>阅读底色</h2><div class="rdSwatches">${Object.keys(tones).map(k=>`<button class="${s.theme===k?'on':''}" onclick="rdSet('theme','${k}','readSettings')" aria-pressed="${s.theme===k}"><i class="${rdSkin(k)}">${s.theme===k?ic('check',16):''}</i>${tones[k]}</button>`).join('')}</div></section>
  <section class="rdSetting"><h2>文字大小 <small>${s.size} px</small></h2><div class="rdSeg">${[16,19,22,25].map(n=>`<button class="${s.size===n?'on':''}" onclick="rdSet('size',${n},'readSettings')">${n}</button>`).join('')}</div></section>
  <section class="rdSetting"><h2>行距</h2><div class="rdSeg">${[1.6,1.9,2.2].map((n,i)=>`<button class="${s.leading===n?'on':''}" onclick="rdSet('leading',${n},'readSettings')">${['紧凑','标准','宽松'][i]}</button>`).join('')}</div></section>
  <button class="primary rdWide" onclick="rdNotice='';go(rdReaderId())">返回阅读</button></section>`;
}
function rdSearchRows(){
  return rdResults.map(r=>rdChoice('search',rdSection(rdCurrentBook(),r.page).title+' · 第 '+(r.page+1)+' 页',r.snippet,'rdGoPage('+r.page+')')).join('');
}
function rdSearchBookPage(){
  const b=rdCurrentBook();
  if(rdSearchBook!==b.id){rdSearchBook=b.id;rdResults=[];rdNeedle='';rdSearchPage=0;}
  return topbar('书内查找','toc')+`<div class="rdPad"><form class="rdSearch" onsubmit="event.preventDefault();rdFind(this.query.value)">${ic('search',18)}<input name="query" value="${rdEsc(rdNeedle)}" type="search" aria-label="查找正文" placeholder="查找正文中的文字"><button class="rdTextBtn">查找</button></form><p id="rdSearchStatus" class="rdSmallNotice" role="status">${rdNeedle?'已找到 '+rdResults.length+' 个匹配页':''}</p><div id="rdSearchResults" class="rdList">${rdSearchRows()}</div><div id="rdSearchMore"></div></div>`;
}
async function rdFind(value,more=false){
  const q=value.trim(),b=rdCurrentBook(),turn=++rdSearchTurn,result=document.getElementById('rdSearchResults'),status=document.getElementById('rdSearchStatus'),next=document.getElementById('rdSearchMore');
  if(!result||!status||!next)return;
  if(!more){rdNeedle=q;rdSearchPage=0;rdResults=[];result.innerHTML='';}
  next.innerHTML='';if(!q){status.textContent='请输入要查找的文字。';return;}
  const max=rdResults.length+30;status.textContent='正在查找…';
  while(rdSearchPage<b.pageCount && rdResults.length<max){
    if(turn!==rdSearchTurn||!status.isConnected)return;
    const p=rdSearchPage++;
    let text='';try{text=rdText(b,p);}catch(e){}
    const at=text.toLocaleLowerCase().indexOf(q.toLocaleLowerCase());
    if(at>=0)rdResults.push({page:p,snippet:(at>20?'…':'')+text.slice(Math.max(0,at-20),at+q.length+45).replace(/\s+/g,' ')});
    if(p%8===0){status.textContent='正在查找 · '+(p+1)+' / '+b.pageCount+' 页';await new Promise(resolve=>setTimeout(resolve,0));}
  }
  if(turn!==rdSearchTurn||!status.isConnected)return;
  if(!more)acUsage('book_search');
  result.innerHTML=rdSearchRows();status.textContent=rdResults.length?'已找到 '+rdResults.length+' 个匹配页':'未找到匹配的文字。';
  if(rdSearchPage<b.pageCount)next.innerHTML='<button class="secondary rdWide" onclick="rdFind(rdNeedle,true)">继续查找</button>';
}
function rdAfterRender(id){
  rdLayout?.observer?.disconnect();rdLayout=null;
  rdCurrentRoute=id;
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
  reader:rdReader,nightReader:rdReader,toc:rdToc,bookmarks:rdBookmarks,readSettings:rdSettings,bookSearch:rdSearchBookPage
});
