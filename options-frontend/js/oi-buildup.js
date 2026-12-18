/* Open-interest build-up: what today's trading did at each strike, read the
   way NSE traders do from the price change and the change in open interest:

     price up,   OI up    long build-up    new buyers
     price down, OI up    short build-up   new writers (sellers)
     price up,   OI down  short covering   writers buying back
     price down, OI down  long unwinding   buyers selling out

   Put writing (short build-up in puts) is read as support below the price,
   call writing as resistance above it. Shown under the option chain for the
   selected expiry. */

/* ---------- Pure helpers (no DOM), unit-tested in node ---------- */
const OIBuildUp = (function(){
  const KINDS = {
    longBuildUp:  { label:'Long build-up',  cls:'pos', meaning:'new buying' },
    shortBuildUp: { label:'Short build-up', cls:'neg', meaning:'new writing' },
    shortCovering:{ label:'Short covering', cls:'pos', meaning:'writers exiting' },
    longUnwinding:{ label:'Long unwinding', cls:'neg', meaning:'buyers exiting' },
  };

  function classify(priceChange, oiChange){
    if(!priceChange || !oiChange || !isFinite(priceChange) || !isFinite(oiChange)) return null;
    if(oiChange > 0) return priceChange > 0 ? 'longBuildUp' : 'shortBuildUp';
    return priceChange > 0 ? 'shortCovering' : 'longUnwinding';
  }

  /* Legs of one expiry -> the strikes with the largest OI changes, per side, classified. */
  function rows(legs, top = 5){
    const out = { calls:[], puts:[] };
    Object.keys(legs || {}).forEach(k=>{
      [['CE', 'calls'], ['PE', 'puts']].forEach(([side, key])=>{
        const leg = (legs[k] || {})[side];
        if(!leg) return;
        const kind = classify(leg.change, leg.changeInOpenInterest);
        if(kind) out[key].push({ strike:Number(k), kind, oiChange:leg.changeInOpenInterest, priceChange:leg.change, price:leg.lastPrice });
      });
    });
    ['calls', 'puts'].forEach(key=>{ out[key] = out[key].sort((a, b)=> Math.abs(b.oiChange) - Math.abs(a.oiChange)).slice(0, top); });
    return out;
  }

  /* Plain reading: where writers are adding positions (support / resistance). */
  function reading(r, spot){
    const fmt = (k)=> k.toLocaleString('en-IN');
    const putWriting = r.puts.filter(x=> x.kind === 'shortBuildUp' && x.strike <= spot).map(x=> x.strike);
    const callWriting = r.calls.filter(x=> x.kind === 'shortBuildUp' && x.strike >= spot).map(x=> x.strike);
    const parts = [];
    if(putWriting.length) parts.push(`Fresh put writing at ${putWriting.map(fmt).join(', ')}: writers expect the price to stay above, so these act as support.`);
    if(callWriting.length) parts.push(`Fresh call writing at ${callWriting.map(fmt).join(', ')}: writers expect the price to stay below, so these act as resistance.`);
    const covering = r.calls.filter(x=> x.kind === 'shortCovering').map(x=> x.strike);
    if(covering.length) parts.push(`Call writers are covering at ${covering.map(fmt).join(', ')} — often a sign of upward pressure.`);
    return parts.join(' ') || 'No strong writing or covering pattern in today\'s biggest open-interest changes.';
  }

  return { KINDS, classify, rows, reading };
})();

if(typeof document !== 'undefined' && document.getElementById('oiBuildUp')) (function(){
  const $ = (id)=> document.getElementById(id);
  const signed = (v, dec = 0)=> (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toLocaleString('en-IN', { maximumFractionDigits:dec, minimumFractionDigits:dec });

  function table(title, list){
    if(!list.length) return `<div class="ob-col"><div class="ob-title">${title}</div><div class="ob-empty">No changes reported.</div></div>`;
    return `<div class="ob-col"><div class="ob-title">${title}</div><table class="ob-table">
      <tr><th>Strike</th><th>OI change</th><th>Price change</th><th>Reading</th></tr>
      ${list.map(x=>{ const k = OIBuildUp.KINDS[x.kind]; return `<tr><td>${x.strike.toLocaleString('en-IN')}</td><td>${signed(x.oiChange)}</td>
        <td>${signed(x.priceChange, 2)}</td><td class="${k.cls}" title="${k.meaning}">${k.label}</td></tr>`; }).join('')}</table></div>`;
  }

  function render(){
    const box = $('oiBuildUp');
    const expiry = $('expirySelect').value;
    // currentChain is app.js's top-level `let` (a global binding, not a window property).
    const legs = typeof currentChain !== 'undefined' && currentChain && currentChain.chain && currentChain.chain[expiry];
    if(!legs){ box.innerHTML = ''; return; }
    const r = OIBuildUp.rows(legs);
    if(!r.calls.length && !r.puts.length){
      box.innerHTML = '<div class="ob-empty">NSE reported no price or open-interest changes for this expiry yet (before the open, or a holiday).</div>';
      return;
    }
    box.innerHTML = `<div class="ob-head">Today's biggest open-interest changes · ${expiry}</div>
      <div class="ob-grid">${table('Calls', r.calls)}${table('Puts', r.puts)}</div>
      <div class="ob-note">${OIBuildUp.reading(r, currentChain.spot)} Price up + OI up = long build-up, price down + OI up = short build-up,
        price up + OI down = short covering, price down + OI down = long unwinding. Positioning, not a forecast.</div>`;
  }

  new MutationObserver(()=>{ if(/^LIVE CHAIN LOADED/.test($('statusText').textContent)) render(); })
    .observe($('statusText'), { childList:true, characterData:true, subtree:true });
  $('expirySelect').addEventListener('change', ()=> setTimeout(render, 0));
})();
