/* Download any chart as a PNG, for a report, a note or a chat. Each chart
   gets a small "⤓ PNG" button in its corner; the image is drawn on the
   page's dark background (a plain canvas export would be transparent) and
   named after the symbol, the chart and the date. Charts that cards add
   later get the button too. */

/* ---------- Pure helper (no DOM), unit-tested in node ---------- */
const ChartDownload = (function(){
  /* "NIFTY-implied-volatility-smile-2026-12-18.png" */
  function filename(symbol, title, date){
    const slug = (s)=> String(s || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const d = date.toISOString().slice(0, 10);
    return [slug(symbol), slug(title) || 'chart', d].filter(Boolean).join('-').slice(0, 120) + '.png';
  }
  return { filename };
})();

if(typeof document !== 'undefined' && document.body) (function(){
  const BG = getComputedStyle(document.documentElement).getPropertyValue('--card').trim() || '#131410';

  function titleFor(canvas){
    const card = canvas.closest('.chart-card, .mc-chart, .mc-calib, .val-section, .card, section');
    const t = card && card.querySelector('h3, h4, .mc-chart-title, .val-chart-title, .oi-chart-title');
    if(!t) return 'chart';
    const copy = t.cloneNode(true);
    copy.querySelectorAll('select, button, .tip-i').forEach(x=> x.remove());
    return copy.textContent.replace(/\s+/g, ' ').trim();
  }

  function download(canvas){
    if(!canvas.width || !canvas.height) return;
    // Leave out a tooltip the pointer happens to be showing: one synchronous redraw without it.
    const chart = window.Chart && Chart.getChart ? Chart.getChart(canvas) : null;
    const tip = chart && chart.tooltip;
    const opacity = tip ? tip.opacity : 0;
    if(tip){ tip.opacity = 0; chart.draw(); }
    const out = document.createElement('canvas');
    out.width = canvas.width; out.height = canvas.height;
    const ctx = out.getContext('2d');
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(canvas, 0, 0);
    if(tip){ tip.opacity = opacity; chart.draw(); }
    // currentSymbol is app.js's top-level `let` (a global, not a window property).
    const symbol = typeof currentSymbol !== 'undefined' ? currentSymbol : '';
    const a = document.createElement('a');
    a.download = ChartDownload.filename(symbol, titleFor(canvas), new Date());
    a.href = out.toDataURL('image/png');
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function attach(canvas){
    const holder = canvas.parentElement;
    if(!holder || holder.querySelector(':scope > .chart-dl')) return;
    if(getComputedStyle(holder).position === 'static') holder.style.position = 'relative';
    const b = document.createElement('button');
    b.className = 'chart-dl';
    b.type = 'button';
    b.textContent = '⤓ PNG';
    b.title = 'Download this chart as an image';
    b.setAttribute('aria-label', 'Download this chart as a PNG image');
    b.addEventListener('click', ()=> download(canvas));
    holder.appendChild(b);
  }

  const style = document.createElement('style');
  style.textContent = `
    .chart-dl{ position:absolute; top:4px; right:6px; z-index:2; background:var(--panel2); border:1px solid var(--border); color:var(--text-faint);
      font-family:var(--mono); font-size:9px; padding:2px 6px; border-radius:4px; cursor:pointer; opacity:0; transition:opacity .15s; }
    *:hover > .chart-dl, .chart-dl:focus-visible{ opacity:1; }
    .chart-dl:hover{ color:var(--amber); border-color:var(--amber-dim); }
    @media (hover:none){ .chart-dl{ opacity:0.8; } }
    @media print{ .chart-dl{ display:none !important; } }`;
  document.head.appendChild(style);

  document.querySelectorAll('canvas').forEach(attach);
  new MutationObserver((muts)=> muts.forEach(m=> m.addedNodes.forEach(n=>{
    if(n.nodeType !== 1) return;
    if(n.tagName === 'CANVAS') attach(n);
    else if(n.querySelectorAll) n.querySelectorAll('canvas').forEach(attach);
  }))).observe(document.body, { childList:true, subtree:true });
})();
