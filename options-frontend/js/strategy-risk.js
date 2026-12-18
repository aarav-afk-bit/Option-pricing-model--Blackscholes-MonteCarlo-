/* Strategy risk: what the Strategy Builder's position could lose, by
   simulation. The builder gives the maximum loss and a chance of profit; the
   question a risk manager asks is different: in a bad case - the worst 5% of
   outcomes - how much is lost (value at risk), and how much on average when
   it is that bad (expected shortfall)? 20,000 expiry prices are simulated,
   either from the bell curve Black-Scholes assumes or with fat tails
   (Student-t with 4 degrees of freedom, same volatility), which is closer to
   how markets actually move and shows how much the bell curve understates the
   tail. */

/* ---------- Pure maths (no DOM), unit-tested in node ---------- */
const StrategyRisk = (function(){
  /* A standard normal from two uniforms (Box-Muller). */
  function normal(rand){ return Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand()); }

  /* Unit-variance Student-t with 4 degrees of freedom: N / sqrt(chi2_4 / 4), scaled by sqrt(2/4). */
  function fatTail(rand){
    let chi = 0;
    for(let i = 0; i < 4; i++){ const z = normal(rand); chi += z * z; }
    return normal(rand) / Math.sqrt(chi / 4) * Math.sqrt(0.5);
  }

  /* n simulated prices at expiry (risk-neutral drift). */
  function prices(S, T, r, q, sigma, n, tails = 'normal', rand = Math.random){
    const out = new Float64Array(n), sd = sigma * Math.sqrt(T), drift = (r - q - 0.5 * sigma * sigma) * T;
    for(let i = 0; i < n; i++) out[i] = S * Math.exp(drift + sd * (tails === 'fat' ? fatTail(rand) : normal(rand)));
    return out;
  }

  /* Summary of a P&L sample: mean, chance of profit, 95% VaR and expected shortfall (as positive losses). */
  function stats(pnls){
    const sorted = Float64Array.from(pnls).sort();
    const n = sorted.length, cut = Math.max(1, Math.floor(n * 0.05));
    let tail = 0;
    for(let i = 0; i < cut; i++) tail += sorted[i];
    const mean = sorted.reduce((a, b)=> a + b, 0) / n;
    return {
      mean, pProfit:sorted.filter(v=> v > 0).length / n,
      var95:Math.max(0, -sorted[cut - 1]), es95:Math.max(0, -tail / cut),
      worst:sorted[0], best:sorted[n - 1], median:sorted[Math.floor(n / 2)],
    };
  }

  /* Histogram of `values` in `bins` equal bins: { edges, counts }. */
  function histogram(values, bins = 30){
    let lo = Infinity, hi = -Infinity;
    for(const v of values){ if(v < lo) lo = v; if(v > hi) hi = v; }
    if(!(hi > lo)) hi = lo + 1;
    const w = (hi - lo) / bins, counts = new Array(bins).fill(0);
    for(const v of values) counts[Math.min(bins - 1, Math.floor((v - lo) / w))]++;
    return { edges:Array.from({ length:bins + 1 }, (_, i)=> lo + i * w), counts };
  }

  return { prices, stats, histogram, fatTail, normal };
})();

