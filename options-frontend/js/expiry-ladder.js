/* Same strike, other expiries: the selected strike and side priced in every
   listed expiry, to choose how much time to buy (or to set up a calendar
   spread). For each expiry: premium, implied volatility, delta, time decay
   per day, and what the extra time costs compared with the nearest expiry.
   Chains for other expiries are fetched as needed and reused for a minute. */

/* ---------- Pure maths (no DOM), unit-tested in node ---------- */
const ExpiryLadder = (function(){
  /* Market price of a chain leg: bid/ask mid if quoted, else the last price. */
  function price(leg){
    if(!leg) return null;
    if(leg.bid > 0 && leg.ask >= leg.bid) return (leg.bid + leg.ask) / 2;
    return leg.lastPrice > 0 ? leg.lastPrice : null;
  }

  /* One row: { expiry, days, premium, iv, delta, thetaDay, timeValue, timeValuePerDay }. */
  function row(expiry, days, leg, S, K, type, r, q){
    const premium = price(leg);
    const iv = leg && leg.impliedVolatility > 0 ? leg.impliedVolatility / 100 : null;
    const intrinsic = type === 'call' ? Math.max(S - K, 0) : Math.max(K - S, 0);
    const out = { expiry, days, premium, iv, delta:null, thetaDay:null,
                  timeValue: premium != null ? Math.max(premium - intrinsic, 0) : null };
    out.timeValuePerDay = out.timeValue != null && days > 0 ? out.timeValue / days : null;
    if(iv && days > 0){
      const g = bsGreeks(S, K, days / 365, r, iv, q);
      out.delta = type === 'call' ? g.callDelta : g.putDelta;
      out.thetaDay = (type === 'call' ? g.callTheta : g.putTheta) / 365;
    }
    return out;
  }

  /* Extra premium per extra day versus the first (nearest) row. */
  function extraPerDay(rows){
    const base = rows.find(r=> r.premium != null);
    return rows.map(r=> !base || r === base || r.premium == null || !(r.days > base.days) ? null
      : (r.premium - base.premium) / (r.days - base.days));
  }

  return { price, row, extraPerDay };
})();

if(typeof document !== 'undefined' && document.getElementById('ladderCard')) (function(){
  const $ = (id)=> document.getElementById(id);
  const cache = new Map();          // "SYMBOL|expiry" -> { at, legs (promise) } for other expiries
  let runId = 0;
  const inr = (v)=> v == null || !isFinite(v) ? '—' : (v < 0 ? '−' : '') + '₹' + Math.abs(v).toLocaleString('en-IN', { minimumFractionDigits:2, maximumFractionDigits:2 });

  async function legsFor(symbol, expiry){
    const key = `${symbol}|${expiry}`;
    // currentChain is app.js's top-level `let` (a global binding, not a window property).
    if(typeof currentChain !== 'undefined' && currentChain && currentChain.chain[expiry]) return currentChain.chain[expiry];
    const hit = cache.get(key);
    if(hit && Date.now() - hit.at < 60000) return hit.legs;      // prices move: re-read after a minute
    const legs = Api.optionChain(symbol, expiry).then(c=> c.chain[expiry] || {}).catch(()=>{ cache.delete(key); return null; });
    cache.set(key, { at:Date.now(), legs });
    return legs;
  }

  async function render(){
    const id = ++runId, body = $('ladderBody');
    const symbol = typeof currentSymbol !== 'undefined' ? currentSymbol : null;
    const K = Number($('strikeSelect').value), S = parseFloat($('pSpot').value);
    const type = $('btnPut').classList.contains('active') ? 'put' : 'call';
    const expiries = [...$('expirySelect').options].map(o=> o.value).filter(v=> /^\d{2}-[A-Za-z]{3}-\d{4}$/.test(v)).slice(0, 6);
    if(!symbol || !(K > 0) || !(S > 0) || !expiries.length){ body.innerHTML = '<div class="ld-empty">Pick a contract to compare it across expiries.</div>'; return; }
    body.innerHTML = '<div class="ld-empty">Reading every expiry…</div>';
    const r = (parseFloat($('pRate').value) || 6.5) / 100, q = (parseFloat($('pDiv').value) || 0) / 100;
    const rows = [];
    for(const e of expiries){
      const legs = await legsFor(symbol, e);
      if(id !== runId) return;
      const row = legs && (legs[K] || legs[String(K)]);
      rows.push(ExpiryLadder.row(e, daysToExpiry(e), row && row[type === 'call' ? 'CE' : 'PE'], S, K, type, r, q));
    }
    const extra = ExpiryLadder.extraPerDay(rows), sel = $('expirySelect').value;
    body.innerHTML = `<div class="ld-wrap"><table class="ld-table">
        <tr><th>Expiry</th><th>Days</th><th>Premium</th><th>IV</th><th>Delta</th><th title="Time decay per day, per unit">Theta/day</th>
          <th title="Premium for each extra day of time compared with the nearest expiry">Extra ₹/day</th></tr>
        ${rows.map((x, i)=>`<tr class="${x.expiry === sel ? 'sel' : ''}"><td>${x.expiry}</td><td>${x.days}</td><td>${inr(x.premium)}</td>
          <td>${x.iv ? (x.iv * 100).toFixed(1) + '%' : '—'}</td><td>${x.delta == null ? '—' : x.delta.toFixed(2)}</td>
          <td>${inr(x.thetaDay)}</td><td>${inr(extra[i])}</td></tr>`).join('')}
      </table></div>
      <div class="ld-note">${K.toLocaleString('en-IN')} ${type.toUpperCase()} in each expiry. Later expiries cost more but decay more slowly per day;
        "Extra ₹/day" is what each additional day costs over the nearest expiry — the price of buying time, and what a calendar spread trades
        (sell the near one, buy a later one).</div>`;
  }

  // Refresh after each analysis (the contract is settled then) and on demand.
  new MutationObserver(()=>{ if(/^LIVE —/.test($('statusText').textContent)) render(); })
    .observe($('statusText'), { childList:true, characterData:true, subtree:true });
  $('ladderRefresh').addEventListener('click', render);
})();
