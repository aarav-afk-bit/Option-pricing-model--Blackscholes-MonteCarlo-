/* "Why did the price change?" When you analyse a contract you analysed
   before, its premium change is split into what caused it, using the Greeks
   from the earlier analysis:

     price move  delta x dS + 1/2 gamma x dS^2
     volatility  vega x d(implied vol)
     time decay  theta x days passed
     other       what's left (bid-ask, model error, big moves)

   The last analysis of each contract is kept in this browser
   (localStorage). Records itself by wrapping Api.analyze, so app.js is
   untouched. */

/* ---------- Pure maths (no DOM), unit-tested in node ---------- */
const Attribution = (function(){
  /* The parts of a /api/analyze response the attribution needs. */
  function snapshot(data, now = new Date()){
    const isCall = data.optionType === 'call', g = data.greeks || {}, s = data.suggestion || {};
    const iv = data.impliedVolatility && (data.impliedVolatility.solved ?? data.impliedVolatility.nseReported);
    return {
      key:`${data.symbol}|${data.expiry}|${data.strike}|${data.optionType}`,
      at:now.toISOString(), spot:data.spot, price:s.marketPrice ?? null, iv:iv ?? null,
      delta:isCall ? g.callDelta : g.putDelta, gamma:g.gamma, vega:g.vega,          // vega per 1.00 of vol
      thetaDay:(isCall ? g.callTheta : g.putTheta) / 365,
    };
  }

  /* Split the premium change between two snapshots of the same contract. Null if not comparable. */
  function explain(before, after){
    if(!before || !after || before.key !== after.key) return null;
    if(![before.price, after.price, before.spot, after.spot].every((v)=> v > 0)) return null;
    const dS = after.spot - before.spot;
    const days = (Date.parse(after.at) - Date.parse(before.at)) / 86400000;
    const dIv = before.iv != null && after.iv != null ? after.iv - before.iv : 0;
    const parts = {
      price: before.delta * dS + 0.5 * before.gamma * dS * dS,
      vol: before.vega * dIv,
      time: before.thetaDay * days,
    };
    const total = after.price - before.price;
    parts.other = total - parts.price - parts.vol - parts.time;
    return { total, parts, dS, dIv, days };
  }

  return { snapshot, explain };
})();

if(typeof document !== 'undefined' && document.getElementById('attribution')) (function(){
  const $ = (id)=> document.getElementById(id);
  const KEY = 'attribution.v1', MAX = 40;
  const load = ()=>{ try{ const o = JSON.parse(localStorage.getItem(KEY) || '{}'); return o && typeof o === 'object' ? o : {}; }catch(e){ return {}; } };
  const save = (o)=>{ try{ localStorage.setItem(KEY, JSON.stringify(o)); }catch(e){} };
  const money = (v, dec = 2)=> (v < 0 ? '−' : v > 0 ? '+' : '') + '₹' + Math.abs(v).toLocaleString('en-IN', { minimumFractionDigits:dec, maximumFractionDigits:dec });
  const ago = (ms)=>{ const m = Math.round(ms / 60000); return m < 60 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} days`; };

  function render(before, after, x){
    const body = $('attrBody');
    if(!x){
      body.innerHTML = `<div class="attr-empty">${before ? 'The earlier analysis of this contract had no market price to compare.'
        : 'Analyse this contract again later (Fetch Live) and this card explains what moved its price since now.'}</div>`;
      return;
    }
    const rows = [
      ['Price move', x.parts.price, `${x.dS >= 0 ? '+' : '−'}${Math.abs(x.dS).toFixed(2)} in the underlying (delta & gamma)`],
      ['Volatility', x.parts.vol, `implied vol ${x.dIv >= 0 ? '+' : '−'}${Math.abs(x.dIv * 100).toFixed(2)} pts (vega)`],
      ['Time decay', x.parts.time, `${x.days.toFixed(2)} days passed (theta)`],
      ['Other', x.parts.other, 'bid-ask, model error, effects of large moves'],
    ];
    const scale = Math.max(...rows.map(r=> Math.abs(r[1])), Math.abs(x.total), 1e-9);
    body.innerHTML = `<div class="attr-head">Since ${ago(Date.parse(after.at) - Date.parse(before.at))} ago, the premium moved
        <strong class="${x.total >= 0 ? 'pos' : 'neg'}">${money(x.total)}</strong> (₹${before.price.toFixed(2)} → ₹${after.price.toFixed(2)}).</div>
      ${rows.map(([name, v, why])=>`<div class="attr-row"><span class="nm">${name}</span>
        <span class="bar"><span class="${v >= 0 ? 'pos' : 'neg'}" style="width:${(Math.abs(v) / scale * 50).toFixed(1)}%; ${v >= 0 ? 'left:50%' : `right:50%`}"></span></span>
        <span class="val ${v >= 0 ? 'pos' : 'neg'}">${money(v)}</span><span class="why">${why}</span></div>`).join('')}
      <div class="attr-note">Per unit, using the Greeks from the earlier analysis. A large "Other" usually means a big move (the Greeks are
        a local approximation) or a stale or wide quote.</div>`;
  }

  if(typeof Api !== 'undefined' && Api.analyze){
    const analyze = Api.analyze;
    Api.analyze = async (...args)=>{
      const data = await analyze(...args);
      try{
        const after = Attribution.snapshot(data), all = load(), before = all[after.key];
        render(before, after, Attribution.explain(before, after));
        all[after.key] = after;
        const keys = Object.keys(all).sort((a, b)=> all[b].at.localeCompare(all[a].at));
        keys.slice(MAX).forEach(k=> delete all[k]);
        save(all);
      }catch(e){ /* never break the analysis */ }
      return data;
    };
  }
})();
