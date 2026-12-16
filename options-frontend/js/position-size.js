/* Position size: how many lots of the selected option fit a capital and a
   risk budget. A long option can lose its whole premium, so the risk per lot
   is the premium times the lot size (or a fraction of it, if you will exit at
   a stop-loss). Lots = what you are willing to lose on this trade / risk per
   lot, rounded down. For buying options only: a sold option's loss is not
   capped by its premium. */

/* ---------- Pure maths (no DOM), unit-tested in node ---------- */
const PositionSize = (function(){
  /* capital (₹), riskPct (% of capital you accept losing), premium (₹ per unit), lot (units),
     stopPct (% of the premium lost before exiting; 100 = held to expiry). */
  function plan(capital, riskPct, premium, lot, stopPct = 100){
    if(!(capital > 0) || !(riskPct > 0) || !(premium > 0) || !(lot > 0) || !(stopPct > 0)) return null;
    const costPerLot = premium * lot;
    const riskPerLot = costPerLot * Math.min(stopPct, 100) / 100;
    const budget = capital * riskPct / 100;
    const byRisk = Math.floor(budget / riskPerLot);
    const byCash = Math.floor(capital / costPerLot);        // can't buy more than the cash allows
    const lots = Math.max(0, Math.min(byRisk, byCash));
    return { costPerLot, riskPerLot, budget, lots, limitedByCash: byCash < byRisk,
             cost: lots * costPerLot, risk: lots * riskPerLot, costPct: lots * costPerLot / capital * 100 };
  }
  return { plan };
})();

if(typeof document !== 'undefined' && document.getElementById('posSize')) (function(){
  const $ = (id)=> document.getElementById(id);
  const KEY = 'positionSize.v1';
  const inr = (v)=> '₹' + Math.round(v).toLocaleString('en-IN');
  try{
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    ['psCapital', 'psRisk', 'psStop'].forEach(id=>{ if(saved[id]) $(id).value = saved[id]; });
  }catch(e){}

  function render(){
    const out = $('psOut');
    const market = parseFloat($('pMarket').value);
    // app.js keeps these as top-level bindings (globals, not window properties).
    const ref = typeof companiesRef !== 'undefined' && typeof currentSymbol !== 'undefined' ? companiesRef.find(c=> c.symbol === currentSymbol) : null;
    const lot = ref && ref.lotSize ? ref.lotSize : 0;
    if(!(market > 0) || !lot){ out.innerHTML = '<div class="ps-note">Fetch a live contract to size a position.</div>'; return; }
    const p = PositionSize.plan(parseFloat($('psCapital').value), parseFloat($('psRisk').value), market, lot, parseFloat($('psStop').value));
    if(!p){ out.innerHTML = '<div class="ps-note">Enter capital, risk % and stop-loss %.</div>'; return; }
    out.innerHTML = `
      <div class="mini-row"><span class="k">Cost per lot (${lot})</span><span class="v">${inr(p.costPerLot)}</span></div>
      <div class="mini-row"><span class="k">Risk per lot</span><span class="v">${inr(p.riskPerLot)}</span></div>
      <div class="mini-row"><span class="k">Lots to buy</span><span class="v ps-lots">${p.lots}</span></div>
      <div class="mini-row"><span class="k">Capital used</span><span class="v">${inr(p.cost)} (${p.costPct.toFixed(1)}%)</span></div>
      <div class="mini-row"><span class="k">Most you can lose</span><span class="v">${inr(p.risk)}</span></div>
      <div class="ps-note">${p.lots === 0
        ? `One lot risks ${inr(p.riskPerLot)}, more than the ${inr(p.budget)} budget — pick a cheaper strike, a tighter stop or a bigger budget.`
        : p.limitedByCash ? 'Limited by the cash available, not the risk budget.'
        : `Keeps the loss on this trade within ${inr(p.budget)}.`} For buying options only; a sold option can lose more than its premium.</div>`;
  }

  ['psCapital', 'psRisk', 'psStop'].forEach(id=> $(id).addEventListener('input', ()=>{
    try{ localStorage.setItem(KEY, JSON.stringify({ psCapital:$('psCapital').value, psRisk:$('psRisk').value, psStop:$('psStop').value })); }catch(e){}
    render();
  }));
  $('pMarket').addEventListener('input', render);
  new MutationObserver(()=>{ if(/^(LIVE —|LOCAL RECALC)/.test($('statusText').textContent)) render(); })
    .observe($('statusText'), { childList:true, characterData:true, subtree:true });
  render();
})();
