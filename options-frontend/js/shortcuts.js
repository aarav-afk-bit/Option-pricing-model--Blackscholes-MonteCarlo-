/* Keyboard shortcuts for the main actions, and a "?" overlay listing them.
   "/" (jump to search) and Enter-to-recalculate already live in app.js.
   Ignored while typing in a field or with Ctrl/Cmd/Alt held, so they never
   clash with typing or browser shortcuts. */

/* ---------- Pure mapping (no DOM), unit-tested in node ---------- */
const Shortcuts = (function(){
  const LIST = [
    { keys:['/'],      action:'search',     label:'Search for a symbol' },
    { keys:['f'],      action:'fetch',      label:'Fetch live analysis for the selected contract' },
    { keys:['r'],      action:'recalc',     label:'Recalculate locally with the input strip' },
    { keys:['c'],      action:'call',       label:'Switch to call' },
    { keys:['p'],      action:'put',        label:'Switch to put' },
    { keys:['['],      action:'strikeDown', label:'Previous (lower) strike' },
    { keys:[']'],      action:'strikeUp',   label:'Next (higher) strike' },
    { keys:['{'],      action:'expiryPrev', label:'Previous expiry' },
    { keys:['}'],      action:'expiryNext', label:'Next expiry' },
    { keys:['m'],      action:'simulate',   label:'Run the Monte Carlo Lab' },
    { keys:['?'],      action:'help',       label:'Show or hide this list' },
    { keys:['Escape'], action:'close',      label:'Close this list' },
  ];
  const BY_KEY = new Map(LIST.flatMap(s=> s.keys.map(k=> [k, s.action])));

  /* The action for a keydown, or null. `target` = { tagName, isContentEditable }. */
  function actionFor(e){
    if(e.ctrlKey || e.metaKey || e.altKey) return null;
    const t = e.target || {};
    if(/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName || '') || t.isContentEditable) return null;
    // Letters work with Caps Lock or Shift too; symbols such as "?" and "{" are matched as typed.
    const key = e.key && e.key.length === 1 ? e.key.toLowerCase() : e.key;
    return BY_KEY.get(key) || null;
  }

  /* Index `delta` steps from `index` within [0, length), clamped; -1 if the list is empty. */
  function step(index, delta, length){
    if(!length) return -1;
    return Math.min(Math.max(index + delta, 0), length - 1);
  }

  return { LIST, actionFor, step };
})();

if(typeof document !== 'undefined' && document.getElementById('fetchBtn')) (function(){
  const $ = (id)=> document.getElementById(id);
  let overlay = null;

  function toggleHelp(show){
    if(!overlay){
      overlay = document.createElement('div');
      overlay.className = 'kbd-overlay';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-label', 'Keyboard shortcuts');
      overlay.innerHTML = `<div class="kbd-box"><div class="kbd-head">Keyboard shortcuts<button class="kbd-close" aria-label="Close">×</button></div>
        <table>${Shortcuts.LIST.map(s=>`<tr><td>${s.keys.map(k=>`<kbd>${k === 'Escape' ? 'Esc' : k}</kbd>`).join(' ')}</td><td>${s.label}</td></tr>`).join('')}</table>
        <div class="kbd-foot">Shortcuts are ignored while you type in a field.</div></div>`;
      overlay.addEventListener('click', (e)=>{ if(e.target === overlay || e.target.closest('.kbd-close')) toggleHelp(false); });
      document.body.appendChild(overlay);
    }
    const open = show ?? !overlay.classList.contains('open');
    overlay.classList.toggle('open', open);
    if(open) overlay.querySelector('.kbd-close').focus();
  }

  /* Move a <select> by `delta` options and let the app react as if the user had picked it. */
  function stepSelect(id, delta){
    const sel = $(id);
    if(!sel || sel.disabled || !sel.options.length) return;
    const next = Shortcuts.step(sel.selectedIndex, delta, sel.options.length);
    if(next === sel.selectedIndex || next < 0) return;
    sel.selectedIndex = next;
    sel.dispatchEvent(new Event('change', { bubbles:true }));
  }

  const ACTIONS = {
    search: ()=> $('searchInput').focus(),
    fetch: ()=> $('fetchBtn').click(),
    recalc: ()=> $('recalcBtn').click(),
    call: ()=> $('btnCall').click(),
    put: ()=> $('btnPut').click(),
    strikeDown: ()=> stepSelect('strikeSelect', -1),
    strikeUp: ()=> stepSelect('strikeSelect', 1),
    expiryPrev: ()=> stepSelect('expirySelect', -1),
    expiryNext: ()=> stepSelect('expirySelect', 1),
    simulate: ()=> { const b = $('mcRun'); if(b){ b.click(); b.scrollIntoView({ behavior:'smooth', block:'center' }); } },
    help: ()=> toggleHelp(),
    close: ()=> overlay && toggleHelp(false),
  };

  document.addEventListener('keydown', (e)=>{
    const action = Shortcuts.actionFor(e);
    if(!action || action === 'search') return;      // "/" is handled by app.js
    if(overlay && overlay.classList.contains('open') && action !== 'help' && action !== 'close') return;
    e.preventDefault();
    ACTIONS[action]();
  });

  // A discreet hint for keyboard users (not shown on touch screens).
  if(window.matchMedia && window.matchMedia('(pointer: fine)').matches){
    const hint = document.createElement('button');
    hint.className = 'kbd-hint';
    hint.title = 'Keyboard shortcuts';
    hint.setAttribute('aria-label', 'Keyboard shortcuts');
    hint.textContent = '?';
    hint.addEventListener('click', ()=> toggleHelp(true));
    document.body.appendChild(hint);
  }
})();
