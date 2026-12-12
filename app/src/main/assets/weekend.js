'use strict';

// Foreground time is counted locally even on a device without an online account.
// Day keys follow the device calendar, independent of the server's reporting timezone.
let wkDayRecord=null, wkDayOwner='', wkDayFault=false, wkLogBack='home', wkLogDate='';
let wkEdition=null, wkFeed=[], wkRequest=0;
function wkResetWeekend(){
  wkDayRecord=null;wkDayOwner='';wkDayFault=false;wkLogDate='';wkLogBack='home';
  wkEdition=null;wkFeed=[];wkRequest++;
  wkSelectedBook='';wkSelectedList='';wkBookBack='home';wkListBack='home';
}
function wkDate(d=new Date()){
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
}
function wkDays(){
  const key=acLocalKey('reading-days-v1');
  if(wkDayOwner===key&&wkDayRecord)return wkDayRecord;
  wkDayOwner=key;wkDayFault=false;
  const initial={goal:20,days:{}};
  try{
    const record=acRead(key,initial);
    if(!record?.days||!Number.isInteger(record.goal)||record.goal<1||record.goal>240)throw Error();
    return wkDayRecord=record;
  }catch{
    wkDayFault=true;
    return wkDayRecord=initial;
  }
}
function wkDaySave(change){
  const record=wkDays();
  if(wkDayFault||!acSessionActive())return false;
  const next={...record,...change};
  try{acStore(wkDayOwner,next);wkDayRecord=next;return true;}
  catch{wkDayFault=true;return false;}
}
function wkLogTime(seconds,end=Date.now()){
  if(!acSessionActive()||seconds<=0)return;
  const {days,goal}=wkDays(),copy={...days};
  let reached=false;
  // Split an interval at local midnight, including on daylight saving transitions.
  while(seconds>0){
    const d=new Date(end-1),day=wkDate(d);
    const split=Math.min(seconds,Math.ceil((end-d.setHours(0,0,0,0))/1000));
    if(!(split>0))return;
    const item={seconds:0,goal,...copy[day]};
    item.seconds+=split;
    if(!item.achieved&&item.seconds>=item.goal*60){item.achieved=true;reached=true;}
    copy[day]=item;
    end-=split*1000;
    seconds-=split;
  }
  if(wkDaySave({days:copy})&&reached)wkMeasure('goal_reached');
}
function wkStreak(days){
  const d=new Date();
  if(!days[wkDate(d)]?.seconds)d.setDate(d.getDate()-1);
  let n=0;
  while(days[wkDate(d)]?.seconds){n++;d.setDate(d.getDate()-1);}
  return n;
}
function wkMinutes(sec){
  if(sec>0&&sec<60)return sec+' 秒';
  return Math.floor(sec/60)+' 分钟';
}
function wkLog(origin='home'){
  wkLogBack=origin;
  wkLogDate=wkDate();
  wkMeasure('reading_log');go('readingLog');
}
function wkGoalSave(form){
  const goal=Number(form.elements.minutes.value);
  if(!Number.isInteger(goal)||goal<1||goal>240)return acMessage('请输入 1 到 240 之间的整数。');
  const data=wkDays(),date=wkDate(),row=data.days[date];
  const days=row?{...data.days,[date]:{...row,goal,achieved:row.achieved||row.seconds>=goal*60}}:data.days;
  if(!wkDaySave({goal,days}))return acMessage('无法保存目标，请检查本机存储并重新打开应用。');
  if(goal!==data.goal)wkMeasure('goal_set');
  if(row&&!row.achieved&&days[date].achieved)wkMeasure('goal_reached');
  go('readingLog');
}
function wkGoalRing(sec,goal){
  const rate=Math.min(1,sec/(goal*60));
  return `<span class="wkRing" aria-hidden="true"><svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="17"/><circle cx="20" cy="20" r="17" pathLength="100" stroke-dasharray="${rate*100} 100"/></svg>${ic(rate===1?'check':'chart',17)}</span>`;
}
function wkShelfTools(){
  const {goal,days}=wkDays(),sec=days[wkDate()]?.seconds||0;
  return `<div class="wkQuick">
    <button class="wkToday" onclick="wkLog()">${wkGoalRing(sec,goal)}<span>今日阅读<b>${wkDayFault?'记录异常':Math.floor(sec/60)+' / '+goal+' 分'}</b></span></button>
    <button onclick="rdNotebook('home')">${ic('quotes',21)}摘录</button>
    <button onclick="wkLists()">${ic('layers',21)}书单</button>
    ${rdOnline()?`<button class="rdCloudLink" aria-label="云端藏书" onclick="go('cloudShelf')">${ic('cloud',23)}云端</button>`:
      `<button onclick="go('discover')">${ic('compass',22)}选读</button>`}
    </div>`;
}
function wkMonth(delta){
  const d=new Date(wkLogDate+'T12:00:00');
  d.setMonth(d.getMonth()+delta,1);
  wkLogDate=wkDate(d).slice(0,7)===wkDate().slice(0,7)?wkDate():wkDate(d);
  go('readingLog');
}
function wkCalendar(){
  const {days,goal}=wkDays(),today=wkDate(),currentDay=days[today]?.seconds||0;
  const date=new Date((wkLogDate||today)+'T12:00:00'),year=date.getFullYear(),month=date.getMonth();
  const first=new Date(year,month,1),count=new Date(year,month+1,0).getDate();
  let total=0,active=0,hits=0;
  const cells=Array.from({length:count},(_,i)=>{
    const key=wkDate(new Date(year,month,i+1)),row=days[key],hit=row&&row.seconds>=row.goal*60;
    if(row?.seconds){total+=row.seconds;active++;if(hit)hits++;}
    return `<button class="${hit?'hit':row?.seconds?'read':''}" ${key>today?'disabled':''} aria-pressed="${key===wkLogDate}" aria-label="${i+1} 日，${wkMinutes(row?.seconds||0)}${hit?'，已达标':''}" onclick="wkLogDate='${key}';go('readingLog')">${i+1}</button>`;
  });
  const picked=days[wkLogDate];
  return topbar('阅读日历',wkLogBack,`<button class="wkText" onclick="go('goals')">设目标</button>`)+
    `<main class="wkBody wkStats">${wkDayFault?'<p class="ac-alert">无法读写本机记录，请检查存储并重新打开应用。</p>':''}
    <button class="wkSummary" onclick="go('goals')">${wkGoalRing(currentDay,goal)}<span>今日阅读<b>${wkMinutes(currentDay)} <small>/ ${goal} 分钟</small></b>${currentDay>=goal*60?'今天已达标':wkStreak(days)?'连续阅读 '+wkStreak(days)+' 天':'每天留一点时间给书'}</span>${ic('chevron-right')}</button>
    <section class="wkMonth"><header><button aria-label="上月" onclick="wkMonth(-1)">${ic('chevron-left')}</button><b>${year} 年 ${month+1} 月</b><button aria-label="下月" onclick="wkMonth(1)" ${wkDate(first).slice(0,7)>=today.slice(0,7)?'disabled':''}>${ic('chevron-right')}</button></header>
    <div class="wkTotals"><span><b>${Math.floor(total/60)}</b>分钟</span><span><b>${active}</b>阅读天数</span><span><b>${hits}</b>达标天数</span></div>
    <div class="wkCal">${Array.from('一二三四五六日',d=>'<span>'+d+'</span>').join('')}${'<i></i>'.repeat((first.getDay()+6)%7)}${cells.join('')}</div>
    <p aria-live="polite">${date.getDate()} 日　${picked?.seconds?'阅读 '+wkMinutes(picked.seconds)+'，目标 '+picked.goal+' 分钟':'没有阅读记录'}</p>
    </section>
    <p class="wkHint">按本机日期统计本账号在前台阅读、听书和预览书稿的时间。浅蓝表示读过，深蓝表示达标。</p>
    ${rdShelfNotice()}<button class="primary rdWide" onclick="rdOpen(rdFeatured(rdEntries()).id)">回到书里 ${ic('arrow-right',18)}</button></main>`;
}
pages.readingLog=wkCalendar;
pages.goals=()=>topbar('每日目标','readingLog')+`<form class="wkBody wkGoals" onsubmit="event.preventDefault();wkGoalSave(this)">
  ${ic('target',42)}<h1>每天想读多久？</h1><p class="wkHint">今天起生效，以前的达标记录保持不变。</p>
  <label><input type="number" name="minutes" min="1" max="240" required step="1" inputmode="numeric" value="${wkDays().goal}"> 分钟</label>
  <div>${[10,20,30,60].map(n=>`<button type="button" class="secondary" onclick="this.form.elements.minutes.value=${n}">${n} 分</button>`).join('')}</div>
  ${wkErrorBox}<button class="primary rdWide" type="submit">保存目标</button></form>`;


