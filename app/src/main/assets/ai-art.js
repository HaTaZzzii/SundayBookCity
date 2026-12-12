'use strict';

// Keep unaccepted pictures in the open sheet, scoped to the initiating author and work.
let wkArt = null;

function wkArtActive(view) {
  return view && wkArt === view && acSessionActive() && view.session === acSession &&
    view.owner === acLocalKey(wrStorageKey) && current === view.origin &&
    (view.kind === 'cover' ? wrCoverDraft === view.draft : wrBook()?.id === view.bookId);
}
function wkArtClose() {
  const view = wkArt;
  if (!view) return;
  wkArt = null;
  view.request?.abort();
  view.dialog.close();
  view.dialog.remove();
}
function wkArtHandleBack() {
  if (!wkArt) return false;
  wkArtClose();
  return true;
}
function wkArtAfterRender() {
  const view = wkArt;
  if (!view) return;
  if (!wkArtActive(view)) { wkArtClose(); return; }
  if (view.kind === 'character' && view.bookRef !== wrBook()) {
    const old = view.bookRef;
    view.bookRef = wrBook();
    if (drSameCharacters(old.characters,view.bookRef.characters)) return;
    const ids = new Set((view.bookRef.characters || []).map(item=>item.id));
    if (view.saved && !ids.has(view.saved)) { view.saved = '';view.image = ''; }
    if (view.selected && !ids.has(view.selected)) view.selected = '';
    wkArtPaint(view);
  }
}
function wkOpenArt(kind) {
  const cover = kind === 'cover';
  if (!acSessionActive() || !wrEnsureAccount() || (cover ? !wrCoverDraft : !wrBook())) return;
  wkArtClose();
  const dialog = document.createElement('dialog');
  dialog.className = 'wkAiSheet wkArtSheet';
  dialog.setAttribute('aria-labelledby', 'wk-art-title');
  dialog.addEventListener('cancel', event => { event.preventDefault(); wkArtClose(); });
  const view = {kind, draft:wrCoverDraft, bookRef:wrBook(), bookId:wrBook()?.id, origin:current,
    session:acSession, owner:acLocalKey(wrStorageKey), dialog, prompt:'', image:'', imagePrompt:'',
    selected:'', saved:'', message:'', request:null};
  wkArt = view;
  document.body.append(dialog);
  wkArtPaint(view);
  dialog.showModal();
  dialog.querySelector('.wkArtClose').focus();
}

