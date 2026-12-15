'use strict';

// Local reference shelf. Do not send queries or manuscripts through the
// writing service. Source IDs match the native browser allowlist.
const wkReferences={
  court:{name:'中国作家网',date:'2026.11.18',title:'“天平阳光杯·人民法院纪事”文学作品征文启事',url:'https://www.chinawriter.com.cn/n1/2026/1118/c403988-40836321.html'},
  awards:{name:'文艺报',date:'2026.07.17',title:'第九届鲁迅文学奖获奖作品名单',url:'https://wyb.chinawriter.com.cn/Pad/content/202607/17/content84610.html'},
  platform:{name:'番茄小说网',date:'2026.12.04',title:'2026 年番茄小说年度作家福利',url:'https://fanqienovel.com/writer/zone/article/7587262439981318169'}
};
const wkPrizes=[
  ['漫长的季节','班宇','十月'],['彼此','哲贵','长江文艺'],['她和她的麦子','何玉茹','长城'],
  ['不知','储福金','钟山'],['序曲','艾玛','十月']
];
const wkCallItems=[
  ['题材符合征文方向','描写法院工作、法官或司法实践。'],
  ['作品由本人独立创作','不含 AI 生成或辅助创作内容。'],
  ['未在任何地方公开发表','包括个人博客、社交媒体和纸刊。'],
  ['备好投稿材料','Word 稿件、姓名、单位、联系方式和 200 字以内简介。涉及真实案件、人名、地名或内部素材，须附相关单位审核意见。']
];
const wkCallExpired=()=>Date.now()>=Date.parse('2027-07-01T00:00:00+08:00');
function wkSource(key){
  const ref=wkReferences[key];
  return `<button type="button" class="wkCitation" onclick="wkVisitSource('${key}')"><span>${ic('external-link',14)} ${ref.name}<time>${ref.date}</time></span>${ref.title}</button>`;
}
function wkVisitSource(key){
  if(!Object.hasOwn(wkReferences,key))return;
  if(Android.openReadingSource)Android.openReadingSource(key);
  else window.open(wkReferences[key].url,'_blank','noopener,noreferrer');
}
function wkDirectory(n){if(wkPaperDirs[n])wkPaperStart('paperDir'+n);}
function wkOpenCall(){wkPaperStart('paperCall');}
function wkOpenAdvisor(){wkPaperStart('paperChat');}
function wkPrizeTable(journals=false,rows=wkPrizes){
  return `<ol class="wkPrizeRows">${rows.map(([title,name,mag])=>`<li><b>${journals?'《'+mag+'》':title}</b><span>${name} · 《${journals?title:mag}》</span></li>`).join('')}</ol>`;
}
function wkDirectoryBody(n){
  if(n===0)return `<h2>${wkCallExpired()?'已结束':'征稿中'}</h2>
    ${wkPaperItem('wkOpenCall()','calendar-days','人民法院纪事','截至 2027 年 6 月 30 日 · 中国作家网')}
    <p class="wkPaperHint">收录中短篇小说、散文、报告文学与影视剧本。点开条目核对投稿材料。</p>${wkSource('court')}`;
  if(n===3)return `<h2>番茄小说 · 2026 年度</h2>
    <p>了解作家福利时，先核对签约类型、作品分类与活动期限，再看更新量、有效天数和例外情形。</p>
    <p class="wkPaperHint">全勤奖励有适用条件。不同年份、不同计划的标准不能直接通用。</p>${wkSource('platform')}`;
  return `<h2>${n===1?'第九届鲁迅文学奖':'获奖短篇刊载于哪些期刊？'}</h2>
    <p class="wkPaperHint">${n===1?'短篇小说奖 · 2022 至 2025 年':'按第九届鲁迅文学奖短篇小说获奖名单整理，投稿前请查阅各刊最新约稿说明。'}</p>
    ${wkPrizeTable(n===2)}${wkSource('awards')}`;
}
wkPaperDirs.forEach(([,name],n)=>{
  pages['paperDir'+n]=()=>wkPaperTop(name)+`<main class="wkPaperBody wkGuide">${wkDirectoryBody(n)}${wkAskCard('查询本地收录的选读资料')}</main>`;
});
pages.paperCall=()=>{
  const saved=wkPaperSaved('court'),closed=wkCallExpired();
  const checks=wkCallItems.map((_,i)=>wkPaperSaved('court-'+i)),count=checks.filter(Boolean).length;
  return wkPaperTop('投稿清单',rdIco(saved?'bookmark-check':'bookmark',saved?'取消收藏':'收藏征稿',"wkPaperToggle('court')",saved?'wkMarked':''))+
   `<main class="wkPaperBody wkCall">
    <article class="wkNotice"><div>${ic('calendar-days',16)}${closed?'已截稿':'征稿'} · 散文</div>
      <h1>人民法院纪事</h1><p>人民法院新闻传媒总社 ×《中国作家》</p>
      <strong>${ic('clock-3',15)}2027 年 6 月 30 日截止</strong></article>
    ${wkPaperStatus}<h2>投稿前自查<small aria-live="polite">${count} / 4 项</small></h2>
    <div class="wkCheckBar"><i style="width:${count*25}%"></i></div>
    <p class="wkPaperHint">${closed?'征稿已经结束，本清单仅供回顾。':'散文建议 2,000 至 8,000 字。请对照稿件逐项确认。'}</p>
    ${wkCallItems.map(([t,d],i)=>`<button type="button" class="wkRequire" aria-pressed="${checks[i]}" onclick="wkPaperToggle('court-${i}')">${ic(checks[i]?'circle-check':'circle',22)}<span><b>${t}</b><small>${d}</small></span></button>`).join('')}
    ${count===4?'<p role="status" class="wkPaperHint">已完成本机自查。请核对原文中的完整要求，稿件尚未发送。</p>':''}
    ${wkSource('court')}</main>
    <footer class="wkPaperActions"><button class="wkPill wkSoft" onclick="wkOpenAdvisor()">${ic('sparkles',17)}问周末先生</button>
    <button class="wkPill" onclick="wkVisitSource('court')">看征稿原文 ${ic('arrow-up-right',16)}</button></footer>`;
};

