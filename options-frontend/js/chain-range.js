/* Option chain: show only the strikes near the money. An index chain lists
   100+ strikes; most of the action is within a few of the price. A small
   control above the table keeps ±5 / ±10 / ±20 strikes around the
   at-the-money one (or all), always including the selected strike. The
   choice is remembered in this browser. Works on the table app.js renders,
   so app.js is untouched. */

/* ---------- Pure helper (no DOM), unit-tested in node ---------- */
const ChainRange = (function(){
  /* Indices of rows to show: within `n` of `atm`, plus `selected`; n = 0 means all. */
  function visible(count, atm, n, selected = -1){
    const keep = new Set();
    for(let i = 0; i < count; i++){
      if(!n || atm < 0 || Math.abs(i - atm) <= n || i === selected) keep.add(i);
    }
    return keep;
  }
  return { visible, CHOICES:[5, 10, 20, 0] };
})();

if(typeof document !== 'undefined' && document.getElementById('chainTable')) (function(){
  const KEY = 'chainRange.v1';
  const table = document.getElementById('chainTable');
  const tbody = table.querySelector('tbody');
  const wrap = table.closest('.chain-wrap');
  let n = 10;
  try{ const saved = Number(localStorage.getItem(KEY)); if(ChainRange.CHOICES.includes(saved)) n = saved; }catch(e){}

  const bar = document.createElement('div');
  bar.className = 'chain-range';
  bar.innerHTML = `<label>Strikes <select id="chainRange">${ChainRange.CHOICES.map(c=>
      `<option value="${c}" ${c === n ? 'selected' : ''}>${c ? '±' + c + ' around the money' : 'all'}</option>`).join('')}</select></label>
    <span class="chain-range-count" id="chainRangeCount"></span>`;
  bar.style.cssText = 'display:flex; gap:10px; align-items:center; padding:6px 13px; border-bottom:1px solid var(--border-soft); font-size:10.5px; color:var(--text-dim);';
  wrap.parentNode.insertBefore(bar, wrap);
  const select = bar.querySelector('select');
  select.style.cssText = 'background:var(--panel2); border:1px solid var(--border); color:var(--text); font-family:var(--mono); font-size:10.5px; padding:3px 5px; border-radius:4px; margin-left:4px;';

  let applying = false;
  function apply(recentre = true){
    const rows = [...tbody.querySelectorAll('tr[data-strike]')];
    if(!rows.length){ bar.querySelector('#chainRangeCount').textContent = ''; return; }
    const atm = rows.findIndex(r=> r.classList.contains('atm'));
    const selected = rows.findIndex(r=> r.classList.contains('selected'));
    const keep = ChainRange.visible(rows.length, atm, n, selected);
    applying = true;
    rows.forEach((r, i)=>{ r.hidden = !keep.has(i); });
    applying = false;
    bar.querySelector('#chainRangeCount').textContent = keep.size < rows.length ? `showing ${keep.size} of ${rows.length}` : `${rows.length} strikes`;
    const atmRow = rows[atm];
    if(recentre && atmRow) wrap.scrollTop = Math.max(0, atmRow.offsetTop - wrap.clientHeight / 2);
  }

  select.addEventListener('change', ()=>{
    n = Number(select.value);
    try{ localStorage.setItem(KEY, String(n)); }catch(e){}
    apply();
  });
  // Re-apply whenever app.js redraws the table (new symbol, expiry or selected strike).
  // A redraw re-centres on the money; a change of selected row only updates which rows show.
  new MutationObserver((muts)=>{ if(!applying) apply(muts.some(m=> m.type === 'childList')); }).observe(tbody, { childList:true, subtree:true, attributes:true, attributeFilter:['class'] });
  apply();
})();
