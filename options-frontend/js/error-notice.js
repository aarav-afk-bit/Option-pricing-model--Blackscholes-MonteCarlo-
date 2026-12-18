/* When something on the page breaks, say so. An uncaught script error used
   to fail silently: a card stayed empty or a button did nothing, with no hint
   why. This shows one small, dismissible notice naming what failed and that
   reloading usually fixes it, instead of leaving the user guessing. Errors
   from browser extensions and known harmless browser warnings are ignored.
   Loaded before every other script so it catches their errors too. */

/* ---------- Pure helper (no DOM), unit-tested in node ---------- */
const ErrorNotice = (function(){
  const HARMLESS = [/ResizeObserver loop/i, /^Script error\.?$/i];

  /* Should this error reach the user? `origin` is the page's own origin. */
  function worthShowing(message, filename, origin){
    const msg = String(message || '');
    if(!msg || HARMLESS.some(re=> re.test(msg))) return false;
    const file = String(filename || '');
    if(/^(chrome|moz|safari)-extension:/.test(file)) return false;
    // Errors from other sites' scripts (CDNs aside) are not ours to report.
    if(file && origin && !file.startsWith(origin) && !/cdnjs\.cloudflare\.com/.test(file)) return false;
    return true;
  }

  function text(message){
    const short = String(message).replace(/^Uncaught\s+/, '').slice(0, 140);
    return `Part of the page hit an error (${short}). The rest should keep working; reloading the page usually fixes it.`;
  }

  return { worthShowing, text };
})();

if(typeof window !== 'undefined' && typeof document !== 'undefined') (function(){
  const shown = new Set();
  let box = null;

  function show(message){
    if(shown.has(message) || shown.size >= 3) return;   // once per message, and never a flood
    shown.add(message);
    if(!document.body){ document.addEventListener('DOMContentLoaded', ()=> show(message), { once:true }); shown.delete(message); return; }
    if(!box){
      box = document.createElement('div');
      box.setAttribute('role', 'alert');
      box.style.cssText = 'position:fixed; left:50%; bottom:16px; transform:translateX(-50%); z-index:3000; max-width:min(560px, calc(100vw - 32px));' +
        'background:#16170f; border:1px solid #7a2e2e; border-left:3px solid #ff5c5c; color:#eae7dc; border-radius:8px; padding:10px 34px 10px 12px;' +
        'font:12px/1.5 Inter, sans-serif; box-shadow:0 6px 24px rgba(0,0,0,0.5);';
      const close = document.createElement('button');
      close.textContent = '×';
      close.setAttribute('aria-label', 'Dismiss');
      close.style.cssText = 'position:absolute; top:4px; right:8px; background:none; border:none; color:#9b9c8f; font-size:18px; cursor:pointer;';
      close.addEventListener('click', ()=>{ box.remove(); box = null; });
      box.appendChild(close);
      box.appendChild(document.createElement('span'));
      document.body.appendChild(box);
    }
    box.lastChild.textContent = ErrorNotice.text(message);
  }

  window.addEventListener('error', (e)=>{
    if(e.target && e.target !== window) return;   // a failed <img>/<script> load, not a script error
    if(ErrorNotice.worthShowing(e.message, e.filename, location.origin)) show(e.message);
  });
  window.addEventListener('unhandledrejection', (e)=>{
    const r = e.reason;
    const message = r && r.message ? r.message : String(r);
    if(ErrorNotice.worthShowing(message, '', location.origin)) show(message);
  });
})();