const wkShorts=[
  {id:'sample-ferry',title:'末班渡船',skin:'tide',author:'周末编辑部',kind:'样书',
    chapters:[{title:'一张船票',start:0},{title:'返航',start:1}],pageCount:2,parts:[
      '码头的售票窗关了一半。一只手从里面伸出来，递给我一张票，还有七毛钱。\n“您多找了。”我数了两遍。\n“那是上回欠你的。”\n我弯下腰。玻璃后面坐着个头发很白的男人，海风把他的报纸翻到体育版。他认得我，我却想不起他了。\n我搬离小岛那年，岸上刚装好第一台自动售票机。如今机器锈成了橘红色，肚子里住着一窝燕子。\n“我十五年没坐过这趟船了。”\n他把窗子又拉高了一寸。“八月十七号，下午四点。你赶着去城里参加比赛，把琴落在我这儿了。”',
      '我记起那把小提琴。那天我在船尾哭到对岸，一下船便看见父亲的蓝头盔。我一直以为是父亲骑车绕过海湾，把琴给我送来了。\n“这么远，他怎么跑得比船快？”\n“他在城里上班啊。那天我开快艇去接一位大夫，顺路把琴捎给了他。”\n汽笛响了。老人低下头，在一本账簿的末尾画了一道长长的横线。\n“后来比赛怎么样？”\n“最后一名。”\n他笑得整个售票亭都在响。\n进了船舱，我把七毛钱仔细装进琴盒。今晚岛上的小学有一场演出。我带的小提琴班，排在第一个。'
    ]},
  rdSampleBook,
  {id:'sample-clock',title:'钟表铺的雨',skin:'clock',author:'周末编辑部',kind:'样书',
    chapters:[{title:'慢五分钟',start:0},{title:'准点',start:1}],pageCount:2,parts:[
      '小满在十七岁那年学会了修钟。父亲教她的第一件事，是把一只走得很准的钟调慢五分钟。\n“外婆来过了？”她问。\n父亲点点头。每逢下雨，外婆都要把挂钟送来，说家里的钟又快了。店在巷口，家在巷尾，外婆撑一把大黑伞，抱着钟，沿着屋檐慢慢挪过来。\n父亲接了钟，给她沏一杯茶。等茶凉了，雨小了，外婆再抱着钟回去。\n小满拿秒表算过，巷子从头到尾，正好五分钟。',
      '后来父亲也老了，铺子交给小满，一个人搬去了巷尾。\n入夏第一场雨，他就来敲门，手里抱着那只挂钟。\n“这回快了多少？”小满笑着接过来。\n“一秒也不差。”父亲把黑伞放在门口，看了看墙上大大小小的钟。“我把它们调准，花了你外婆十几年。她怕我一个人守着铺子闷。”\n小满把手里的螺丝刀搁下。巷子里有个孩子在踩水，水花溅到门槛上。\n“那今天得拆开看看，”她说，“少说也得两杯茶。”'
    ]}
];
function wkShortBook(id){return wkShorts.find(b=>b.id===id);}
function wkShortGrid(){
  return `<div class="wkShorts">${wkShorts.map(b=>`<button data-book="${b.id}" onclick="rdOpen('${b.id}')">${rdCover(b)}<b>${b.title}</b><small>${rdState().positions[b.id]?'已读 '+rdPercent(b)+'%':b.chapters.length+' 章'}</small></button>`).join('')}</div>`;
}
function wkShelfWelcome(){
  return `<section class="wkWelcome"><div><b>书架上还没有藏书</b><button onclick="rdStartImport()">导入第一本 ${ic('plus',15)}</button></div><p>也可以先读一篇周末短篇</p>${wkShortGrid()}</section>`;
}

