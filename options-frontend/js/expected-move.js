/* Expected move: how far the market is pricing the underlying to move by
   each expiry, read two ways - from the at-the-money implied volatility and
   straight from the price of the at-the-money straddle - plus the forward
   volatility between expiries, which shows where an event is priced in.
   Data: /api/term-structure. Self-contained; reloads with each new symbol. */

/* ---------- Pure maths (no DOM), unit-tested in node ---------- */
const MoveMath = (function(){
  // A straddle pays |S_T - K|; for a normal move its fair price is sqrt(2/pi) x one standard deviation.
  const STRADDLE_TO_SIGMA = Math.sqrt(Math.PI / 2);

  /* Volatility (%) the market prices for the period between two expiries:
     total variance sigma^2 T grows by sigma_f^2 (T2 - T1). Null if the curve implies a negative variance. */
  function forwardVol(iv1, days1, iv2, days2){
    if(!(days2 > days1)) return null;
    const v = (iv2 * iv2 * days2 - iv1 * iv1 * days1) / (days2 - days1);
    return v > 0 ? Math.sqrt(v) : null;
  }

  /* Points from /api/term-structure, sorted by days, with the extra analysis. */
  function enrich(points, spot){
    const pts = points.slice().sort((a, b)=> a.days - b.days);
    return pts.map((p, i)=>{
      const prev = pts[i - 1];
      const fwd = prev ? forwardVol(prev.atmIv, prev.days, p.atmIv, p.days) : p.atmIv;
      const straddleSigma = p.straddleMovePct != null ? p.straddleMovePct * STRADDLE_TO_SIGMA : null;
      const sigmaPct = p.expectedMovePct;
      return { ...p, forwardVol:fwd, straddleSigmaPct:straddleSigma,
               low:spot * (1 - sigmaPct / 100), high:spot * (1 + sigmaPct / 100) };
    });
  }

  /* An expiry window whose forward vol stands well above the windows around it: an event is priced there. */
  function eventWindow(rows){
    let best = null;
    rows.forEach((r, i)=>{
      if(i === 0 || r.forwardVol == null) return;
      const others = rows.filter((o, j)=> j !== i && o.forwardVol != null).map(o=> o.forwardVol);
      if(!others.length) return;
      const base = others.reduce((a, b)=> a + b, 0) / others.length;
      if(r.forwardVol > 1.3 * base && (!best || r.forwardVol / base > best.ratio)){
        best = { from:rows[i - 1].expiry, to:r.expiry, forwardVol:r.forwardVol, base, ratio:r.forwardVol / base };
      }
    });
    return best;
  }

  return { STRADDLE_TO_SIGMA, forwardVol, enrich, eventWindow };
})();

if(typeof document !== 'undefined' && document.getElementById('moveCard')) (function(){
  const $ = (id)=> document.getElementById(id);
  let data = null, loadedFor = null;
  const inr = (v)=> '₹' + Math.round(v).toLocaleString('en-IN');
  const pct = (v, d=2)=> v == null || !isFinite(v) ? '—' : `${v.toFixed(d)}%`;

  async function load(symbol){
    loadedFor = symbol;
    $('moveBody').innerHTML = '<div class="move-empty">Reading every expiry…</div>';
    try{
      const result = await apiGet(`/api/term-structure/${encodeURIComponent(symbol)}?max=6`);
      if(symbol !== loadedFor) return;
      data = result;
      render();
    }catch(err){
      if(symbol !== loadedFor) return;
      $('moveBody').innerHTML = `<div class="move-empty">Could not load expected moves: ${err.message}</div>`;
    }
  }

  function render(){
    if(!data || !data.points.length){ if(data) $('moveBody').innerHTML = '<div class="move-empty">NSE reported no at-the-money prices for these expiries.</div>'; return; }
    const spot = data.spot, rows = MoveMath.enrich(data.points, spot);
    const selected = $('expirySelect').value;
    const sel = rows.find(r=> r.expiry === selected) || rows[0];
    const ev = MoveMath.eventWindow(rows);
    const straddleNote = sel.atmStraddle
      ? ` The ${Number(sel.atmStrike).toLocaleString('en-IN')} straddle costs ${inr(sel.atmStraddle)} (${pct(sel.straddleMovePct)} of the price): that is what the market charges for the <em>average</em> move, which corresponds to ±${pct(sel.straddleSigmaPct)} at one standard deviation${
          Math.abs(sel.straddleSigmaPct - sel.expectedMovePct) > 0.15 * sel.expectedMovePct ? ' — noticeably different from the volatility figure, so check the quotes' : ''}.`
      : '';
    $('moveBody').innerHTML = `
      <div class="move-head">By <strong>${sel.expiry}</strong> (${sel.days} days) the market prices a move of about
        <strong>±${pct(sel.expectedMovePct)}</strong> (±${inr(spot * sel.expectedMovePct / 100)}): roughly a two-in-three chance of finishing
        between <strong>${inr(sel.low)}</strong> and <strong>${inr(sel.high)}</strong>.${straddleNote}</div>
      <div class="move-wrap"><table class="move-table">
        <tr><th>Expiry</th><th>Days</th><th title="At-the-money implied volatility">ATM IV</th><th title="One standard deviation by expiry, from the ATM IV">±1σ move</th>
          <th>1σ range</th><th title="Call + put at the strike nearest spot">ATM straddle</th><th title="Straddle price × √(π/2): the one-standard-deviation move the straddle implies">Straddle ±1σ</th>
          <th title="Volatility priced for the days between the previous expiry and this one">Forward vol</th></tr>
        ${rows.map(r=>`<tr class="${r.expiry === sel.expiry ? 'sel' : ''}${ev && r.expiry === ev.to ? ' event' : ''}">
          <td>${r.expiry}</td><td>${r.days}</td><td>${pct(r.atmIv, 1)}</td><td>±${pct(r.expectedMovePct)}</td>
          <td>${inr(r.low)} – ${inr(r.high)}</td><td>${r.atmStraddle ? inr(r.atmStraddle) : '—'}</td>
          <td>${r.straddleSigmaPct != null ? '±' + pct(r.straddleSigmaPct) : '—'}</td><td>${pct(r.forwardVol, 1)}</td></tr>`).join('')}
      </table></div>
      <div class="move-note">${ev
        ? `<strong>Event priced in:</strong> volatility for the days between ${ev.from} and ${ev.to} is ${pct(ev.forwardVol, 1)}, against about ${pct(ev.base, 1)} for the other periods — the market expects something (results, a policy decision) in that window. `
        : 'No single expiry window carries unusual volatility, so no particular event looks priced in. '}
        Moves grow with the square root of time, so a month is not four times a week. Risk-neutral estimates, not forecasts.</div>`;
  }

  new MutationObserver(()=>{
    const text = $('statusText').textContent;
    const m = /^LIVE CHAIN LOADED — (.+)$/.exec(text);
    if(m && m[1].trim() !== loadedFor) load(m[1].trim());
  }).observe($('statusText'), { childList:true, characterData:true, subtree:true });
  $('expirySelect').addEventListener('change', ()=> setTimeout(render, 0));
})();