function wkArtPaint(view) {
  if (!wkArtActive(view)) return;
  const character = view.kind === 'character';
  const canGenerate = wkAiAvailable();
  const gallery = character ? (wrBook().characters || []) : [];
  const counter = character && document.querySelector('[data-art-count]');
  if (counter) counter.textContent = gallery.length ? gallery.length + ' 张' : '';
  const selected = gallery.find(item => item.id === view.selected);
  const photo = selected?.image || view.image;
  const caption = selected?.prompt || view.imagePrompt;
  const header = `<header class="wkArtHead"><h2 id="wk-art-title">${wkSpark()}${character ? '人物图' : 'AI 生成封面'}</h2>
    <button autofocus type="button" class="wkArtClose" onclick="wkArtClose()" aria-label="关闭">关闭</button></header>`;
  if (view.request) {
    view.dialog.innerHTML = header + '<div class="wkArtContent">'+wkAiLoading(view.kind)+
      '<button class="wkAiCancel" type="button" onclick="wkArtCancel()">取消生成</button></div>';
    view.dialog.scrollTop = 0;
    return;
  }
  view.dialog.innerHTML = header + `<div class="wkArtContent">
    ${canGenerate ? `<form onsubmit="event.preventDefault();wkArtGenerate()">
      <label for="wk-art-prompt">${character ? '人物描述' : '封面描述'}</label>
      <textarea id="wk-art-prompt" maxlength="1200" rows="3" required placeholder="${character ? '外貌、衣着、神情与画风' : '画面主体、色调与画风'}" oninput="wkArt.prompt=this.value">${wrEsc(view.prompt)}</textarea>
      ${wkPromptChips('wk-art-prompt')}
      <div class="wkArtGenerateRow"><small>仅将这段描述发给豆包</small>
      <button class="secondary" type="submit">${photo ? '再生成一张' : '生成预览'}</button></div></form>` : ''}
    <p class="wkArtNotice" role="status">${wrEsc(view.message)}</p>
    ${photo ? `<figure class="wkArtPreview ${character ? 'portrait' : 'jacket'}"><img alt="${character ? 'AI 生成人物图' : 'AI 生成封面'}"></figure>
      ${selected ? '<p class="wkArtCaption">'+wrEsc(caption)+'</p>' : ''}
      <div class="wkArtActions">
        ${!character ? '<button type="button" class="primary" onclick="wkArtUse()">选为封面</button>' :
          `<button type="button" class="primary" onclick="wkArtUse()" ${selected || view.saved ? 'disabled' : ''}>${selected || view.saved ? '已收入作品' : '收入作品'}</button>
           <button type="button" class="secondary" onclick="wkArtSavePhone()" ${wrFileRequest ? 'disabled' : ''}>保存到手机</button>`}
      </div>` : ''}
    ${gallery.length ? `<section class="wkArtGallery"><h3>作品人物图 <small>${gallery.length}</small></h3><div class="wkArtGrid">${gallery.map(item =>
      '<button type="button" onclick="wkArtSelect(\''+item.id+'\')" aria-label="'+wrEsc(item.prompt)+'" aria-pressed="'+(item.id===view.selected)+'"><img loading="lazy" alt="" src="'+item.image+'"><span>'+wrEsc(item.prompt)+'</span></button>').join('')}</div>
      ${selected ? '<button type="button" class="wkArtRemove" onclick="wkArtRemove()">移除选中的人物图</button>' : ''}</section>` : ''}</div>`;
  if (photo) view.dialog.querySelector('.wkArtPreview img').src = photo;
}

function wkArtCancel() {
  const view = wkArt;
  if (!view?.request) return;
  view.request.abort();
  view.request = null;
  wkArtPaint(view);
}

async function wkArtGenerate() {
  const view = wkArt;
  if (!wkArtActive(view) || view.request || !wkAiAvailable()) return;
  const prompt = view.prompt.trim();
  if (!prompt || prompt.length > 1200) {
    view.message = '请输入 1–1200 字的画面描述。';wkArtPaint(view);return;
  }
  const request = new AbortController();
  const current = () => wkArtActive(view) && view.request===request;
  view.request = request;view.message = '';wkArtPaint(view);
  try {
    const result = await wkAiRequest('image', {kind:view.kind, prompt}, request.signal);
    if (!current()) return;
    const image = await wkArtPrepare(result?.image,view.kind);
    if (!current()) return;
    view.image = image;
    view.imagePrompt = prompt;
    view.selected = '';view.saved = '';
  } catch (error) {
    if (current()) view.message = error.message || '生成失败，请稍后重试。';
  } finally {
    if (current()) { view.request = null; wkArtPaint(view); }
  }
}

// Resize once before a result can enter an account's existing atomic manuscript snapshot.
async function wkArtPrepare(data,kind) {
  if (typeof data !== 'string' || data.length > 12*1024*1024 ||
      !/^data:image\/(jpeg|png|webp);base64,/.test(data)) throw Error('无法读取生成的图片。');
  const img = new Image();
  await new Promise((resolve,reject) => {
    img.onload = resolve;img.onerror = () => reject(Error('生成的图片无法解码。'));img.src = data;
  });
  const cover = kind === 'cover';
  const width = img.naturalWidth, height = img.naturalHeight;
  if (!width || !height || width*height > 20_000_000) throw Error('生成的图片尺寸无法处理。');
  const canvas = document.createElement('canvas');
  const scale = cover ? Math.min(360/width,510/height) : Math.min(1,1280/Math.max(width,height));
  const drawWidth = Math.max(1,Math.round(width*scale));
  const drawHeight = Math.max(1,Math.round(height*scale));
  canvas.width = cover ? 360 : drawWidth;
  canvas.height = cover ? 510 : drawHeight;
  const ctx = canvas.getContext('2d');
  // Preserve the complete illustration, including the provider's visible watermark.
  ctx.fillStyle = '#f6f3eb';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(img,(canvas.width-drawWidth)/2,(canvas.height-drawHeight)/2,drawWidth,drawHeight);
  for (const quality of [.9,.78,.65,.5,.35]) {
    const output = canvas.toDataURL('image/jpeg',quality);
    if (wrValidPhoto(output)) return output;
  }
  if (!cover) {
    const small = document.createElement('canvas');
    small.width = Math.max(1,Math.round(canvas.width/2));small.height = Math.max(1,Math.round(canvas.height/2));
    small.getContext('2d').drawImage(canvas,0,0,small.width,small.height);
    const output = small.toDataURL('image/jpeg',.6);
    if (wrValidPhoto(output)) return output;
  }
  throw Error('图片体积过大，请重新生成。');
}