const wkLocalPicks=[
  {kind:'challenge',title:'留给自己一刻钟',body:'从书架挑一本搁置很久的书。设好今天的阅读目标，读上十五分钟。结束时，在最后一段留下一条批注，写下明天想接着读的理由。'},
  {kind:'writing',title:'假如雨只下在一条巷子里',body:'写一场三百字的相遇。巷口阳光很烈，巷尾却一直下雨。来人提着一把干燥的伞，说自己刚刚从巷尾走来。试着只用对话，让读者发现他说了谎。'},
  {kind:'book',title:'在《山窗来信》里找一封信',body:'从小镇邮局到山腰的窗台，故事里有好几种送信的方式。读到最后一章，回头找找看，第一封信是谁送来的？'}
];
const wkKinds={
  book:{label:'荐读',icon:'book-open',action:'去书架找书'},
  challenge:{label:'阅读挑战',icon:'target',action:'设置阅读目标'},
  writing:{label:'写作灵感',icon:'notebook-pen',action:'带着灵感写作'}
};
function wkPickRows(items,remote){
  return items.map((item,index)=>{
    const kind=wkKinds[item.kind];
    return `<button class="wkPick ${item.kind}" onclick="wkOpenEdition(${index},${remote})">
      <i>${ic(kind.icon,21)}</i><span><small>${kind.label}</small><b>${rdEsc(item.title)}</b></span>${ic('chevron-right',18)}</button>`;
  }).join('');
}
function wkOpenEdition(index,remote){
  const item=(remote?wkFeed:wkLocalPicks)[index];
  if(!item)return;
  if(remote&&Date.parse(item.ends)<=Date.now())return wkFetchEditions();
  wkEdition=item;
  if(remote)wkMeasure('edition_open',1,'',item.id);
  go('edition');
}
function wkEditionAction(){
  if(!wkEdition)return go('discover');
  if(wkEdition.id){
    if(Date.parse(wkEdition.ends)<=Date.now())return go('discover');
    wkMeasure('edition_action',1,'',wkEdition.id);
  }
  if(wkEdition.kind==='writing')return wrInspire({title:wkEdition.title,body:wkEdition.body});
  if(wkEdition.kind==='challenge'){wkLogBack='discover';wkLogDate=wkDate();return go('goals');}
  if(!wkEdition.id)return rdOpen(rdSampleBook.id);
  if(wkShortBook(wkEdition.bookId))return rdOpen(wkEdition.bookId);
  rdQuery='';go('shelfSearch');
}
async function wkFetchEditions(){
  const target=document.getElementById('wkEditions'),session=acSession,token=++wkRequest;
  if(!target||!rdOnline())return;
  if(navigator.onLine===false&&!acBase.startsWith('http://127.0.0.1:')){target.innerHTML='<p class="wkHint">当前离线，联网后可查看编辑来信。</p>';return;}
  const active=()=>token===wkRequest&&session===acSession&&target.isConnected;
  target.innerHTML='<p class="wkHint" role="status">正在查收本期选读…</p>';
  try{
    const {items}=await acApi('editions',undefined,session);
    if(!active())return;
    wkFeed=items.filter(item=>Object.hasOwn(wkKinds,item.kind)&&Date.parse(item.ends)>Date.now()).slice(0,12);
    target.innerHTML=wkFeed.length?'<h2>编辑来信</h2>'+wkPickRows(wkFeed,true):'';
  }catch{
    if(active())target.innerHTML=`<button class="wkLink" onclick="wkFetchEditions()">暂时无法获取选读，点此重试 ${ic('refresh-cw',17)}</button>`;
  }
}
pages.discover=()=>`<main class="wkBody wkExplore">
  <header><h1>周末选读</h1>${rdOnline()?rdIco('refresh-cw','刷新选读','wkFetchEditions()'):''}</header>
  <h2>随身短篇 <small>离线可读</small></h2>${wkShortGrid()}
  <div id="wkEditions"></div><h2>周末练习</h2>${wkPickRows(wkLocalPicks,false)}
  <button class="wkLink" onclick="wkLists('discover')">${ic('layers')}我的书单 ${ic('chevron-right',17)}</button></main>${tabs('discover')}`;
pages.edition=()=>{
  const item=wkEdition;
  if(!item)return pages.discover();
  const kind=wkKinds[item.kind];
  const short=item.kind==='book'&&(item.id?wkShortBook(item.bookId):rdSampleBook);
  return topbar(kind.label,'discover')+`<main class="wkBody wkArticle"><div>${ic(kind.icon,30)}</div>
    <h1>${rdEsc(item.title)}</h1><p>${rdEsc(item.body)}</p>
    ${item.id?`<small>开放至 ${rdEsc(new Date(item.ends).toLocaleString('zh-CN'))}</small>`:''}
    <button class="primary rdWide" onclick="wkEditionAction()">${short?'打开《'+rdEsc(short.title)+'》':kind.action}${ic('arrow-right',18)}</button></main>`;
};
function wkWeekendPage(id){
  if(id==='discover')wkFetchEditions();
}
window.addEventListener('online',()=>{if(current==='discover')wkFetchEditions();});