// Numerical questions use the genre's own interval, never the example answer.
const wkFormats=[
  {name:'报告文学',min:5000,max:10000,pattern:/报告文学|纪实文学/},
  {name:'中短篇小说',min:5000,max:35000,pattern:/小说|短篇|中篇/},
  {name:'散文',min:2000,max:8000,pattern:/散文/}
];
const wkQuestions=[
  '我写了一篇 5800 字的散文，能投「人民法院纪事」吗？','发在个人博客上也算发表吗？',
  '哪些短篇获得过鲁迅文学奖？','番茄小说的全勤奖怎么看？','推荐一篇海边的故事',
  '用过 AI 润色还能投吗？','投稿要准备什么材料？','小说的字数范围呢？'
];
const wkAmount=n=>n.toLocaleString('en-US');
function wkCourtAnswer(q,format){
  const count=q.replace(/[,，\s]/g,'').match(/(\d{1,7}(?:\.\d+)?)(万|千|k)?[多余]?字/i);
  const amount=count?Math.round(Number(count[1])*(!count[2]?1:count[2]==='万'?10000:1000)):0;
  let statement;
  if(/剧本|影视|微电影/.test(q)){
    statement='影视稿按类别核对场次、集数与时长，请直接查看启事第二部分「体裁篇幅」。';
    format=null;
  }else if(format){
    const status=amount<format.min?'低于建议下限':amount>format.max?'高于建议上限':'在建议范围内';
    statement=amount?`按${format.name}的篇幅，<strong>${wkAmount(amount)} 字${status}。</strong>还要核对题材和发表经历。`:
      `这次征文的${format.name}建议为 ${wkAmount(format.min)} 至 ${wkAmount(format.max)} 字。`;
  }else statement='散文建议 2,000 至 8,000 字，中短篇小说 5,000 至 35,000 字，报告文学 5,000 至 10,000 字。';
  const reminders=[];
  if(/发表|首发|博客|社交|发过|朋友圈|公众号|公开/.test(q))reminders.push('个人博客、社交平台和纸刊上的公开发表都算。已经公开的作品不符合这次的首发要求。');
  if(/AI|智能|润色|辅助|生成/i.test(q))reminders.push('主办方明确拒绝 AI 生成或辅助创作的内容，包括用 AI 润色的稿件。');
  if(/附件|准备|材料|邮箱|邮件|格式|简介|怎么投/.test(q))reminders.push(wkCallItems[3][1]+' 请在原文中确认对应体裁的收件邮箱。');
  const closed=wkCallExpired();
  const intro=reminders.length&&!amount?reminders.shift():statement;
  const card=`<section class="wkAnswerCard"><div><b>人民法院纪事</b><small>${format?.name||'征文'}</small></div>
    <dl>${format?`<dt>建议字数</dt><dd>${wkAmount(format.min)} 至 ${wkAmount(format.max)} 字</dd>`:''}
    <dt>截稿日期</dt><dd>2027 年 6 月 30 日</dd></dl>
    <button onclick="wkOpenCall()">核对投稿条件 ${ic('arrow-right',16)}</button></section>`;
  return `<p>${closed?'<strong>这次征文已截止。</strong>':''}${intro}</p>${card}
    <p>${reminders.join('')||'这次征文关注法院工作与司法实践。来稿须独立原创、未经公开发表，主办方也明确排除了 AI 辅助创作。'}</p>${wkSource('court')}`;
}
function wkAskResult(raw,previous){
  const q=raw.normalize('NFKC'),mentions=wkPrizes.filter(row=>row.some(name=>q.includes(name)));
  if(/番茄|平台|福利|全勤|月薪|收入/.test(q))return {topic:'platform',html:`<p>本地收录了番茄小说的 2026 年度福利说明。全勤有考核条件，不能直接当作月薪。请按作品签约类型核对活动时间、日更、有效字数与例外条款。</p>${wkSource('platform')}`,options:[2,4]};
  if(mentions.length||/获奖|文学奖|鲁迅|期刊|刊物/.test(q)){
    const journal=/期刊|刊物|发表在哪/.test(q);
    return {topic:'awards',html:`<p>第九届鲁迅文学奖短篇小说奖${mentions.length?'中，与你的问题相关的有':'共五篇'}。</p>${wkPrizeTable(journal,mentions.length?mentions:wkPrizes)}${wkSource('awards')}`,options:[4,3]};
  }
  const found=wkShorts.filter(b=>q.includes(b.title)||q.includes(b.author));
  if(found.length||/读什么|荐读|推荐|看什么|海边|书单|选书|想读/.test(q)){
    const books=found.length?found:/山|信件|自然/.test(q)?[wkShorts[1],wkShorts[4]]:/夜|飞行/.test(q)?[wkShorts[5]]:/时间|雨|亲情/.test(q)?[wkShorts[2]]:[wkShorts[3],wkShorts[0]];
    return {topic:'stories',html:'<p>为你选好了短篇。点书封就能读，也可以留个书签再回来。</p>'+books.slice(0,3).map(b=>wkPaperVolume(b,rdText(b,0).split('\n')[0].slice(0,54))).join(''),options:[2,0]};
  }
  const format=wkFormats.find(f=>f.pattern.test(q));
  if(format||/投稿|征文|法院|启事|截止|截稿|字数|首发|发过|发表|博客|润色|AI|剧本|能投|怎么投|材料|创作要求|个人简介|公众号|发在/i.test(q)||
      (previous?.topic==='court'&&/字|时间|准备|多少|公开|可以吗|格式|邮件|辅助|要求|邮箱|社交|朋友圈/.test(q))){
    const type=format||previous?.format;
    return {topic:'court',format:type,html:wkCourtAnswer(q,type),options:/博客|首发|发表/.test(q)?[5,6]:/润色|AI/i.test(q)?[1,6]:[1,5]};
  }
  return {topic:'unknown',html:'<p>当前资料里没找到能回答这个问题的内容。可以查随身短篇、鲁迅文学奖、番茄小说福利，或「人民法院纪事」的投稿要求。</p>',options:[0,2,3,4]};
}

