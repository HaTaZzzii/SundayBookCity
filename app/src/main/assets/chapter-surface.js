// Each hard return is a paragraph. Native selection, wrapping, undo and the IME
// work in one editable surface. The gutter and indentation exist only in CSS.
function wrSurfaceMarkup(text) {
  const paragraphs = text.split(/\r\n?|\n/).map(line => '<div>' + (wrEsc(line) || '<br>') + '</div>').join('');
  return '<div class="wrSurface" id="wr-text" contenteditable="true" role="textbox" aria-multiline="true" ' +
    'aria-label="章节正文" aria-placeholder="从这里写下正文…" data-empty="' + !text + '" ' +
    'onbeforeinput="wrSurfaceBeforeInput(event)" oninput="wrSurfaceInput(this)" ' +
    'onpaste="wrSurfacePaste(event)" ondrop="event.preventDefault()" ' +
    'oncopy="wrSurfaceCopy(event)" oncut="wrSurfaceCopy(event)">' + paragraphs + '</div>';
}

function wrSurfaceBlock(node) {
  return node.nodeName === 'DIV' || node.nodeName === 'P';
}

function wrSurfaceText(parent) {
  // Blink represents an empty paragraph with a placeholder <br>. A block
  // separator is one newline even when one or both paragraphs are empty.
  const parts = [];
  let inline = '', hasInline = false;
  for (const node of parent.childNodes) {
    if (wrSurfaceBlock(node)) {
      if (hasInline) { parts.push(inline); inline = ''; hasInline = false; }
      parts.push(wrSurfaceText(node));
    } else {
      hasInline = true;
      if (node.nodeType === 3) inline += node.data;
      else if (node.nodeName === 'BR') {
        if (node.nextSibling && !wrSurfaceBlock(node.nextSibling)) inline += '\n';
      } else if (node.nodeType === 1) inline += wrSurfaceText(node);
    }
  }
  if (hasInline) parts.push(inline);
  return parts.join('\n');
}

function wrSurfaceBeforeInput(event) {
  if (event.inputType.startsWith('format') || event.inputType === 'insertFromDrop') {
    event.preventDefault();
  } else if (event.inputType === 'insertLineBreak' && event.cancelable) {
    // Keep Shift+Enter and virtual-keyboard line breaks in the same block
    // representation as Enter. The native command retains the undo history.
    event.preventDefault();
    document.execCommand('insertParagraph');
  }
}

function wrSurfacePaste(event) {
  event.preventDefault();
  const plain = event.clipboardData?.getData('text/plain');
  if (plain) document.execCommand('insertText', false, plain.replace(/\r\n?/g, '\n'));
}

function wrSurfaceCopy(event) {
  const selection = window.getSelection();
  const editor = event.currentTarget;
  if (!event.clipboardData || !selection?.rangeCount || selection.isCollapsed ||
      !editor.contains(selection.anchorNode) || !editor.contains(selection.focusNode)) return;
  const range = selection.getRangeAt(0);
  event.preventDefault();
  event.clipboardData.setData('text/plain', wrSurfaceText(range.cloneContents()));
  if (event.type === 'cut') document.execCommand('delete');
}

function wrSurfaceInput(editor) {
  // Selecting all and deleting can leave bare text in the first paragraph.
  // Annotate its gutter without replacing any text nodes under the IME.
  editor.dataset.firstInline = String(!editor.firstChild || !wrSurfaceBlock(editor.firstChild));
  wrTyping();
}

// Keep a place only for the open preview. The editor is rebuilt when returning,
// so store plain-text offsets rather than ranges pointing at the previous DOM.
let wrEditorPlace = null;
function wrRememberPreviewPlace(button) {
  const scroll = document.querySelector('.wrDeskScroll');
  if (!scroll) return;
  const field = document.getElementById('wr-text');
  const selection = window.getSelection();
  const range = button?.editPosition?.range || (selection?.rangeCount ? selection.getRangeAt(0) : null);
  const place = {owner:wrOwnerKey, chapter:wrEditingId, top:scroll.scrollTop};
  if (button?.editPosition?.field?.id === 'wr-title') {
    const {start,end,direction} = button.editPosition;
    place.title = {start,end,direction};
  } else if (range && field.contains(range.commonAncestorContainer)) {
    const prefix = document.createRange();
    prefix.selectNodeContents(field);
    prefix.setEnd(range.startContainer, range.startOffset);
    place.start = wrSurfaceText(prefix.cloneContents()).length;
    if (range.collapsed) place.end = place.start;
    else {
      prefix.setEnd(range.endContainer, range.endOffset);
      place.end = wrSurfaceText(prefix.cloneContents()).length;
    }
  }
  wrEditorPlace = place;
}

function wrEditorPoint(field, offset) {
  // Freshly rendered paragraphs contain a single text node or an empty <br>.
  for (const paragraph of field.children) {
    const text = paragraph.firstChild;
    const length = text.nodeType === 3 ? text.length : 0;
    if (offset <= length) return [length ? text : paragraph, offset];
    offset -= length + 1;
  }
  return [field, field.childNodes.length];
}

function wrRestorePreviewPlace() {
  const place = wrEditorPlace;
  wrEditorPlace = null;
  const scroll = document.querySelector('.wrDeskScroll');
  if (!scroll || !place || place.owner !== wrOwnerKey || place.chapter !== wrChapterId) return;
  if (place.title) {
    const title = document.getElementById('wr-title');
    title.focus({preventScroll:true});
    title.setSelectionRange(place.title.start,place.title.end,place.title.direction);
  } else if (place.start !== undefined) {
    const field = document.getElementById('wr-text');
    if (place.sentence) {
      wrFocusSentence(field,scroll,place.start,place.sentence);
      return;
    }
    const selection = window.getSelection();
    selection.setBaseAndExtent(...wrEditorPoint(field, place.start), ...wrEditorPoint(field, place.end));
  }
  scroll.scrollTop = place.top;
}

function wrFocusSentence(field,scroll,start,sentence) {
  const [node,offset] = wrEditorPoint(field,start);
  if (node.nodeType !== 3 || !node.data.startsWith(sentence,offset)) return;
  const range = document.createRange();
  range.setStart(node,offset);
  range.setEnd(node,offset+sentence.length);
  // Keep the selection collapsed so the first keystroke cannot replace the sentence.
  field.focus({preventScroll:true});
  window.getSelection().collapse(node,offset);
  const first = range.getClientRects()[0];
  if (first) scroll.scrollTop += first.top - scroll.getBoundingClientRect().top - scroll.clientHeight * .28;

  const paragraph = node.parentElement;
  const highlight = CSS.highlights && window.Highlight ? new Highlight(range) : null;
  if (highlight) CSS.highlights.set('wk-edit-sentence',highlight);
  else paragraph.classList.add('wrEditParagraph');
  const events = ['beforeinput','input','pointerdown','blur'];
  const clear = () => {
    clearTimeout(timer);
    for (const event of events) field.removeEventListener(event,clear);
    if (highlight && CSS.highlights.get('wk-edit-sentence') === highlight) CSS.highlights.delete('wk-edit-sentence');
    else if (!highlight) paragraph.classList.remove('wrEditParagraph');
  };
  const timer = setTimeout(clear,3500);
  for (const event of events) field.addEventListener(event,clear);
}
