const tabList = document.querySelector('.tabs');
const tabs = [...tabList.querySelectorAll('a')];
const panels = tabs.map(tab => document.querySelector(tab.hash));

function selectFeature(index) {
  tabs.forEach((tab, i) => {
    tab.setAttribute('aria-selected', String(i === index));
    tab.tabIndex = i === index ? 0 : -1;
    panels[i].hidden = i !== index;
  });
}

tabList.setAttribute('role', 'tablist');
tabs.forEach((tab, index) => {
  const panel = panels[index];
  tab.id = 'tab-' + panel.id;
  tab.setAttribute('role', 'tab');
  tab.setAttribute('aria-controls', panel.id);
  panel.setAttribute('role', 'tabpanel');
  panel.setAttribute('aria-labelledby', tab.id);
  tab.addEventListener('click', event => {
    event.preventDefault();
    selectFeature(index);
    history.replaceState(null, '', tab.hash);
  });
  tab.addEventListener('keydown', event => {
    const keys = { ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1 };
    if (!Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    tabs[keys[event.key]].click();
    tabs[keys[event.key]].focus();
  });
});
function syncHash() {
  const index = tabs.findIndex(tab => tab.hash === location.hash);
  if (index >= 0) selectFeature(index);
}
selectFeature(0);
syncHash();
addEventListener('hashchange', syncHash);

const viewer = document.querySelector('#viewer');
if (typeof viewer.showModal === 'function') {
  document.querySelectorAll('figure > a').forEach(link => {
    link.addEventListener('click', event => {
      event.preventDefault();
      const img = viewer.querySelector('img');
      img.src = link.href;
      img.alt = link.querySelector('img').alt;
      viewer.querySelector('p').textContent = link.parentNode.querySelector('figcaption').firstChild.textContent.trim();
      viewer.showModal();
      document.body.style.overflow = 'hidden';
    });
  });
  viewer.querySelector('button').addEventListener('click', () => viewer.close());
  viewer.addEventListener('click', event => {
    if (event.target !== viewer) return;
    const r = viewer.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) viewer.close();
  });
  viewer.addEventListener('close', () => { document.body.style.overflow = ''; });
}

const qr=document.querySelector('.qr');
const qrView=document.getElementById('qr-view');
if(typeof qrView.showModal==='function'){
  qr.hidden=false;
  qr.addEventListener('click',()=>qrView.showModal());
  qrView.querySelector('button').addEventListener('click',()=>qrView.close());
  qrView.addEventListener('click',event=>{
    if(event.target!==qrView)return;
    const r=qrView.getBoundingClientRect();
    if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)qrView.close();
  });
}
