/* Smile metrics under the IV smile chart: the market's standard summary of
   a volatility smile, quoted by delta rather than strike.
   - 25-delta risk reversal = IV of the 25-delta call - IV of the 25-delta
     put: the skew. Negative = downside protection costs more than upside.
   - 25-delta butterfly = average of those two - at-the-money IV: the
     curvature. Positive = the market prices fatter tails than a normal
     distribution.
   The same at 10 delta for the far wings. Deltas come from each strike's
   own NSE IV; IVs at exact deltas are interpolated between strikes. */

/* ---------- Pure maths (no DOM), unit-tested in node ---------- */
const SmileMetrics = (function(){
  /* Out-of-the-money points { side, strike, iv, delta } for one expiry's chain legs. */
  function points(legs, S, T, r, q){
    const F = S * Math.exp((r - q) * T);
    const out = [];
    Object.keys(legs || {}).forEach(k=>{
      const K = Number(k), row = legs[k] || {};
      const side = K >= F ? 'call' : 'put';
      const leg = row[side === 'call' ? 'CE' : 'PE'];
      const iv = leg && leg.impliedVolatility > 0 ? leg.impliedVolatility / 100 : null;
      if(!iv || !(T > 0)) return;
      const g = bsGreeks(S, K, T, r, iv, q);
      out.push({ side, strike:K, iv, delta: side === 'call' ? g.callDelta : g.putDelta });
    });
    return out;
  }

  /* IV at |delta| = target on one side, interpolated linearly in delta; null if outside the quoted range. */
  function ivAtDelta(pts, side, target){
    const list = pts.filter(p=> p.side === side).map(p=>({ d:Math.abs(p.delta), iv:p.iv })).sort((a, b)=> a.d - b.d);
    for(let i = 1; i < list.length; i++){
      const a = list[i - 1], b = list[i];
      if(a.d <= target && target <= b.d){
        return b.d === a.d ? a.iv : a.iv + (b.iv - a.iv) * (target - a.d) / (b.d - a.d);
      }
    }
    return null;
  }

  /* At-the-money IV: interpolated at the forward between the two strikes around it. */
  function atmIv(pts, F){
    const sorted = pts.slice().sort((a, b)=> a.strike - b.strike);
    const below = sorted.filter(p=> p.strike <= F).pop(), above = sorted.find(p=> p.strike >= F);
    if(below && above) return below.strike === above.strike ? below.iv : below.iv + (above.iv - below.iv) * (F - below.strike) / (above.strike - below.strike);
    return (below || above || {}).iv ?? null;
  }

  function metrics(legs, S, T, r, q){
    const pts = points(legs, S, T, r, q);
    const F = S * Math.exp((r - q) * T);
    const atm = atmIv(pts, F);
    const at = (d)=>{
      const c = ivAtDelta(pts, 'call', d), p = ivAtDelta(pts, 'put', d);
      return { call:c, put:p, rr: c != null && p != null ? c - p : null,
               bf: c != null && p != null && atm != null ? (c + p) / 2 - atm : null };
    };
    return { atm, d25:at(0.25), d10:at(0.10), points:pts.length };
  }

  /* Plain-language reading of the 25-delta numbers (in vol points). */
  function reading(m){
    if(m.d25.rr == null) return 'Not enough quoted strikes to read the 25-delta smile for this expiry.';
    const rr = m.d25.rr * 100, bf = m.d25.bf * 100;
    const skew = rr < -0.5 ? `puts cost ${Math.abs(rr).toFixed(1)} vol points more than equally far calls — the market pays up for protection against a fall (normal for Indian indices)`
      : rr > 0.5 ? `calls cost ${rr.toFixed(1)} vol points more than equally far puts — the market is paying for upside (unusual: a takeover, a rally being chased)`
      : 'calls and puts at the same distance cost about the same — little skew';
    const tails = bf > 0.3 ? ` The wings are ${bf.toFixed(1)} points over at-the-money: bigger moves either way are priced likelier than a bell curve says.`
      : bf < -0.3 ? ' The wings are priced under at-the-money — unusual, check the quotes.' : ' The wings are priced close to at-the-money.';
    return `25-delta: ${skew}.${tails}`;
  }

  return { points, ivAtDelta, atmIv, metrics, reading };
})();

if(typeof document !== 'undefined' && document.getElementById('smileMetrics')) (function(){
  const $ = (id)=> document.getElementById(id);
  const pts = (v, signed = false)=> v == null ? '—' : `${signed && v > 0 ? '+' : ''}${(v * 100).toFixed(2)}`;
  function render(){
    const box = $('smileMetrics');
    const expiry = $('expirySelect').value;
    // currentChain / daysToExpiry are app.js's top-level bindings (globals, not window properties).
    const legs = typeof currentChain !== 'undefined' && currentChain && currentChain.chain && currentChain.chain[expiry];
    if(!legs){ box.textContent = ''; return; }
    const S = currentChain.spot, T = daysToExpiry(expiry) / 365;
    const r = (parseFloat($('pRate').value) || 6.5) / 100, q = (parseFloat($('pDiv').value) || 0) / 100;
    const m = SmileMetrics.metrics(legs, S, T, r, q);
    box.innerHTML = `<div class="sm-grid">
        <span>ATM IV <b>${pts(m.atm)}%</b></span>
        <span title="IV of the 25-delta call minus IV of the 25-delta put">25Δ RR <b>${pts(m.d25.rr, true)}</b></span>
        <span title="Average of the 25-delta call and put IVs minus ATM IV">25Δ BF <b>${pts(m.d25.bf, true)}</b></span>
        <span title="10-delta risk reversal: the far wings">10Δ RR <b>${pts(m.d10.rr, true)}</b></span>
        <span title="10-delta butterfly">10Δ BF <b>${pts(m.d10.bf, true)}</b></span>
      </div><div class="sm-read">${SmileMetrics.reading(m)}</div>`;
  }
  new MutationObserver(()=>{ if(/^LIVE CHAIN LOADED/.test($('statusText').textContent)) render(); })
    .observe($('statusText'), { childList:true, characterData:true, subtree:true });
  $('expirySelect').addEventListener('change', ()=> setTimeout(render, 0));
})();