function wkArtUse() {
  const view = wkArt;
  if (!wkArtActive(view) || !view.image || view.request || view.selected || view.saved) return;
  if (view.kind === 'cover') {
    view.draft.coverImage = view.image;
    wkArtClose();
    document.querySelector('.wrNewCover').innerHTML = wrCoverControls();
    document.getElementById('wr-cover-note').textContent = '已选用，保存作品后生效。';
    return;
  }
  const book = wrBook(), items = book.characters || [];
  if (items.length >= 12) {
    view.message = '每部作品可收录 12 张人物图。可保存到手机，或移除一张再收录。';wkArtPaint(view);return;
  }
  const id = wrId();
  book.characters = [{id,prompt:view.imagePrompt,image:view.image}, ...items];
  book.edited = wrTouch(book);
  if (!wrPersist(false)) view.message = '本机保存失败，请检查剩余空间。';
  else { view.saved=id;view.selected=id;view.message='已收入这部作品。'; }
  wkArtPaint(view);
}
function wkArtSelect(id) {
  const view = wkArt;
  if (!wkArtActive(view) || view.request || !wrBook()?.characters?.some(item=>item.id===id)) return;
  view.selected = id;view.message = '';wkArtPaint(view);
  view.dialog.querySelector('.wkArtPreview')?.scrollIntoView({block:'nearest'});
}
function wkArtRemove() {
  const view = wkArt;
  if (!wkArtActive(view) || view.request || !view.selected || !confirm('从这部作品中移除这张人物图？')) return;
  const book = wrBook();
  book.characters = (book.characters || []).filter(item=>item.id!==view.selected);
  book.edited = wrTouch(book);
  if (!wrPersist(false)) view.message = '移除失败，请重试。';
  else {
    if (view.saved===view.selected) { view.saved='';view.image=''; }
    view.selected='';view.message='已移除人物图。';
  }
  wkArtPaint(view);
}
function wkArtSavePhone() {
  const view = wkArt;
  if (!wkArtActive(view) || view.kind!=='character' || wrFileRequest || view.request) return;
  const book=wrBook(), item=(book.characters||[]).find(item=>item.id===view.selected);
  const photo = item?.image || view.image;
  if (!wrValidPhoto(photo)) return;
  const filename=wrFileName({title:book.title+'-人物图'},'jpg');
  wrFileRequest = {kind:'characterImage', bookId:book.id, selected:item?.id || '', owner:wrOwnerKey, filename};
  try { Android.createDocument(filename,'image/jpeg',photo,wrOwnerKey); }
  catch { window.documentSaved(false,'系统文件选择器未能打开。'); }
}
function wkArtResumeExport(req) {
  if (!wrEnsureAccount() || !wrSelectBook(req.bookId)) {
    wrFileRequest = null;
    return false;
  }
  wrFileRequest = req;
  go('chapters');wkOpenArt('character');
  if (req.selected) wkArtSelect(req.selected);
  return true;
}
function wkArtExportDone(req,ok,message) {
  if (wkArtActive(wkArt) && wkArt.kind==='character' && wkArt.bookId===req.bookId) {
    wkArt.message=ok ? '人物图已保存到手机。' : message || '已取消保存。';
    wkArtPaint(wkArt);
  }
}
