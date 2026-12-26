/* Open interest: where traders have positions in the selected expiry.
   Open interest (OI) is the number of contracts still open at each strike.
   Large put OI below the price and call OI above it are read as support and
   resistance (option writers defend those levels); "max pain" is the expiry
   price at which option buyers, all strikes together, would collect least.
   Self-contained: reads the chain app.js loaded and re-renders after each load. */

/* ---------- Pure maths (no DOM), unit-tested in node ---------- */
const OIMath = (function(){
  /* currentChain.chain[expiry] ({ strike: { CE, PE } }) -> rows sorted by strike. */
  function rowsFrom(legs){
    return Object.keys(legs || {}).map(k=>{
      const c = legs[k].CE || {}, p = legs[k].PE || {};
      return { strike:Number(k), callOI:c.openInterest || 0, putOI:p.openInterest || 0,
               callChg:c.changeInOpenInterest || 0, putChg:p.changeInOpenInterest || 0 };
    }).filter(r=> isFinite(r.strike)).sort((a, b)=> a.strike - b.strike);
  }

  /* What option holders would collect if the expiry price settled at each strike. */
  function payoutCurve(rows){
    return rows.map(({ strike:settle })=>{
      let calls = 0, puts = 0;
      rows.forEach(r=>{
        calls += Math.max(settle - r.strike, 0) * r.callOI;
        puts += Math.max(r.strike - settle, 0) * r.putOI;
      });
      return { settle, calls, puts, total:calls + puts };
    });
  }

  function maxPain(rows){
    const curve = payoutCurve(rows);
    if(!curve.length || !rows.some(r=> r.callOI || r.putOI)) return null;
    return curve.reduce((best, p)=> p.total < best.total ? p : best).settle;
  }

  const argmax = (list, key)=> list.length ? list.reduce((a, b)=> b[key] > a[key] ? b : a) : null;

  /* Support = biggest put OI at or below spot; resistance = biggest call OI at or above it.
     Also where today's biggest additions are (change in OI). */
  function levels(rows, spot){
    const below = rows.filter(r=> r.strike <= spot && r.putOI > 0);
    const above = rows.filter(r=> r.strike >= spot && r.callOI > 0);
    const support = argmax(below, 'putOI'), resistance = argmax(above, 'callOI');
    const putAdd = argmax(rows.filter(r=> r.putChg > 0), 'putChg');
    const callAdd = argmax(rows.filter(r=> r.callChg > 0), 'callChg');
    return {
      support: support ? support.strike : null, resistance: resistance ? resistance.strike : null,
      putBuildUp: putAdd ? putAdd.strike : null, callBuildUp: callAdd ? callAdd.strike : null,
    };
  }

  function totals(rows){
    const sum = (k)=> rows.reduce((t, r)=> t + r[k], 0);
    const callOI = sum('callOI'), putOI = sum('putOI'), callChg = sum('callChg'), putChg = sum('putChg');
    return { callOI, putOI, callChg, putChg,
             pcr: callOI ? putOI / callOI : null,
             // Put-call ratio of today's change: above 1 = more puts written than calls today.
             pcrChange: callChg > 0 ? putChg / callChg : null };
  }

  /* The strikes worth drawing: the `n` nearest the spot. */
  function window_(rows, spot, n = 31){
    if(rows.length <= n) return rows;
    let i = rows.findIndex(r=> r.strike >= spot);
    if(i < 0) i = rows.length - 1;
    const start = Math.max(0, Math.min(rows.length - n, i - Math.floor(n / 2)));
    return rows.slice(start, start + n);
  }

  /* Plain-language reading. PCR bands follow common NSE usage. */
  function reading(t, lv, pain, spot){
    const parts = [];
    if(lv.support != null && lv.resistance != null){
      parts.push(`Heaviest put open interest sits at ${lv.support.toLocaleString('en-IN')} (often read as support) and heaviest call open interest at ${lv.resistance.toLocaleString('en-IN')} (resistance)` +
        ` — the market's positioning brackets ${lv.support.toLocaleString('en-IN')}–${lv.resistance.toLocaleString('en-IN')}.`);
    }
    if(t.pcr != null){
      const tone = t.pcr > 1.3 ? 'put-heavy: traders are writing puts, which is usually read as bullish (or as heavy hedging)'
        : t.pcr < 0.7 ? 'call-heavy: traders are writing calls, usually read as bearish'
        : 'balanced between puts and calls';
      parts.push(`Put-call ratio ${t.pcr.toFixed(2)} — ${tone}.`);
    }
    if(pain != null && spot){
      const gap = (pain - spot) / spot;
      parts.push(`Max pain ${pain.toLocaleString('en-IN')} is ${Math.abs(gap * 100).toFixed(1)}% ${gap >= 0 ? 'above' : 'below'} the price; ` +
        `prices are sometimes pulled towards it near expiry, but it is a tendency, not a forecast.`);
    }
    return parts.join(' ');
  }

  return { rowsFrom, payoutCurve, maxPain, levels, totals, window:window_, reading };
})();

