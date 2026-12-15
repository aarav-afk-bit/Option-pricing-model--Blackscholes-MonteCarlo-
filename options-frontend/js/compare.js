/* Compare: the last few contracts analysed with Fetch Live, side by side -
   market premium vs Black-Scholes value, implied volatility, delta, daily
   time decay and the verdict - so choosing between strikes, expiries or
   calls and puts doesn't mean remembering numbers. Kept in this browser
   only (localStorage). Click a row to reopen that contract. */

/* ---------- Pure helpers (no DOM), unit-tested in node ---------- */
const CompareMath = (function(){
  const MAX = 8;

  /* One /api/analyze response -> a compact row. */
  function entry(data, now = new Date()){
    const isCall = data.optionType === 'call';
    const s = data.suggestion || {}, iv = data.impliedVolatility || {}, g = data.greeks || {};
    const fair = isCall ? data.blackScholes.call : data.blackScholes.put;
    return {
      key:`${data.symbol}|${data.expiry}|${data.strike}|${data.optionType}`,
      at:now.toISOString(), symbol:data.symbol, expiry:data.expiry, strike:data.strike, type:data.optionType,
      days:data.daysToExpiry, spot:data.spot, market:s.marketPrice ?? null, fair,
      gapPct:s.mispricingPct ?? null, iv:iv.solved ?? iv.nseReported ?? null,
      delta:isCall ? g.callDelta : g.putDelta, thetaDay:s.thetaPerDay ?? null, verdict:s.verdict || '',
    };
  }

  /* Newest first, one row per contract (re-analysing moves it to the top), at most MAX. */
  function add(list, row){
    return [row, ...list.filter(r=> r.key !== row.key)].slice(0, MAX);
  }

  /* The shared-link hash (js/permalink.js format) that reopens a row's contract. */
  function hashFor(row){
    return '#' + new URLSearchParams({ s:row.symbol, e:row.expiry, k:String(row.strike), t:row.type }).toString();
  }

  return { MAX, entry, add, hashFor };
})();

if(typeof document !== 'undefined' && document.getElementById('compareCard')) (function(){
  const $ = (id)=> document.getElementById(id);
  const KEY = 'compare.v1';
  const esc = (s)=> String(s).replace(/[&<>"]/g, (c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const inr = (v)=> v == null || !isFinite(v) ? '—'
    : (v < 0 ? '−' : '') + '₹' + Math.abs(v).toLocaleString('en-IN', { minimumFractionDigits:2, maximumFractionDigits:2 });
  const load = ()=>{ try{ const l = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(l) ? l : []; }catch(e){ return []; } };
  const save = (l)=>{ try{ localStorage.setItem(KEY, JSON.stringify(l)); }catch(e){} };
  let rows = load();
  const VERDICT_CLS = { UNDERVALUED:'pos', ATTRACTIVE:'pos', FAIR:'', SLIGHTLY_RICH:'neg', OVERPRICED:'neg' };

  function render(){
    const body = $('compareBody');
    if(!rows.length){
      body.innerHTML = '<div class="cmp-empty">Analyse a few contracts with Fetch Live — strikes, expiries, calls or puts — and they line up here for comparison.</div>';
      $('compareClear').hidden = true;
      return;
    }
    $('compareClear').hidden = false;
    body.innerHTML = `<div class="cmp-wrap"><table class="cmp-table">
      <tr><th>Contract</th><th>Days</th><th>Spot</th><th>Market</th><th title="Black-Scholes value at the volatility used">Model</th>
        <th title="Market vs model">Gap</th><th title="Implied volatility solved from the market price">IV</th><th>Delta</th><th title="Time decay per day, per unit">Theta/day</th><th>Verdict</th></tr>
      ${rows.map((r, i)=>`<tr data-i="${i}" title="Analysed ${esc(new Date(r.at).toLocaleString('en-IN', { dateStyle:'medium', timeStyle:'short' }))} — click to reopen">
        <td><strong>${esc(r.symbol)} ${Number(r.strike).toLocaleString('en-IN')} ${esc(r.type.toUpperCase())}</strong><span class="cmp-k">${esc(r.expiry)}</span></td>
        <td>${r.days ?? '—'}</td><td>${r.spot ? Math.round(r.spot).toLocaleString('en-IN') : '—'}</td>
        <td>${inr(r.market)}</td><td>${inr(r.fair)}</td>
        <td class="${r.gapPct == null ? '' : r.gapPct < 0 ? 'pos' : 'neg'}">${r.gapPct == null ? '—' : (r.gapPct > 0 ? '+' : '') + r.gapPct.toFixed(1) + '%'}</td>
        <td>${r.iv == null ? '—' : (r.iv * 100).toFixed(1) + '%'}</td>
        <td>${r.delta == null ? '—' : r.delta.toFixed(2)}</td>
        <td>${inr(r.thetaDay)}</td>
        <td class="${VERDICT_CLS[r.verdict] || ''}">${esc(r.verdict.replace(/_/g, ' ').toLowerCase())}</td></tr>`).join('')}
      </table></div>
      <div class="cmp-note">Newest first, up to ${CompareMath.MAX}. Gap: negative = the market price is below the model value. Saved in this browser only. Not investment advice.</div>`;
  }

  // Record every successful live analysis. Api is api.js's top-level const: its methods can be wrapped.
  if(typeof Api !== 'undefined' && Api.analyze){
    const analyze = Api.analyze;
    Api.analyze = async (...args)=>{
      const data = await analyze(...args);
      try{ rows = CompareMath.add(rows, CompareMath.entry(data)); save(rows); render(); }catch(e){ /* never break the analysis */ }
      return data;
    };
  }

  $('compareBody').addEventListener('click', (e)=>{
    const tr = e.target.closest('tr[data-i]');
    if(!tr) return;
    location.hash = CompareMath.hashFor(rows[Number(tr.dataset.i)]);   // permalink.js reopens it
    window.scrollTo({ top:0, behavior:'smooth' });
  });
  $('compareClear').addEventListener('click', ()=>{ rows = []; save(rows); render(); });
  render();
})();
