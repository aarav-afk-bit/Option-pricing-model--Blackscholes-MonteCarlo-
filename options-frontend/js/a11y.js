/* Accessibility: things a screen reader or keyboard user needs that the
   page didn't provide.
   - Charts are <canvas> drawings, invisible to screen readers: each gets
     role="img" and a label from its card's title (including charts that
     cards add later).
   - Status changes ("LIVE CHAIN LOADED", errors) are announced.
   - A "Skip to the results" link jumps past the header and guide.
   - Option-chain rows can be reached with Tab, moved through with the
     arrow keys and picked with Enter or Space, like a click.
   - Animations stop for people who ask their system for reduced motion. */

/* ---------- Pure helper (no DOM), unit-tested in node ---------- */
const A11y = (function(){
  /* A chart's label from its card title and optional tag, e.g. "Implied Volatility Smile chart (NSE IV by strike)". */
  function chartLabel(title, tag){
    // Trailing separators are left when a title's live part (e.g. a symbol) is still empty.
    const t = String(title || '').replace(/\s+/g, ' ').trim().replace(/[\s·:–—-]+$/, '');
    if(!t) return 'Chart';
    const g = String(tag || '').replace(/\s+/g, ' ').trim();
    return `${t} chart${g ? ` (${g})` : ''}`;
  }
  /* Next row index for a key, clamped; null for keys that don't move. */
  function moveRow(key, index, count){
    const step = { ArrowDown:1, ArrowUp:-1, PageDown:10, PageUp:-10 }[key];
    if(key === 'Home') return 0;
    if(key === 'End') return count - 1;
    return step == null ? null : Math.min(Math.max(index + step, 0), count - 1);
  }
  return { chartLabel, moveRow };
})();

if(typeof document !== 'undefined' && document.body) (function(){
  const $ = (id)=> document.getElementById(id);

  // Announcements.
  const status = $('statusText');
  if(status){ status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite'); }
  const error = $('errorBanner');
  if(error) error.setAttribute('role', 'alert');

  // Skip link to the results.
  const main = document.querySelector('main');
  if(main){
    if(!main.id) main.id = 'results';
    main.setAttribute('tabindex', '-1');
    const skip = document.createElement('a');
    skip.href = '#' + main.id;
    skip.className = 'skip-link';
    skip.textContent = 'Skip to the results';
    document.body.insertBefore(skip, document.body.firstChild);
  }

  /* Visible text of a title, without the glossary's "i" buttons or any dropdown inside it. */
  function textOf(el){
    if(!el) return '';
    const copy = el.cloneNode(true);
    copy.querySelectorAll('select, button, .tip-i').forEach(x=> x.remove());
    return copy.textContent;
  }

  // Charts: role and label from the surrounding card.
  function labelCanvas(canvas){
    if(canvas.hasAttribute('aria-label')) return;
    const card = canvas.closest('.chart-card, .mc-chart, .mc-calib, .val-section, .card, section');
    const title = card && card.querySelector('h3, h4, .mc-chart-title, .val-chart-title, .oi-chart-title');
    const tag = card && card.querySelector('.card-head .tag');
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', A11y.chartLabel(textOf(title), textOf(tag)));
  }
  document.querySelectorAll('canvas').forEach(labelCanvas);
  new MutationObserver((muts)=> muts.forEach(m=> m.addedNodes.forEach(n=>{
    if(n.nodeType !== 1) return;
    if(n.tagName === 'CANVAS') labelCanvas(n);
    else n.querySelectorAll && n.querySelectorAll('canvas').forEach(labelCanvas);
  }))).observe(document.body, { childList:true, subtree:true });

  // Option chain by keyboard.
  const tbody = document.querySelector('#chainTable tbody');
  if(tbody){
    const rows = ()=> [...tbody.querySelectorAll('tr[data-strike]')].filter(r=> !r.hidden);
    const prepare = ()=> rows().forEach(r=>{
      if(r.hasAttribute('tabindex')) return;
      r.setAttribute('tabindex', '0');
      r.setAttribute('aria-label', `Strike ${Number(r.dataset.strike).toLocaleString('en-IN')} — press Enter to select`);
    });
    new MutationObserver(prepare).observe(tbody, { childList:true });
    prepare();
    tbody.addEventListener('keydown', (e)=>{
      const tr = e.target.closest('tr[data-strike]');
      if(!tr) return;
      if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); tr.click(); return; }
      const list = rows(), next = A11y.moveRow(e.key, list.indexOf(tr), list.length);
      if(next == null) return;
      e.preventDefault();
      list[next].focus();
    });
  }

  const style = document.createElement('style');
  style.textContent = `
    .skip-link{ position:absolute; left:12px; top:-60px; z-index:2000; background:var(--amber); color:#111; padding:8px 12px; border-radius:6px; font-family:var(--mono); font-size:12px; font-weight:700; text-decoration:none; }
    .skip-link:focus{ top:12px; }
    table.chain tbody tr:focus-visible{ outline:2px solid var(--amber); outline-offset:-2px; }
    a:focus-visible, input:focus-visible, summary:focus-visible{ outline:2px solid var(--amber); outline-offset:2px; }
    @media (prefers-reduced-motion: reduce){ *, *::before, *::after{ animation:none !important; transition:none !important; scroll-behavior:auto !important; } }`;
  document.head.appendChild(style);
})();