if(typeof document !== 'undefined' && document.getElementById('oiCard')) (function(){
  const $ = (id)=> document.getElementById(id);
  const charts = {};
  let view = 'oi';
  const TICK = { color:'#5c5d54', font:{ family:'JetBrains Mono', size:9.5 } };
  const GRID = { color:'#1d1e18' };
  const LEGEND = { labels:{ color:'#9b9c8f', font:{ family:'JetBrains Mono', size:10 }, boxWidth:12 } };
  const compact = (v)=> Math.abs(v) >= 1e7 ? (v/1e7).toFixed(2)+' Cr' : Math.abs(v) >= 1e5 ? (v/1e5).toFixed(1)+' L' : Math.round(v).toLocaleString('en-IN');

  function draw(id, config){
    if(!window.Chart) return;
    if(charts[id]) charts[id].destroy();
    charts[id] = new Chart($(id).getContext('2d'), config);
  }

  function render(){
    const expiry = $('expirySelect').value;
    // currentChain is app.js's top-level `let`: a global binding, not a window property.
    const legs = typeof currentChain !== 'undefined' && currentChain && currentChain.chain && currentChain.chain[expiry];
    if(!legs){ $('oiBody').innerHTML = '<div class="oi-empty">Load a symbol to see where traders hold positions.</div>'; return; }
    const spot = currentChain.spot;
    const rows = OIMath.rowsFrom(legs);
    if(!rows.some(r=> r.callOI || r.putOI)){
      $('oiBody').innerHTML = '<div class="oi-empty">NSE reported no open interest for this expiry.</div>';
      return;
    }
    const t = OIMath.totals(rows), lv = OIMath.levels(rows, spot), pain = OIMath.maxPain(rows);
    const shown = OIMath.window(rows, spot);
    const fmtK = (k)=> k == null ? '—' : k.toLocaleString('en-IN');
    $('oiBody').innerHTML = `
      <div class="oi-stats">
        <div><span class="k">Put-call ratio</span><span class="v">${t.pcr != null ? t.pcr.toFixed(2) : '—'}</span></div>
        <div><span class="k">PCR of today's change</span><span class="v">${t.pcrChange != null ? t.pcrChange.toFixed(2) : '—'}</span></div>
        <div><span class="k">Support (max put OI)</span><span class="v">${fmtK(lv.support)}</span></div>
        <div><span class="k">Resistance (max call OI)</span><span class="v">${fmtK(lv.resistance)}</span></div>
        <div><span class="k">Max pain</span><span class="v">${fmtK(pain)}</span></div>
        <div><span class="k">Biggest put / call build-up</span><span class="v">${fmtK(lv.putBuildUp)} / ${fmtK(lv.callBuildUp)}</span></div>
      </div>
      <div class="oi-charts">
        <div><div class="oi-chart-title">${view === 'oi' ? 'Open interest by strike' : 'Change in open interest today'}
            <button class="oi-toggle" id="oiToggle">${view === 'oi' ? 'show today\'s change' : 'show total OI'}</button></div>
          <div class="oi-chart-body"><canvas id="oiBars"></canvas></div></div>
        <div><div class="oi-chart-title">Max pain: what option buyers would collect at each expiry price</div>
          <div class="oi-chart-body"><canvas id="oiPain"></canvas></div></div>
      </div>
      <div class="oi-note">${OIMath.reading(t, lv, pain, spot)} ${expiry} · ${rows.length} strikes, the ${shown.length} nearest the price shown. Not investment advice.</div>`;
    $('oiToggle').addEventListener('click', ()=>{ view = view === 'oi' ? 'chg' : 'oi'; render(); });

    const key = view === 'oi' ? ['callOI', 'putOI'] : ['callChg', 'putChg'];
    const spotLine = { id:'oiSpot', afterDatasetsDraw(chart){
      const x = chart.scales.x, idx = shown.findIndex(r=> r.strike >= spot);
      if(idx < 0) return;
      const px = idx === 0 ? x.getPixelForValue(0) : x.getPixelForValue(idx - 1) + (x.getPixelForValue(idx) - x.getPixelForValue(idx - 1)) *
        (spot - shown[idx-1].strike) / (shown[idx].strike - shown[idx-1].strike);
      const ctx = chart.ctx; ctx.save(); ctx.strokeStyle = 'rgba(234,231,220,0.6)'; ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(px, chart.chartArea.top); ctx.lineTo(px, chart.chartArea.bottom); ctx.stroke(); ctx.restore();
    } };
    draw('oiBars', {
      type:'bar',
      data:{ labels:shown.map(r=> r.strike), datasets:[
        { label:'Calls', data:shown.map(r=> r[key[0]]), backgroundColor:'rgba(255,92,92,0.7)', borderWidth:0 },
        { label:'Puts', data:shown.map(r=> r[key[1]]), backgroundColor:'rgba(61,220,132,0.7)', borderWidth:0 },
      ] },
      options:{ responsive:true, maintainAspectRatio:false, animation:false,
        plugins:{ legend:LEGEND, tooltip:{ callbacks:{ title:(it)=> it.length ? `Strike ${Number(it[0].label).toLocaleString('en-IN')}` : '',
          label:(c)=> `${c.dataset.label}: ${c.parsed.y.toLocaleString('en-IN')} contracts` } } },
        scales:{ x:{ ticks:{ ...TICK, maxRotation:0, autoSkip:true, callback:function(v){ return Number(this.getLabelForValue(v)).toLocaleString('en-IN'); } }, grid:{ display:false } },
                 y:{ ticks:{ ...TICK, callback:compact }, grid:GRID } } },
      plugins:[spotLine],
    });

    const curve = OIMath.payoutCurve(rows).filter(p=> shown.some(r=> r.strike === p.settle));
    draw('oiPain', {
      type:'line',
      data:{ labels:curve.map(p=> p.settle), datasets:[
        { label:'Total paid out', data:curve.map(p=> p.total), borderColor:'#ffb020', borderWidth:2, tension:0.2,
          pointRadius:curve.map(p=> p.settle === pain ? 6 : 0), pointBackgroundColor:'#ffb020', pointStyle:'star' },
        { label:'to call holders', data:curve.map(p=> p.calls), borderColor:'rgba(255,92,92,0.7)', borderDash:[4,3], borderWidth:1.2, pointRadius:0 },
        { label:'to put holders', data:curve.map(p=> p.puts), borderColor:'rgba(61,220,132,0.7)', borderDash:[4,3], borderWidth:1.2, pointRadius:0 },
      ] },
      options:{ responsive:true, maintainAspectRatio:false, animation:false, interaction:{ mode:'index', intersect:false },
        plugins:{ legend:LEGEND, tooltip:{ callbacks:{ title:(it)=> it.length ? `Expiry at ${Number(it[0].label).toLocaleString('en-IN')}` : '',
          label:(c)=> `${c.dataset.label}: ${compact(c.parsed.y)}` } } },
        scales:{ x:{ ticks:{ ...TICK, maxRotation:0, autoSkip:true, callback:function(v){ return Number(this.getLabelForValue(v)).toLocaleString('en-IN'); } }, grid:{ display:false } },
                 y:{ ticks:{ ...TICK, callback:compact }, grid:GRID,
                     title:{ display:true, text:'Open interest × points in the money', color:'#7d7e72', font:{ family:'JetBrains Mono', size:9.5 } } } } },
    });
  }

  new MutationObserver(()=>{ if(/^LIVE CHAIN LOADED/.test($('statusText').textContent)) render(); })
    .observe($('statusText'), { childList:true, characterData:true, subtree:true });
  $('expirySelect').addEventListener('change', ()=> setTimeout(render, 0));
  render();
})();
