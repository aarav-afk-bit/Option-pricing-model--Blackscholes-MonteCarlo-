/* "What are the chances?" calculator in the Probability Analysis card: the
   risk-neutral chance of the underlying being above or below a target price
   on a chosen day, and of touching it at any point before then. Volatility
   is either the one in the input strip or the market's own implied
   volatility at the strike nearest the target (so a crash target uses the
   expensive downside vol the smile prices in). Uses pricing.js. */

/* ---------- Pure maths (no DOM), unit-tested in node ---------- */
const ProbCalc = (function(){
  /* { above, below, touch, low, high } for target H after `days`. low/high = 1-sigma range. */
  function chances(S, H, days, r, q, sigma){
    const T = days / 365;
    const above = probAbove(S, H, T, r, sigma, q);
    const sd = sigma * Math.sqrt(T);
    return { above, below:1 - above, touch:probTouch(S, H, T, r, sigma, q),
             low:S * Math.exp(-sd), high:S * Math.exp(sd) };
  }

  /* Implied vol (decimal) of the chain strike nearest H: the out-of-the-money side, else either. */
  function smileVol(legs, S, H){
    const strikes = Object.keys(legs || {}).map(Number).filter(isFinite);
    if(!strikes.length) return null;
    const k = strikes.reduce((best, x)=> Math.abs(x - H) < Math.abs(best - H) ? x : best, strikes[0]);
    const row = legs[k] || legs[String(k)] || {};
    const pick = (leg)=> leg && leg.impliedVolatility > 0 ? leg.impliedVolatility / 100 : null;
    const otm = k >= S ? pick(row.CE) : pick(row.PE);
    return { strike:k, vol: otm ?? pick(row.CE) ?? pick(row.PE) };
  }

  return { chances, smileVol };
})();

if(typeof document !== 'undefined' && document.getElementById('probCalc')) (function(){
  const $ = (id)=> document.getElementById(id);
  const pct = (p)=> !isFinite(p) ? '—' : p < 0.001 ? '<0.1%' : p > 0.999 ? '>99.9%' : (p * 100).toFixed(1) + '%';
  const inr = (v)=> '₹' + Math.round(v).toLocaleString('en-IN');

  function inputs(){
    const num = (id)=> parseFloat($(id).value);
    const S = num('pSpot'), days = num('pDays'), sigma = num('pVol') / 100;
    if(!(S > 0 && days > 0 && sigma > 0)) return null;
    return { S, days, sigma, r:(isNaN(num('pRate')) ? 6.5 : num('pRate')) / 100, q:(num('pDiv') || 0) / 100 };
  }

  /* Fill sensible defaults: 5% below spot, at expiry. */
  function defaults(inp){
    if(!$('pcTarget').value) $('pcTarget').value = Math.round(inp.S * 0.95);
    const day = $('pcDays');
    day.max = String(Math.max(1, Math.round(inp.days)));
    if(!day.value || Number(day.value) > Number(day.max)) day.value = day.max;
  }

  function render(){
    const inp = inputs(), out = $('pcOut');
    if(!inp){ out.textContent = 'Fetch live data (or fill the input strip) first.'; return; }
    defaults(inp);
    const H = parseFloat($('pcTarget').value), days = Math.max(1, Math.min(Number($('pcDays').value) || inp.days, inp.days));
    if(!(H > 0)){ out.textContent = 'Enter a target price.'; return; }
    let sigma = inp.sigma, volNote = `the input strip's ${(inp.sigma * 100).toFixed(1)}%`;
    if($('pcSmile').checked){
      // currentChain is app.js's top-level `let`: a global binding, not a window property.
      const legs = typeof currentChain !== 'undefined' && currentChain && currentChain.chain && currentChain.chain[$('expirySelect').value];
      const sv = ProbCalc.smileVol(legs, inp.S, H);
      if(sv && sv.vol){ sigma = sv.vol; volNote = `the market's ${(sv.vol * 100).toFixed(1)}% at the ${sv.strike.toLocaleString('en-IN')} strike`; }
      else volNote += ' (no market IV near that strike)';
    }
    const c = ProbCalc.chances(inp.S, H, days, inp.r, inp.q, sigma);
    const move = (H / inp.S - 1) * 100;
    out.innerHTML = `
      <div class="data-row"><span class="k">Above ${inr(H)} in ${days} day${days === 1 ? '' : 's'}</span><span class="v">${pct(c.above)}</span></div>
      <div class="data-row"><span class="k">Below ${inr(H)} then</span><span class="v">${pct(c.below)}</span></div>
      <div class="data-row"><span class="k">Touches ${inr(H)} at any point before</span><span class="v">${pct(c.touch)}</span></div>
      <div class="pc-note">${move >= 0 ? '+' : '−'}${Math.abs(move).toFixed(1)}% from ${inr(inp.S)}, at ${volNote}. Two-in-three range then:
        ${inr(c.low)}–${inr(c.high)}. Risk-neutral chances (they include the price of crash insurance), not a forecast.</div>`;
  }

  ['pcTarget', 'pcDays', 'pcSmile'].forEach(id=> $(id).addEventListener('input', render));
  $('probCalc').addEventListener('toggle', ()=>{ if($('probCalc').open) render(); });
  new MutationObserver(()=>{ if($('probCalc').open && /^(LIVE —|LOCAL RECALC)/.test($('statusText').textContent)) render(); })
    .observe($('statusText'), { childList:true, characterData:true, subtree:true });
})();