function wkChatChoices(indices){
  return `<div class="wkChatPicks">${indices.map(i=>`<button onclick="wkAskQuestion(wkQuestions[${i}])">${wkQuestions[i]}${ic('arrow-up-right',14)}</button>`).join('')}</div>`;
}
function wkAskQuestion(input){
  const q=String(input).trim().slice(0,360);
  if(!q||!acSessionActive()||current!=='paperChat')return;
  const last=wkChatTurns[wkChatTurns.length-1];
  const answer=wkAskResult(q,last);
  wkChatTurns.push({q,...answer});
  if(wkChatTurns.length>30)wkChatTurns.shift();
  const output=document.getElementById('wkConversation');
  output.innerHTML=wkChatLog();
  document.getElementById('wkChatInput').value='';
  document.getElementById('wkChatInput').blur();
  wkChatScroll();
}
function wkChatScroll(){
  const region=document.getElementById('wkConversation');
  const last=region?.querySelector('.wkTurn:last-child');
  if(last)region.scrollTop=last.offsetTop;
}
function wkChatLog(){
  if(!wkChatTurns.length){
    const inStudio=wkPaperStack.some(e=>['studio','editor','paperCall','paperDir0'].includes(e.page));
    return `<div class="wkChatStart">${wkBoat(60)}<h1>你好，我是周末先生</h1>
      <p>想读一篇故事，还是为作品找个去处？<br>我可以帮你查阅本机收录的资料。</p></div>
      <h2>试着问问</h2>${wkChatChoices(inStudio?[0,6,1,3]:[0,4,2,3])}
      <p class="wkPaperHint">资料版本 · 2026 年 12 月<br>收录 6 篇短篇、1 则征文、1 届文学奖和 1 份平台资料。</p>`;
  }
  return wkChatTurns.map((t,i)=>`<article class="wkTurn" id="wkTurn${i}">
    <div class="wkQuestion"><span>${rdEsc(t.q)}</span></div>
    <div class="wkAnswerName">${wkBoat(30)} 周末先生 <small>· 本地问答</small></div>
    ${t.html}${i===wkChatTurns.length-1?wkChatChoices(t.options):''}</article>`).join('');
}
pages.paperChat=()=>wkPaperTop('周末先生',rdIco('history','本次提问',"wkPaperStart('paperHistory')"))+
  `<main class="wkPaperBody wkConversation" id="wkConversation" aria-live="polite">${wkChatLog()}</main>
   <footer class="wkChatFoot"><form onsubmit="event.preventDefault();wkAskQuestion(this.elements.question.value)">
    ${ic('sparkles',19)}<input id="wkChatInput" name="question" placeholder="问问周末先生…" aria-label="输入问题" autocomplete="off" maxlength="360" required enterkeyhint="send">
    <button type="submit" aria-label="发送问题">${ic('arrow-up',20)}</button>
   </form><small>本地资料问答，投稿规则请以原文为准</small></footer>`;
function wkReturnToTurn(index){
  wkPaperBack();
  const el=document.getElementById('wkTurn'+index);
  if(el)el.parentElement.scrollTop=el.offsetTop;
}
pages.paperHistory=()=>wkPaperTop('本次提问')+`<main class="wkPaperBody">
  <p class="wkPaperHint">最多保留本次使用的 30 条提问。切换账号或关闭进程后清空。</p>
  ${wkChatTurns.map(({q},i)=>wkPaperItem('wkReturnToTurn('+i+')','messages-square',q)).reverse().join('')||'<h2>暂时没有提问</h2>'}
  ${wkChatTurns.length?'<button class="wkPill wkSoft" onclick="wkChatTurns=[];wkPaperBack()">清空对话</button>':''}</main>`;