if(typeof document !== 'undefined' && document.getElementById('stratRisk')) (function(){
  const $ = (id)=> document.getElementById(id);
  const N = 20000;
  let chart = null, timer = null;
  const money = (v)=> (v < 0 ? '−' : '') + '₹' + Math.abs(Math.round(v)).toLocaleString('en-IN');

  function render(){
    const body = $('stratRiskBody');
    const legs = window.StrategyBuilder && window.StrategyBuilder.legs();
    const num = (id)=> parseFloat($(id).value);
    const S = num('pSpot'), days = num('pDays'), sigma = num('pVol') / 100;
    if(!legs || !legs.length || !(S > 0 && days > 0 && sigma > 0) || typeof StrategyMath === 'undefined'){
      body.innerHTML = '<div class="sr-empty">Build a position in the Strategy Builder to see how much it could lose.</div>';
      if(chart){ chart.destroy(); chart = null; }
      return;
    }
    const r = (isNaN(num('pRate')) ? 6.5 : num('pRate')) / 100, q = (num('pDiv') || 0) / 100;
    // companiesRef / currentSymbol are app.js's top-level bindings (globals, not window properties).
    const ref = typeof companiesRef !== 'undefined' ? companiesRef.find(c=> c.symbol === currentSymbol) : null;
    const lot = ref && ref.lotSize ? ref.lotSize : 1;
    const tails = $('stratRiskTails').value;
    const pnls = Array.from(StrategyRisk.prices(S, days / 365, r, q, sigma, N, tails), (x)=> StrategyMath.pnlAtExpiry(legs, x) * lot);
    const st = StrategyRisk.stats(pnls);
    const other = StrategyRisk.stats(Array.from(StrategyRisk.prices(S, days / 365, r, q, sigma, N, tails === 'fat' ? 'normal' : 'fat'),
      (x)=> StrategyMath.pnlAtExpiry(legs, x) * lot));
    const stat = (k, v, cls = '')=> `<div class="strat-stat"><span class="k">${k}</span><span class="v ${cls}">${v}</span></div>`;
    body.innerHTML = `
      <div class="strat-stats">
        ${stat('Bad case (95% VaR)', money(-st.var95), 'neg')}
        ${stat('Average when that bad', money(-st.es95), 'neg')}
        ${stat('Worst simulated', money(st.worst), st.worst < 0 ? 'neg' : 'pos')}
        ${stat('Typical (median)', money(st.median), st.median >= 0 ? 'pos' : 'neg')}
        ${stat('Average outcome', money(st.mean), st.mean >= 0 ? 'pos' : 'neg')}
        ${stat('Chance of profit', (st.pProfit * 100).toFixed(0) + '%')}
      </div>
      <div class="sr-chart"><canvas id="stratRiskChart"></canvas></div>
      <div class="strat-note">${N.toLocaleString('en-IN')} simulated expiry prices at ${(sigma*100).toFixed(1)}% volatility, per ${lot > 1 ? `lot of ${lot}` : 'unit'}.
        In the worst 5% of outcomes the position loses at least ${money(st.var95)}, ${money(st.es95)} on average.
        With ${tails === 'fat' ? 'a bell curve' : 'fat tails'} instead, the bad case would be ${money(other.var95)} and its average ${money(other.es95)}
        — ${tails === 'fat' ? 'the bell curve understates' : 'fat tails add'} ${money(Math.abs(other.es95 - st.es95))} of tail loss.
        A model of what could happen, not a forecast.</div>`;
    if(!window.Chart) return;
    const h = StrategyRisk.histogram(pnls, 32);
    const mids = h.counts.map((_, i)=> (h.edges[i] + h.edges[i + 1]) / 2);
    if(chart) chart.destroy();
    chart = new Chart($('stratRiskChart').getContext('2d'), {
      type:'bar',
      data:{ labels:mids.map(m=> money(m)), datasets:[{ label:'Share of outcomes', data:h.counts.map(c=> c / N * 100),
        backgroundColor:mids.map(m=> m < -st.var95 ? 'rgba(255,92,92,0.85)' : m < 0 ? 'rgba(255,92,92,0.4)' : 'rgba(61,220,132,0.5)'), borderWidth:0 }] },
      options:{ responsive:true, maintainAspectRatio:false, animation:false,
        plugins:{ legend:{ display:false }, tooltip:{ callbacks:{ title:(it)=> it.length ? `P&L around ${it[0].label}` : '', label:(c)=> `${c.parsed.y.toFixed(1)}% of outcomes` } } },
        scales:{ x:{ ticks:{ color:'#5c5d54', font:{ family:'JetBrains Mono', size:9 }, maxRotation:0, autoSkip:true, maxTicksLimit:7 }, grid:{ display:false },
                     title:{ display:true, text:'Profit / loss at expiry (dark red = worst 5%)', color:'#7d7e72', font:{ family:'JetBrains Mono', size:9.5 } } },
                 y:{ ticks:{ color:'#5c5d54', font:{ family:'JetBrains Mono', size:9.5 }, callback:(v)=> v + '%' }, grid:{ color:'#1d1e18' } } } },
    });
  }

  // The builder redraws its results whenever a leg changes; follow it (debounced: simulation costs a few ms).
  const later = ()=>{ clearTimeout(timer); timer = setTimeout(render, 150); };
  new MutationObserver(later).observe($('stratResults'), { childList:true });
  $('stratRiskTails').addEventListener('change', render);
  later();
})();
