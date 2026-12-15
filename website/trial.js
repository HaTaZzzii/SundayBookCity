(() => {
  'use strict';
  const trial = document.querySelector('#trial .wrap');
  if (!trial || typeof trialBooks === 'undefined' || !trialBooks.length) return;
  const key = 'weekend.trial.v1';
  const state = {book:trialBooks[0].id, size:1, dark:false, positions:{}};
  let local = true, saveTimer, frame;
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '{}') || {};
    if (trialBooks.some(b=>b.id===saved.book)) state.book=saved.book;
    if ([0,1,2,3].includes(saved.size)) state.size=saved.size;
    state.dark=saved.dark===true;
    for (const {id} of trialBooks) {
      const pos = saved.positions?.[id];
      if (Number.isInteger(pos?.at) && pos.at>=0 && Number.isFinite(pos.offset) && pos.offset>=0 && pos.offset<=1 &&
          Number.isInteger(pos.percent) && pos.percent>=0 && pos.percent<=100) state.positions[id]=pos;
    }
  } catch (error) {
    // Malformed old preferences can be replaced. Private browsing may forbid persistence entirely.
    local=error instanceof SyntaxError;
  }
  function save() {
    clearTimeout(saveTimer);
    if (!local) return;
    try { localStorage.setItem(key,JSON.stringify(state)); }
    catch { local=false; updateHint(); }
  }
  const icon = path => `<svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19"><path d="${path}"/></svg>`;
  const arrow = icon('M4 12h16m-7-7 7 7-7 7');
  const moon = icon('M20.8 13.8A9 9 0 1 1 10.2 3.2a7.5 7.5 0 0 0 10.6 10.6Z');
  const sun = icon('M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0Zm-5-10v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5');
  const tools = `<div class="sample-tools" role="group" aria-label="阅读外观">
    <button type="button" data-change="-1" aria-label="缩小字号">A−</button>
    <button type="button" data-change="1" aria-label="放大字号">A+</button>
    <button type="button" data-theme aria-label="夜间阅读"></button>
  </div>`;
  const reader = document.createElement('dialog');
  const isOpen=()=>reader.hasAttribute('open');
  reader.id='sample-reader';
  reader.setAttribute('aria-labelledby','sample-title');
  reader.innerHTML=`<div class="sample-bar">
      <h2 id="sample-title"></h2>${tools}
      <button type="button" class="sample-close" aria-label="关闭阅读器">${icon('M5 5l14 14M19 5 5 19')}</button>
    </div>
    <div class="sample-scroll" tabindex="0" role="region" aria-label="短篇正文">
      <article class="sample-prose"></article>
      <div class="sample-end">
        <button type="button" data-end>读完，返回书架</button>
        <button type="button" data-next><span></span>${arrow}</button>
      </div>
    </div>
    <div class="sample-bar sample-bottom">
      <select aria-label="跳转章节"></select>
      <progress max="100" value="0" aria-label="阅读进度"></progress>
      <span class="sample-percent"></span>
    </div>`;
  document.body.appendChild(reader);
  trial.innerHTML=`<div class="sample-heading grid grid--top">
      <h2 class="span-5">三篇在线试读</h2><p class="span-6 start-7"></p>
    </div>
    <div class="ui-reader ui app app-frame fill" data-visual role="group" aria-label="短篇阅读器">
      <div class="sample-shelf app__pane app__pane--list" role="group" aria-label="选择试读篇目"></div>
      <div class="sample-paper app__pane app__pane--open">
        <div class="sample-bar">
          <div class="sample-byline"></div>${tools}
        </div>
        <div class="sample-prose" aria-live="polite" aria-atomic="true"></div>
        <div class="sample-actions">
          <button type="button" class="sample-read btn btn--primary" aria-haspopup="dialog"><span></span>${arrow}</button>
          <button type="button" class="sample-reset" aria-haspopup="dialog">从头读</button>
        </div>
      </div>
    </div>`;
  const shelf=trial.querySelector('.sample-shelf');
  const paper=trial.querySelector('.sample-paper');
  const preview=paper.querySelector('.sample-prose');
  const viewport=reader.querySelector('.sample-scroll');
  const article=reader.querySelector('article');
  const selector=reader.querySelector('select');
  const read=paper.querySelector('.sample-read');
  const reset=paper.querySelector('.sample-reset');
  const current=()=>trialBooks.find(b=>b.id===state.book);
  const nextBook=()=>trialBooks[(trialBooks.indexOf(current())+1)%trialBooks.length];
  const textNode=(tag,value)=>{
    const node=document.createElement(tag);
    node.textContent=value;
    return node;
  };
  function updateHint() {
    trial.querySelector('.sample-heading p').textContent=local?'阅读进度仅保存在此浏览器':'浏览器未开启存储，阅读进度仅在本页有效';
  }
  function appearance() {
    for (const box of [reader,paper]) {
      box.dataset.size=state.size;
      box.classList.toggle('sample-dark',state.dark);
      box.querySelector('[data-change="-1"]').disabled=state.size===0;
      box.querySelector('[data-change="1"]').disabled=state.size===3;
      const toggle=box.querySelector('[data-theme]');
      toggle.innerHTML=state.dark?sun:moon;
      toggle.title=state.dark?'切换日间模式':'切换夜间模式';
      toggle.setAttribute('aria-pressed',String(state.dark));
    }
  }
  const bookButtons = trialBooks.map(book=>{
    const button=document.createElement('button');
    button.type='button';
    button.dataset.book=book.id;
    const jacket=document.createElement('img');
    const covers={'sample-mountain':1,'sample-ferry':2,'sample-clock':3};
    jacket.src='assets/v120/trial'+covers[book.id]+'.webp';
    jacket.width=120;
    jacket.height=180;
    jacket.alt='';
    jacket.loading='lazy';
    jacket.className='sample-jacket';
    jacket.setAttribute('aria-hidden','true');
    button.append(jacket,textNode('strong',book.title),document.createElement('small'));
    button.insertAdjacentHTML('beforeend',icon('M9 5l7 7-7 7'));
    button.addEventListener('click',()=>{
      state.book=book.id;
      refresh();
      save();
    });
    shelf.appendChild(button);
    return button;
  });
  function refresh() {
    const book=current(),chapter=book.sections[0];
    for (const [i,button] of bookButtons.entries()) {
      const b=trialBooks[i],pos=state.positions[b.id];
      button.setAttribute('aria-pressed',String(b===book));
      button.querySelector('small').textContent=pos?.percent===100?'已读完':pos?.percent?'已读 '+pos.percent+'%':b.sections.length+' 章';
    }
    paper.querySelector('.sample-byline').textContent=book.author+' 著';
    const opening=chapter.paragraphs.slice(0,3);
    if (opening.length===3 && opening.join('').length>90) opening.pop();
    preview.replaceChildren(textNode('h3',chapter.title),...opening.map(p=>textNode('p',p)));
    const percent=state.positions[book.id]?.percent||0;
    read.querySelector('span').textContent=percent===100?'重新阅读':percent?'继续阅读':'阅读全文';
    reset.hidden=!percent || percent===100;
    updateHint();
  }

  // Keep a paragraph and fractional offset so text scaling and screen rotation preserve the passage.
  let lines=[],headings=[];
  function updateProgress() {
    if (!isOpen()) return;
    const top=viewport.scrollTop,range=viewport.scrollHeight-viewport.clientHeight;
    const percent=range<=1 ? 0 : top>=range-1 ? 100 : Math.max(0,Math.min(99,Math.round(top/range*100)));
    let at=0,chapter=0;
    while (lines[at+1] && lines[at+1].offsetTop<=top) at++;
    while (headings[chapter+1] && headings[chapter+1].offsetTop<=top+6) chapter++;
    const span=(lines[at+1]?.offsetTop??viewport.scrollHeight)-lines[at].offsetTop;
    const offset=Math.max(0,Math.min(1,(top-lines[at].offsetTop)/Math.max(1,span)));
    state.positions[state.book]={at,offset,percent};
    selector.selectedIndex=percent===100 ? headings.length-1 : chapter;
    reader.querySelector('progress').value=percent;
    reader.querySelector('.sample-percent').textContent=percent+'%';
    clearTimeout(saveTimer);
    saveTimer=setTimeout(save,220);
  }
  function restore(pos) {
    if (!isOpen()) return;
    if (!pos?.percent || !lines[pos.at]) viewport.scrollTop=0;
    else if (pos.percent===100) viewport.scrollTop=viewport.scrollHeight;
    else {
      const start=lines[pos.at].offsetTop,end=lines[pos.at+1]?.offsetTop??viewport.scrollHeight;
      viewport.scrollTop=start+pos.offset*(end-start);
    }
    updateProgress();
  }
  function openStory(fromStart) {
    const book=current(),pos=state.positions[state.book];
    reader.querySelector('h2').textContent=book.title;
    article.replaceChildren();
    selector.replaceChildren();
    headings=book.sections.map(({title,paragraphs},i)=>{
      const heading=textNode('h3',title);
      article.append(heading,...paragraphs.map(p=>textNode('p',p)));
      selector.add(new Option('第 '+(i+1)+' 章　'+title,i));
      return heading;
    });
    lines=[...article.children];
    reader.querySelector('[data-next] span').textContent='下一篇《'+nextBook().title+'》';
    if (!isOpen()) {
      document.documentElement.classList.add('sample-reading');
      if (reader.showModal) reader.showModal();
      else reader.setAttribute('open','');
    }
    viewport.focus({preventScroll:true});
    restore(fromStart || pos?.percent===100 ? null : pos);
  }
  function closeStory(finished=false) {
    if (!isOpen()) return;
    updateProgress();
    if (finished===true) state.positions[state.book].percent=100;
    save();
    if (reader.close) reader.close();
    else reader.removeAttribute('open');
    document.documentElement.classList.remove('sample-reading');
    refresh();
    read.focus({preventScroll:true});
  }
  for (const parent of [reader,paper]) {
    parent.querySelector('[data-theme]').addEventListener('click',()=>{
      state.dark=!state.dark;
      appearance();save();
    });
    for (const button of parent.querySelectorAll('[data-change]')) {
      button.addEventListener('click',()=>{
        if (isOpen()) updateProgress();
        state.size=Math.max(0,Math.min(3,state.size+Number(button.dataset.change)));
        appearance();restore(state.positions[state.book]);save();
      });
    }
  }
  read.addEventListener('click',()=>openStory(false));
  reset.addEventListener('click',()=>openStory(true));
  selector.addEventListener('change',()=>{
    const heading=headings[selector.selectedIndex];
    viewport.scrollTop=selector.selectedIndex ? heading.offsetTop : 0;
    updateProgress();
    viewport.focus({preventScroll:true});
  });
  reader.querySelector('.sample-close').addEventListener('click',()=>closeStory());
  reader.querySelector('[data-end]').addEventListener('click',()=>closeStory(true));
  reader.querySelector('[data-next]').addEventListener('click',()=>{
    updateProgress();
    state.positions[state.book].percent=100;
    state.book=nextBook().id;
    openStory(false);save();
  });
  reader.addEventListener('cancel',event=>{event.preventDefault();closeStory();});
  reader.addEventListener('click',event=>{
    if (event.target!==reader) return;
    const bounds=reader.getBoundingClientRect();
    if (event.clientX<bounds.left || event.clientX>bounds.right || event.clientY<bounds.top || event.clientY>bounds.bottom) closeStory();
  });
  viewport.addEventListener('scroll',()=>{
    cancelAnimationFrame(frame);
    frame=requestAnimationFrame(updateProgress);
  },{passive:true});
  addEventListener('resize',()=>restore(state.positions[state.book]));
  addEventListener('pagehide',()=>{if(isOpen()){updateProgress();save();}});
  appearance();refresh();
})();
