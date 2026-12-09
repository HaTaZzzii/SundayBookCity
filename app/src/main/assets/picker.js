'use strict';

// Only a confirmed, centered row changes the caller's value. Navigation and
// Android back can dismiss the wheel independently of the page underneath it.
let wkPicker = null;

function wkClosePicker(scope, restore = true) {
  const p = wkPicker;
  if (!p || (scope && !scope.contains(p.trigger))) return false;
  wkPicker = null;
  p.dialog.close();
  p.dialog.remove();
  p.trigger.setAttribute('aria-expanded','false');
  if (restore && p.trigger.isConnected) {
    if (p.parent && !p.parent.open) p.parent.showModal();
    p.trigger.focus({preventScroll:true});
  }
  return true;
}

function wkOpenPicker(trigger, title, choices, value, apply) {
  if (wkPicker || !trigger?.isConnected || trigger.disabled || !choices.length) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'wkPicker';
  if (trigger.closest('.rdDark')) dialog.classList.add('wkPickerDark');
  if (trigger.closest('.rdMist')) dialog.classList.add('wkPickerMist');
  dialog.setAttribute('aria-labelledby','wk-picker-title');
  dialog.innerHTML = `<div class="wkPickerBody">
    <header>
      <button type="button" data-picker-cancel>取消</button>
      <h2 id="wk-picker-title"></h2>
      <button type="button" data-picker-confirm>确定</button>
    </header>
    <div class="wkPickerFrame">
      <div class="wkPickerWheel" role="listbox" tabindex="0" autofocus
        aria-labelledby="wk-picker-title" aria-orientation="vertical"></div>
    </div>
  </div>`;
  dialog.querySelector('h2').textContent = title;
  const wheel = dialog.querySelector('[role=listbox]');
  const p = wkPicker = {trigger,dialog,parent:trigger.closest('dialog'),update};
  let items = [], selected = -1;
  const height = () => wheel.firstElementChild.getBoundingClientRect().height;
  const bound = index => Math.max(0,Math.min(items.length-1,index));
  const centered = () => bound(Math.round(wheel.scrollTop / height()));

  function highlight(index) {
    if (index === selected) return;
    wheel.children[selected]?.setAttribute('aria-selected','false');
    selected = index;
    const row = wheel.children[index];
    row.setAttribute('aria-selected','true');
    wheel.setAttribute('aria-activedescendant',row.id);
  }
  function move(index) {
    const next = bound(index);
    wheel.scrollTop = next * height();
    highlight(next);
  }
  // Local and cloud voices can arrive in either order while the wheel is open.
  function update(options, current) {
    if (!options.length) { wkClosePicker(); return; }
    const pending = items.length ? items[centered()].value : current;
    items = options;
    selected = -1;
    wheel.replaceChildren(...items.map(({label},i)=>{
      const row = document.createElement('div');
      row.id = 'wk-picker-option-'+i;
      row.setAttribute('role','option');
      row.setAttribute('aria-selected','false');
      row.textContent = label;
      return row;
    }));
    dialog.classList.toggle('wkPickerShort',items.length<5);
    dialog.classList.toggle('wkPickerSingle',items.length===1);
    const index = items.findIndex(item=>item.value===pending);
    move(index<0 ? items.findIndex(item=>item.value===current) : index);
  }
  function confirm() {
    if (wkPicker !== p) return;
    const choice = items[centered()];
    wkClosePicker();
    if (trigger.isConnected && !trigger.disabled) apply(choice.value);
  }
  const cancel = () => { if (wkPicker===p) wkClosePicker(); };
  dialog.oncancel = event => { event.preventDefault(); cancel(); };
  dialog.onclick = event => { if (event.target===dialog) cancel(); };
  dialog.querySelector('[data-picker-cancel]').onclick = cancel;
  dialog.querySelector('[data-picker-confirm]').onclick = confirm;
  wheel.onscroll = () => { if (wkPicker===p) highlight(centered()); };
  wheel.onclick = event => {
    const row = event.target.closest('[role=option]');
    if (row) move(Array.from(wheel.children).indexOf(row));
  };
  wheel.onkeydown = event => {
    switch (event.key) {
      case 'ArrowDown': move(centered()+1); break;
      case 'ArrowUp': move(centered()-1); break;
      case 'Home': move(0); break;
      case 'End': move(items.length-1); break;
      case 'Enter': case ' ': confirm(); break;
      default: return;
    }
    event.preventDefault();
  };

  // Temporarily replace an open sheet (AI writing) without rebuilding its form.
  p.parent?.close();
  trigger.setAttribute('aria-expanded','true');
  document.body.appendChild(dialog);
  dialog.showModal();
  update(choices,value);
  wheel.focus({preventScroll:true});
}
