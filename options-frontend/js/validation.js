/* Model Validation: asks the backend to calibrate every model on part of the
   live chain and price the strikes it never saw (k-fold cross-validation),
   then shows in-sample vs out-of-sample error, information criteria and a
   verdict per model. Self-contained, like the Monte Carlo Lab: it reads the
   dashboard's inputs and needs no hooks in app.js.
   Later checks plug in with Validation.register({ id, title, render }). */

/* Pure formatting helpers (no DOM) so they can be unit-tested in node. */
const ValidationFormat = (function(){
  const NAMES = { blackScholes:'Black-Scholes', heston:'Heston', jumps:'Merton jumps' };
  const ORDER = ['blackScholes', 'heston', 'jumps'];
  const pts = (x, dec=2)=> (x==null || !isFinite(x)) ? '—' : `${Number(x).toFixed(dec)} pts`;
  const pct = (x, dec=1)=> (x==null || !isFinite(x)) ? '—' : `${(x*100).toFixed(dec)}%`;
  const esc = (s)=> String(s).replace(/[&<>"]/g, (c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

  function verdictClass(verdict){
    return verdict === 'generalises' ? 'ok' : verdict === 'mild overfit' ? 'warn' : 'bad';
  }

  /* Short description of a model's fitted parameters. */
  function paramsText(id, p){
    if(!p) return '';
    if(id === 'blackScholes') return `σ ${pct(p.vol)}`;
    if(id === 'heston') return `vol ${pct(p.vol0)} · ξ ${p.xi.toFixed(2)} · ρ ${p.rho.toFixed(2)}`;
    const sign = p.jump_mean < 0 ? '−' : '+';
    return `σ ${pct(p.vol)} · ${p.lam.toFixed(1)} jumps/yr of ${sign}${pct(Math.abs(p.jump_mean))} ± ${pct(p.jump_vol)}`;
  }

  /* One row per model, in a fixed order, merging cross-validation and criteria. */
  function modelRows(data){
    const cv = data.crossValidation, ic = data.criteria;
    return ORDER.filter(id=> cv.models[id]).map(id=>{
      const m = cv.models[id], c = ic[id] || {};
      return {
        id, name:NAMES[id], params:m.params, paramsText:paramsText(id, data.params && data.params[id]),
        ins:m.inSampleVolPts, oos:m.outOfSampleVolPts, ratio:m.ratio, verdict:m.verdict,
        dBIC:c.dBIC, evidence:c.evidence, weight:c.weight,
        preferred: cv.preferred === id, bestInSample: cv.bestInSample === id,
      };
    });
  }

  /* Parameters shown in percent (vols, jump sizes) vs plain numbers. */
  const PERCENT = new Set(['vol', 'vol0', 'jump_mean', 'jump_vol']);
  function paramValue(key, v){
    if(v==null || !isFinite(v)) return '—';
    return PERCENT.has(key) ? pct(v) : Number(v).toFixed(2);
  }
  const STATUS_CLASS = { stable:'ok', loose:'warn', 'at limit':'warn', unidentified:'bad' };

  /* The server's JSON keys arrive sorted alphabetically; show parameters in their natural order. */
  const PARAM_ORDER = { blackScholes:['vol'], heston:['vol0', 'xi', 'rho'], jumps:['vol', 'lam', 'jump_mean', 'jump_vol'] };

  /* Bootstrap result -> one row per fitted parameter. */
  function stabilityRows(result){
    return ORDER.filter(id=> result.models[id]).flatMap(id=>
      PARAM_ORDER[id].filter(key=> result.models[id].params[key]).map((key)=>[key, result.models[id].params[key]]).map(([key, p])=>({
        model:id, modelName:NAMES[id], key, label:p.label, status:p.status, cls:STATUS_CLASS[p.status] || 'warn',
        estimate:paramValue(key, p.estimate), range:`${paramValue(key, p.low)} – ${paramValue(key, p.high)}`,
        share:p.rangeShare, atBound:p.atBound,
      })));
  }

  /* The expiry after `current` in a list of DD-Mon-YYYY strings (sorted by date here, whatever their order). */
  function nextExpiry(expiries, current){
    const time = (e)=> Date.parse(e.replace(/-/g, ' '));
    const t0 = time(current);
    const later = expiries.filter(e=> /^\d{2}-[A-Za-z]{3}-\d{4}$/.test(e) && time(e) > t0).sort((a, b)=> time(a) - time(b));
    return later[0] || null;
  }

  /* "a 10% fall is priced 2.4× as likely as Black-Scholes assumes" */
  function tailSentence(t){
    const move = `${t.move < 0 ? 'fall' : 'rise'} of ${Math.abs(t.move*100).toFixed(0)}% or more`;
    if(t.ratio == null) return `A ${move}: ${pct(t.market)} (market).`;
    const how = t.ratio >= 1.15 ? `${t.ratio.toFixed(1)}× as likely as` : t.ratio <= 0.87 ? `${(1/t.ratio).toFixed(1)}× less likely than` : 'about as likely as';
    return `A ${move} by expiry: ${pct(t.market)} — ${how} Black-Scholes assumes (${pct(t.blackScholes)}).`;
  }

  /* Bias-variance reading from the two checks: pattern of in-sample misses + out-of-sample verdict. */
  function fitReading(verdict, pattern){
    if(pattern === 'systematic' && verdict !== 'generalises') return { cls:'bad', text:'misses the shape and overfits the rest' };
    if(pattern === 'systematic') return { cls:'warn', text:'underfits — misses the smile\'s shape' };
    if(verdict === 'generalises') return { cls:'ok', text:'right complexity' };
    return { cls:verdict === 'overfits' ? 'bad' : 'warn', text:'overfits — follows the noise' };
  }

  /* Fitted parameters -> the query values that replay them later (same order as the server's vectors). */
  function replayQuery(params){
    const out = {};
    const join = (xs)=> xs.every(v=> typeof v === 'number' && isFinite(v)) ? xs.map(v=> +v.toPrecision(8)).join(',') : null;
    if(params.blackScholes) out.prevBlackScholes = join([params.blackScholes.vol]);
    if(params.heston) out.prevHeston = join([params.heston.vol0, params.heston.xi, params.heston.rho]);
    if(params.jumps) out.prevJumps = join([params.jumps.vol, params.jumps.lam, params.jumps.jump_mean, params.jumps.jump_vol]);
    Object.keys(out).forEach(k=>{ if(out[k] == null) delete out[k]; });
    return out;
  }

  function ago(then, now){
    const mins = Math.max(0, Math.round((now - then) / 60000));
    if(mins < 60) return `${mins} min ago`;
    const hours = Math.round(mins / 60);
    return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
  }

  return { NAMES, ORDER, pts, pct, esc, verdictClass, paramsText, modelRows, paramValue, stabilityRows, STATUS_CLASS, nextExpiry, tailSentence, fitReading, replayQuery, ago };
})();

if(typeof document !== 'undefined' && document.getElementById('validation')) (function(){
  const F = ValidationFormat;
  const $ = (id)=> document.getElementById(id);
  const COLORS = { blackScholes:'#7fd4ff', heston:'#ffb020', jumps:'#c792ea' };
  const sections = [];
  let lastData = null, runId = 0, chart = null;

  /* Earlier fits, kept on this device per symbol and expiry, so the next check can replay them.
     Storage can be unavailable (private mode): then there is simply no history. */
  const History = (function(){
    const KEY = 'optionsValidationHistory', MAX_KEYS = 30;
    const read = ()=>{ try{ return JSON.parse(localStorage.getItem(KEY)) || {}; }catch(e){ return {}; } };
    return {
      latest(symbol, expiry){ return read()[`${symbol}|${expiry}`] || null; },
      save(data){
        try{
          const all = read();
          all[`${data.symbol}|${data.expiry}`] = { at:new Date().toISOString(), spot:data.spot, params:data.params };
          const keys = Object.keys(all).sort((a, b)=> all[b].at.localeCompare(all[a].at));
          keys.slice(MAX_KEYS).forEach(k=> delete all[k]);
          localStorage.setItem(KEY, JSON.stringify(all));
        }catch(e){ /* storage full or blocked: skip */ }
      },
    };
  })();

  function table(rows){
    const head = '<tr><th>Model</th><th>Fitted parameters</th><th title="Error on the quotes used to fit">Fit error</th>' +
      '<th title="Error on quotes hidden from the fit">Unseen-strike error</th><th title="Unseen ÷ fit error">Ratio</th>' +
      '<th title="BIC difference from the best model: under 2 = as good, over 10 = ruled out">ΔBIC</th><th>Verdict</th></tr>';
    return `<table class="val-table">${head}${rows.map(r=>`
      <tr class="${r.preferred ? 'preferred' : ''}">
        <td>${F.esc(r.name)}${r.preferred ? ' <span class="val-star" title="Preferred: simplest model that ties on unseen strikes">★</span>' : ''}<span class="val-k">${r.params} param${r.params>1?'s':''}</span></td>
        <td class="val-params">${F.esc(r.paramsText)}</td>
        <td>${F.pts(r.ins)}</td>
        <td><strong>${F.pts(r.oos)}</strong></td>
        <td>${isFinite(r.ratio) ? r.ratio.toFixed(2)+'×' : '—'}</td>
        <td title="${F.esc(r.evidence || '')}">${r.dBIC==null ? '—' : r.dBIC.toFixed(1)}</td>
        <td><span class="val-verdict ${F.verdictClass(r.verdict)}">${F.esc(r.verdict)}</span></td>
      </tr>`).join('')}</table>`;
  }

  function scoreBadge(r){
    if(!r) return '';
    const cls = { A:'ok', B:'ok', C:'warn', D:'bad' }[r.grade] || 'warn';
    return `<details class="val-score ${cls}"><summary title="How far today's model results can be trusted — click for the reasons">
        <span class="num">${r.score}</span><span class="of">/100</span><span class="grade">${F.esc(r.grade)} · ${F.esc(r.label)}</span></summary>
      <ul>${r.factors.length ? r.factors.map(f=>`<li><span class="pts">${f.points}</span> <strong>${F.esc(f.name)}</strong>: ${F.esc(f.detail)}</li>`).join('')
        : '<li>No problems found: enough clean quotes, no arbitrage, and a model that fits without overfitting.</li>'}</ul>
      <div class="val-k">Grades the data and the fit, not the trade.</div></details>`;
  }

  function renderHeldOut(data){
    if(!window.Chart) return;
    const cv = data.crossValidation;
    if(chart) chart.destroy();
    chart = new Chart($('valHeldOut').getContext('2d'), {
      type:'line',
      data:{ datasets: F.ORDER.filter(id=>cv.models[id]).map(id=>({
        label:F.NAMES[id], data:cv.strikes.map((k, i)=>({ x:k, y:cv.models[id].heldOutErrorsVolPts[i] })),
        borderColor:COLORS[id], backgroundColor:COLORS[id], borderWidth:1.5, pointRadius:2.5, tension:0,
      })) },
      options:{
        responsive:true, maintainAspectRatio:false, animation:false,
        interaction:{ mode:'nearest', intersect:false },
        plugins:{ legend:{ labels:{ color:'#9b9c8f', font:{ family:'JetBrains Mono', size:10 }, boxWidth:12 } },
          tooltip:{ callbacks:{ title:(it)=> it.length ? `Strike ${it[0].parsed.x.toLocaleString('en-IN')} (hidden from the fit)` : '',
            label:(c)=> `${c.dataset.label}: ${c.parsed.y>=0?'+':''}${c.parsed.y.toFixed(2)} vol pts` } } },
        scales:{
          x:{ type:'linear', ticks:{ color:'#5c5d54', font:{ family:'JetBrains Mono', size:9.5 }, maxRotation:0,
            callback:(v)=> Number(v).toLocaleString('en-IN') }, grid:{ color:'#1d1e18' } },
          y:{ ticks:{ color:'#5c5d54', font:{ family:'JetBrains Mono', size:9.5 }, callback:(v)=> v+' pts' },
            grid:{ color:(c)=> c.tick.value === 0 ? '#5c5d54' : '#1d1e18' },
            title:{ display:true, text:'Model − market IV on unseen strikes', color:'#7d7e72', font:{ family:'JetBrains Mono', size:9.5 } } },
        },
      },
    });
  }

  function render(data){
    lastData = data;
    const cv = data.crossValidation;
    $('valBody').innerHTML = `
      <div class="val-title">${F.esc(data.symbol)} ${F.esc(data.expiry)} · ${cv.quotes} out-of-the-money quotes ·
        ${cv.folds}-fold cross-validation · ${Math.round(data.elapsedMs)} ms</div>
      <div class="val-top">${scoreBadge(data.reliability)}<div class="val-headline">${F.esc(data.headline)}</div></div>
      <div class="val-main">
        ${table(F.modelRows(data))}
        <div class="val-chart"><div class="val-chart-title">Misses on strikes the fit never saw</div>
          <div class="val-chart-body"><canvas id="valHeldOut"></canvas></div></div>
      </div>
      <div class="val-note">Each model is calibrated ${cv.folds} times, each time with every ${cv.folds}${cv.folds===2?'nd':cv.folds===3?'rd':'th'} strike hidden,
        and then prices the hidden strikes. A model that only fits well when it has seen the quote (high ratio) is
        memorising noise, not describing the market. ★ marks the simplest model whose unseen-strike error ties with the best.</div>
      ${sections.map(s=>`<div class="val-section" id="val-${s.id}"></div>`).join('')}`;
    renderHeldOut(data);
    sections.forEach(s=>{
      const box = $(`val-${s.id}`);
      try{ s.render(data, box); }catch(err){ box.textContent = `${s.title || s.id}: ${err.message}`; }
    });
  }

  async function run(){
    const status = $('valStatus');
    const symbol = ($('pSymbol').value || '').trim();
    const expiry = $('expirySelect').value;
    if(!symbol || !/^\d{2}-[A-Za-z]{3}-\d{4}$/.test(expiry)){
      status.textContent = 'Pick a symbol and expiry first — the check uses that expiry\'s live option chain.';
      status.className = 'mc-status err';
      return;
    }
    const id = ++runId;
    const qs = new URLSearchParams({ expiry, rate:$('pRate').value || 6.5, div:$('pDiv').value || 0, folds:$('valFolds').value });
    const next = F.nextExpiry(Array.from($('expirySelect').options, o=> o.value), expiry);
    if(next) qs.set('nextExpiry', next);
    const previous = History.latest(symbol.toUpperCase(), expiry);
    if(previous){
      Object.entries(F.replayQuery(previous.params)).forEach(([k, v])=> qs.set(k, v));
      qs.set('prevAt', previous.at);
    }
    const strike = parseFloat($('pStrike').value);
    if(strike > 0){
      qs.set('strike', strike);
      qs.set('type', $('btnPut').classList.contains('active') ? 'put' : 'call');
    }
    $('valRun').disabled = true;
    $('valRun').classList.add('loading');
    status.className = 'mc-status';
    status.textContent = `Calibrating every model ${$('valFolds').value} times on the ${symbol} ${expiry} chain…`;
    try{
      const data = await apiGet(`/api/validation/${encodeURIComponent(symbol)}?${qs}`);
      if(id !== runId) return;
      data.previousCheck = previous || null;
      History.save(data);
      render(data);
      status.textContent = 'Done. Lower unseen-strike error = a model you can trust beyond the quotes it was fitted to.';
      window.dispatchEvent(new CustomEvent('validation:result', { detail:data }));
    }catch(err){
      if(id !== runId) return;
      status.textContent = `Validation failed: ${err.message}`;
      status.className = 'mc-status err';
    }finally{
      if(id === runId){ $('valRun').disabled = false; $('valRun').classList.remove('loading'); }
    }
  }

  /* Later checks add a block under the main table: render(data, element). */
  function register(section){
    sections.push(section);
    if(lastData) render(lastData);
  }

  $('valRun').addEventListener('click', run);
  window.Validation = { run, register, last:()=> lastData, F };
})();

/* ---------- Out-of-time replay: last check's parameters on today's prices ---------- */
if(typeof window !== 'undefined' && window.Validation) window.Validation.register({
  id:'replay', title:'Since your last check',
  render(data, box){
    const F = ValidationFormat, rp = data.replay, prev = data.previousCheck;
    if(!rp || !prev){
      box.innerHTML = `<h4>Since your last check</h4><p>This device now remembers today's fit for ${F.esc(data.symbol)} ${F.esc(data.expiry)}.
        Run the check again later — tomorrow is ideal — and the old parameters will be tested on the new prices: the most honest
        out-of-sample test there is, because the future was not available when they were fitted.</p>`;
      return;
    }
    const when = F.ago(Date.parse(prev.at), Date.now());
    const KEYS = { blackScholes:[['vol','σ']], heston:[['vol0','vol'],['xi','ξ'],['rho','ρ']], jumps:[['vol','σ'],['lam','λ'],['jump_mean','jump'],['jump_vol','spread']] };
    const rows = F.ORDER.filter(id=> rp.models[id]).map(id=>{
      const r = rp.models[id];
      const drift = KEYS[id].filter(([k])=> r.drift[k] != null).map(([k, label])=>
        `${label} ${F.paramValue(k, r.previous[k])}→${F.paramValue(k, r.previous[k] + r.drift[k])}`).join(' · ');
      return `<tr class="${rp.bestReplay===id ? 'preferred' : ''}"><td>${F.esc(F.NAMES[id])}${rp.bestReplay===id ? ' <span class="val-star">★</span>' : ''}</td>
        <td><strong>${F.pts(r.replayVolPts)}</strong></td><td>${F.pts(r.refitVolPts)}</td><td>+${F.pts(Math.max(0, r.penaltyVolPts))}</td>
        <td class="val-params">${F.esc(drift)}</td></tr>`;
    }).join('');
    box.innerHTML = `<h4>Since your last check · parameters from ${F.esc(when)} (spot ${Math.round(prev.spot).toLocaleString('en-IN')} → ${Math.round(data.spot).toLocaleString('en-IN')}) on today's prices</h4>
      <table class="val-table val-small"><tr><th>Model</th><th title="Error on today's quotes with the old parameters unchanged">Old parameters</th>
        <th title="Error after refitting today">Refitted</th><th>Penalty</th><th>Parameter drift</th></tr>${rows}</table>
      <p>The future is the one test a model cannot have been tuned to. Parameters that describe something lasting keep pricing
        well as the market moves; ones fitted to a moment's noise lose their edge first. ${F.esc(F.NAMES[rp.bestReplay])} held up best.</p>`;
  },
});

/* ---------- Underfitting: are a model's misses random or systematic? ---------- */
if(typeof window !== 'undefined' && window.Validation) window.Validation.register({
  id:'residuals', title:'Pattern of misses',
  render(data, box){
    const F = ValidationFormat, res = data.residuals;
    if(!res){ box.innerHTML = ''; return; }
    const signedPts = (v)=> v==null ? '—' : `${v>=0?'+':'−'}${Math.abs(v).toFixed(2)} pts`;
    const rows = F.ORDER.filter(id=> res[id]).map(id=>{
      const r = res[id], reading = F.fitReading(data.crossValidation.models[id].verdict, r.pattern);
      return `<tr><td>${F.esc(F.NAMES[id])}</td>
        <td title="Runs of same-sign misses across strikes; noise gives about the expected number">${r.runs} <span class="val-k">expected ${r.expectedRuns.toFixed(1)}</span></td>
        <td title="Chance of this few runs if the misses were random">${r.pValue < 0.001 ? '<0.001' : r.pValue.toFixed(3)}</td>
        <td>${signedPts(r.downsideMeanVolPts)}</td><td>${signedPts(r.upsideMeanVolPts)}</td>
        <td><span class="val-verdict ${reading.cls}">${F.esc(reading.text)}</span></td></tr>`;
    }).join('');
    box.innerHTML = `<h4>Pattern of misses · underfitting vs overfitting</h4>
      <table class="val-table val-small"><tr><th>Model</th><th>Sign runs</th><th>p-value</th><th title="Average model − market IV below the forward (puts)">Downside bias</th>
        <th title="Average model − market IV above the forward (calls)">Upside bias</th><th>Reading</th></tr>${rows}</table>
      <p>Overfitting shows up on unseen strikes; underfitting shows up in the shape of the misses. A model that captures the smile
        misses at random — signs flip often. One that cannot (a flat Black-Scholes line through a smile) misses in long runs:
        too cheap in the wings, too dear in the middle. A p-value under 0.05 means the misses are a pattern, not noise. The right
        model has random misses <em>and</em> holds up on unseen strikes.</p>`;
  },
});

/* ---------- The selected contract under each calibrated model ---------- */
if(typeof window !== 'undefined' && window.Validation) window.Validation.register({
  id:'contract', title:'This contract',
  render(data, box){
    const F = ValidationFormat, c = data.contract;
    if(!c){ box.innerHTML = ''; return; }
    const inr = (v)=> v==null ? '—' : '₹' + Number(v).toLocaleString('en-IN', { minimumFractionDigits:2, maximumFractionDigits:2 });
    const d = (v)=> v==null ? '—' : v.toFixed(3);
    const pref = data.crossValidation.preferred;
    const rows = F.ORDER.filter(id=> c.models[id]).map(id=>{
      const g = c.models[id];
      return `<tr class="${pref===id ? 'preferred' : ''}"><td>${F.esc(F.NAMES[id])}${pref===id ? ' <span class="val-star">★</span>' : ''}</td>
        <td><strong>${inr(g.price)}</strong></td><td>${F.pct(g.iv, 2)}</td><td>${d(g.delta)}</td>
        <td>${g.minVarianceDelta==null ? '—' : d(g.minVarianceDelta)}</td><td>${g.gamma.toExponential(2)}</td><td>${inr(g.vegaPerPoint)}</td></tr>`;
    }).join('');
    const sticky = c.marketVolBlackScholes;
    const stickyRow = sticky ? `<tr class="val-ref"><td>Black-Scholes at this strike's market vol</td><td>${inr(sticky.price)}</td>
      <td>${F.pct(sticky.iv, 2)}</td><td>${d(sticky.delta)}</td><td>—</td><td>—</td><td>—</td></tr>` : '';
    const h = c.models.heston;
    box.innerHTML = `<h4>This contract · ${c.strike.toLocaleString('en-IN')} ${c.type.toUpperCase()} under each calibrated model</h4>
      <table class="val-table val-small"><tr><th>Model</th><th>Price</th><th>Implied vol</th><th title="Calibrated parameters held fixed">Delta</th>
        <th title="Delta that hedges best on average, allowing for volatility moving with the price">Hedge delta</th><th>Gamma</th><th title="Price change for +1 point of volatility">Vega / pt</th></tr>
        ${rows}${stickyRow}</table>
      <p>The calibrated models carry the smile with the price, so their delta differs from Black-Scholes at this strike's own
        volatility${sticky ? ` (${d(h.delta)} vs ${d(sticky.delta)} for Heston)` : ''}. Heston also knows volatility tends to
        ${h && h.minVarianceDelta < h.delta ? 'fall when the price rises' : 'move with the price'}; its <em>hedge delta</em>
        (${d(h.minVarianceDelta)}) allows for that and is the better number for sizing a hedge. ★ = the model the overfitting check prefers.</p>`;
  },
});

/* ---------- Noise floor: model error vs the precision of the quotes ---------- */
if(typeof window !== 'undefined' && window.Validation) window.Validation.register({
  id:'noise', title:'Noise floor',
  render(data, box){
    const F = ValidationFormat, n = data.noise;
    if(!n){ box.innerHTML = ''; return; }
    const CLS = { 'inside the spread':'warn', 'at the noise floor':'ok', 'above the noise floor':'bad' };
    const rows = F.ORDER.filter(id=> n.models[id]).map(id=>{
      const r = n.models[id];
      return `<tr><td>${F.esc(F.NAMES[id])}</td><td>${r.ratio.toFixed(2)}× <span class="val-k">${F.esc(r.reading)}</span></td>
        <td>${r.outOfSampleRatio == null ? '—' : `${r.outOfSampleRatio.toFixed(2)}× <span class="val-k">${F.esc(r.outOfSampleReading)}</span>`}</td>
        <td>${F.pct(r.insideSpreadShare, 0)}</td>
        <td><span class="val-verdict ${CLS[r.outOfSampleReading || r.reading]}">${F.esc(r.outOfSampleReading || r.reading)}</span></td></tr>`;
    }).join('');
    const tight = F.ORDER.filter(id=> n.models[id] && n.models[id].reading === 'inside the spread').map(id=> F.NAMES[id]);
    box.innerHTML = `<h4>Noise floor · the quotes are only precise to ±${F.pts(n.noiseFloorVolPts)} (half the bid-ask spread, ${n.quotesWithSpread} quotes)</h4>
      <table class="val-table val-small"><tr><th>Model</th><th title="Fit error ÷ noise floor">Fit error vs spread</th>
        <th title="Unseen-strike error ÷ noise floor">Unseen error vs spread</th><th title="Share of quotes the model prices inside their bid-ask spread">Inside the spread</th><th>Reading</th></tr>${rows}</table>
      <p>Anything between the bid and the ask is an equally valid price, so no model can be judged more precisely than half the
        spread. Errors well below it mean matching mid-prices more finely than they are known — fitting noise${tight.length ? ` (${F.esc(tight.join(', '))} in sample)` : ''};
        errors well above it are real misfit. A model whose <em>unseen-strike</em> error is already at the noise floor cannot be improved by adding parameters.</p>`;
  },
});

/* ---------- Data check: static no-arbitrage rules on the quotes ---------- */
if(typeof window !== 'undefined' && window.Validation) window.Validation.register({
  id:'arbitrage', title:'Quote check',
  render(data, box){
    const F = ValidationFormat, a = data.arbitrage;
    if(!a){ box.innerHTML = ''; return; }
    const KIND = { bound:'outside price bounds', monotonic:'wrong order', slope:'spread too steep', butterfly:'negative butterfly' };
    if(a.clean){
      box.innerHTML = `<h4>Quote check · ${a.checks} no-arbitrage checks on ${a.legs} quotes</h4>
        <div class="val-ok">✓ All quotes are consistent with each other (allowing for bid-ask spreads).</div>`;
      return;
    }
    const shown = a.violations.slice(0, 6);
    box.innerHTML = `<h4>Quote check · ${a.violations.length} of ${a.checks} no-arbitrage checks fail on ${a.legs} quotes</h4>
      <table class="val-table val-small"><tr><th>Problem</th><th>Strikes</th><th title="By how much, beyond the bid-ask spread">Size</th></tr>
        ${shown.map(v=>`<tr><td>${F.esc(v.message)}</td><td>${v.strikes.map(k=>k.toLocaleString('en-IN')).join(' / ')}</td>
          <td>₹${v.sizeRupees.toFixed(2)} <span class="val-k">${F.esc(KIND[v.type] || v.type)}</span></td></tr>`).join('')}
      </table>
      ${a.violations.length > shown.length ? `<p>…and ${a.violations.length - shown.length} more.</p>` : ''}
      <p>Option prices across strikes must obey simple rules whatever the model — e.g. a higher-strike call can never cost more.
        These quotes break them by more than their bid-ask spread, so they are probably stale or illiquid.
        A flexible model will bend itself to fit them: that is overfitting to bad data. Strikes involved:
        ${a.flaggedStrikes.slice(0, 12).map(k=>k.toLocaleString('en-IN')).join(', ')}${a.flaggedStrikes.length > 12 ? '…' : ''}.</p>`;
  },
});

/* ---------- The distribution the market is pricing (Breeden-Litzenberger) ---------- */
if(typeof window !== 'undefined' && window.Validation) (function(){
  const F = ValidationFormat;
  let chart = null;
  window.Validation.register({
    id:'density', title:'Implied distribution',
    render(data, box){
      const d = data.density;
      if(!d){ box.innerHTML = ''; return; }
      box.innerHTML = `<h4>What the market expects · price distribution at expiry implied by the option prices</h4>
        <div class="val-two">
          <div><div class="val-chart-body"><canvas id="valDensity"></canvas></div></div>
          <div><ul class="val-list">${d.tails.map(t=>`<li>${F.esc(F.tailSentence(t))}</li>`).join('')}</ul>
            <p>Option prices across strikes encode a probability for every price at expiry (the second derivative of the call
              price in strike). It is read off the degree-${d.degree} smile curve chosen by cross-validation, not the raw quotes —
              differentiating noisy quotes twice would mostly show noise. The dashed curve is the bell curve Black-Scholes assumes
              at the at-the-money volatility (${F.pct(d.atmVol)}). Risk-neutral probabilities include a premium for crash
              protection, so they are not a forecast.</p>
            ${d.negativeDensityStrikes.length ? `<p class="val-warnline">The curve implies negative probabilities near
              ${d.negativeDensityStrikes.slice(0, 3).map(k=>Math.round(k).toLocaleString('en-IN')).join(', ')} — the smile is not
              arbitrage-free there; read those regions with care.</p>` : ''}</div>
        </div>`;
      if(!window.Chart) return;
      if(chart) chart.destroy();
      const scale = Math.max(...d.grid.map(g=> g.lognormal), 1e-12);   // plot relative to the bell curve's peak
      chart = new Chart(document.getElementById('valDensity').getContext('2d'), {
        type:'line',
        data:{ datasets:[
          { label:'Market-implied', data:d.grid.map(g=>({ x:g.strike, y:g.density/scale })), borderColor:'#ffb020',
            backgroundColor:'rgba(255,176,32,0.15)', fill:true, borderWidth:2, pointRadius:0, tension:0.2 },
          { label:'Black-Scholes (log-normal)', data:d.grid.map(g=>({ x:g.strike, y:g.lognormal/scale })), borderColor:'#7fd4ff',
            borderDash:[5,4], borderWidth:1.5, pointRadius:0, tension:0.2 },
          { label:'_spot', data:[{ x:data.spot, y:0 }, { x:data.spot, y:1.05 }], borderColor:'rgba(155,156,143,0.5)', borderDash:[2,3], borderWidth:1, pointRadius:0 },
        ] },
        options:{ responsive:true, maintainAspectRatio:false, animation:false, interaction:{ mode:'nearest', intersect:false },
          plugins:{ legend:{ labels:{ color:'#9b9c8f', font:{ family:'JetBrains Mono', size:10 }, boxWidth:12, filter:(i)=> !i.text.startsWith('_') } },
            tooltip:{ filter:(i)=> !i.dataset.label.startsWith('_'), callbacks:{ title:(it)=> it.length ? `Price at expiry ${Math.round(it[0].parsed.x).toLocaleString('en-IN')}` : '',
              label:(c)=> `${c.dataset.label}: ${c.parsed.y.toFixed(2)}` } } },
          scales:{ x:{ type:'linear', ticks:{ color:'#5c5d54', font:{ family:'JetBrains Mono', size:9.5 }, maxRotation:0, callback:(v)=> Number(v).toLocaleString('en-IN') },
                       grid:{ color:'#1d1e18' }, title:{ display:true, text:'Price at expiry (dotted line = spot)', color:'#7d7e72', font:{ family:'JetBrains Mono', size:9.5 } } },
                   y:{ beginAtZero:true, ticks:{ display:false }, grid:{ color:'#1d1e18' }, title:{ display:true, text:'Probability density', color:'#7d7e72', font:{ family:'JetBrains Mono', size:9.5 } } } } },
      });
    },
  });
})();

/* ---------- Put-call parity: the market's own forward and dividend yield ---------- */
if(typeof window !== 'undefined' && window.Validation) (function(){
  const F = ValidationFormat;
  let chart = null;
  window.Validation.register({
    id:'parity', title:'Put-call parity',
    render(data, box){
      const p = data.parity;
      if(!p){ box.innerHTML = ''; return; }
      const inr = (v)=> '₹' + Number(v).toLocaleString('en-IN', { maximumFractionDigits:2 });
      const advice = p.inputConsistent
        ? `<div class="val-ok">✓ Consistent with the ${F.pct(p.inputDividendYield, 2)} dividend yield in the input strip.</div>`
        : `<div class="val-warnline">The market implies a carry of <strong>${F.pct(p.impliedDividendYield, 2)}</strong> a year, not the
             ${F.pct(p.inputDividendYield, 2)} entered — every model will try to "explain" the difference as skew.
             <button class="run-btn secondary" id="valUseDiv">USE ${F.pct(p.impliedDividendYield, 2)}</button></div>`;
      box.innerHTML = `<h4>Put-call parity · forward ${inr(p.forward)} from ${p.pairs} strikes</h4>
        <div class="val-two">
          <div>${advice}
            <p>Each strike quoted on both sides implies a forward price: K + e<sup>rT</sup>(call − put). Their median,
              ${inr(p.forward)}, is the market's own forward (your inputs give ${inr(p.modelForward)}). Strike-to-strike
              scatter is ${inr(p.dispersionPts)}${p.outliers.length ? `; <strong>${p.outliers.map(k=>k.toLocaleString('en-IN')).join(', ')}</strong>
              ${p.outliers.length>1?'are':'is'} far off — a stale call or put there` : ', with no outliers'}.</p></div>
          <div><div class="val-chart-title">Forward implied by each strike</div><div class="val-chart-body"><canvas id="valParity"></canvas></div></div>
        </div>`;
      const btn = document.getElementById('valUseDiv');
      if(btn) btn.addEventListener('click', ()=>{
        const input = document.getElementById('pDiv');
        input.value = (p.impliedDividendYield*100).toFixed(2);
        input.dispatchEvent(new Event('input', { bubbles:true }));
        input.dispatchEvent(new Event('change', { bubbles:true }));
        btn.textContent = 'SET — RE-RUN TO APPLY';
        btn.disabled = true;
      });
      if(!window.Chart) return;
      if(chart) chart.destroy();
      const pts = p.perStrike.map(r=>({ x:r.strike, y:r.forward }));
      chart = new Chart(document.getElementById('valParity').getContext('2d'), {
        type:'scatter',
        data:{ datasets:[
          { label:'Per strike', data:pts, pointRadius:3.5,
            backgroundColor:p.perStrike.map(r=> r.outlier ? '#ff5c5c' : '#eae7dc') },
          { label:'Median forward', type:'line', data:[{ x:pts[0].x, y:p.forward }, { x:pts[pts.length-1].x, y:p.forward }],
            borderColor:'#3ddc84', borderWidth:1.5, pointRadius:0 },
          { label:'From your inputs', type:'line', data:[{ x:pts[0].x, y:p.modelForward }, { x:pts[pts.length-1].x, y:p.modelForward }],
            borderColor:'#7fd4ff', borderDash:[5,4], borderWidth:1.5, pointRadius:0 },
        ] },
        options:{ responsive:true, maintainAspectRatio:false, animation:false,
          plugins:{ legend:{ labels:{ color:'#9b9c8f', font:{ family:'JetBrains Mono', size:10 }, boxWidth:12 } },
            tooltip:{ callbacks:{ label:(c)=> `Strike ${c.parsed.x.toLocaleString('en-IN')}: forward ${inr(c.parsed.y)}` } } },
          scales:{ x:{ ticks:{ color:'#5c5d54', font:{ family:'JetBrains Mono', size:9.5 }, maxRotation:0, callback:(v)=> Number(v).toLocaleString('en-IN') }, grid:{ color:'#1d1e18' } },
                   y:{ ticks:{ color:'#5c5d54', font:{ family:'JetBrains Mono', size:9.5 }, callback:(v)=> Number(v).toLocaleString('en-IN') }, grid:{ color:'#1d1e18' } } } },
      });
    },
  });
})();

/* ---------- Out-of-time: parameters fitted to this expiry, tested on the next ---------- */
if(typeof window !== 'undefined' && window.Validation) window.Validation.register({
  id:'nextExpiry', title:'Next-expiry test',
  render(data, box){
    const F = ValidationFormat, cx = data.crossExpiry;
    if(!cx){ box.innerHTML = ''; return; }
    if(cx.error){
      box.innerHTML = `<h4>Next-expiry test · ${F.esc(cx.expiry)}</h4><p>Could not run: ${F.esc(cx.error)}</p>`;
      return;
    }
    const rows = F.ORDER.filter(id=> cx.models[id]).map(id=>{
      const m = cx.models[id];
      return `<tr class="${cx.bestTransfer===id ? 'preferred' : ''}"><td>${F.esc(F.NAMES[id])}${cx.bestTransfer===id ? ' <span class="val-star">★</span>' : ''}</td>
        <td><strong>${F.pts(m.transferVolPts)}</strong></td><td>${F.pts(m.refitVolPts)}</td><td>+${F.pts(Math.max(m.penaltyVolPts, 0))}</td></tr>`;
    }).join('');
    const best = F.NAMES[cx.bestTransfer];
    box.innerHTML = `<h4>Next-expiry test · fitted to ${F.esc(data.expiry)}, tested on ${F.esc(cx.expiry)} (${cx.days} days, ${cx.quotes} quotes)</h4>
      <table class="val-table val-small"><tr><th>Model</th><th title="Error on the next expiry using today's fitted parameters unchanged">With these parameters</th>
        <th title="Error if the model were refitted to the next expiry">Refitted</th><th title="What was lost by not refitting">Penalty</th></tr>${rows}</table>
      <p>A whole expiry the models never saw. ${F.esc(best)} carries over best: its parameters describe something lasting about the
        market rather than one day's smile. A large penalty means the parameters were tailored to ${F.esc(data.expiry)} alone.</p>`;
  },
});

/* ---------- Smile curve: how many wiggles do the quotes support? ---------- */
if(typeof window !== 'undefined' && window.Validation) (function(){
  const F = ValidationFormat;
  const charts = {};
  const TICK = { color:'#5c5d54', font:{ family:'JetBrains Mono', size:9.5 } };
  const GRID = { color:'#1d1e18' };
  const LEGEND = { labels:{ color:'#9b9c8f', font:{ family:'JetBrains Mono', size:10 }, boxWidth:12 } };
  const title = (text)=> ({ display:true, text, color:'#7d7e72', font:{ family:'JetBrains Mono', size:9.5 } });
  function draw(id, config){
    if(!window.Chart) return;
    if(charts[id]) charts[id].destroy();
    charts[id] = new Chart(document.getElementById(id).getContext('2d'), config);
  }

  window.Validation.register({
    id:'smile', title:'Smile curve',
    render(data, box){
      const sd = data.smileDegree;
      if(!sd){ box.innerHTML = ''; return; }
      const train = sd.degrees.map(d=>({ x:d.degree, y:d.trainVolPts })), loo = sd.degrees.map(d=>({ x:d.degree, y:d.looVolPts }));
      const best = sd.degrees.find(d=> d.degree === sd.bestDegree);
      const flex = sd.degrees[sd.degrees.length-1];
      box.innerHTML = `<h4>Smile curve · degree ${sd.chosenDegree} chosen by leave-one-out cross-validation</h4>
        <div class="val-two">
          <div><div class="val-chart-title">Error vs curve flexibility</div><div class="val-chart-body"><canvas id="valSmileCv"></canvas></div></div>
          <div><div class="val-chart-title">Market smile, chosen curve and most flexible curve</div><div class="val-chart-body"><canvas id="valSmileCurve"></canvas></div></div>
        </div>
        <p>A polynomial through the implied vols, from flat (degree 0) to very bendy (degree ${flex.degree}). The fit to the quotes
          always improves with flexibility (${F.pts(train[0].y)} → ${F.pts(flex.trainVolPts)}), but the error on a quote left out of the fit
          ${flex.looVolPts > best.looVolPts ? `bottoms out at degree ${best.degree} (${F.pts(best.looVolPts)}) and turns back up (${F.pts(flex.looVolPts)} at degree ${flex.degree})` : 'stops improving'}:
          past that point the extra wiggles follow noise. Degree ${sd.chosenDegree} is the simplest curve within one standard error of the best.</p>`;
      draw('valSmileCv', {
        type:'line',
        data:{ datasets:[
          { label:'Fit to the quotes (training)', data:train, borderColor:'#9b9c8f', backgroundColor:'#9b9c8f', borderWidth:1.5, pointRadius:3 },
          { label:'Left-out quote (cross-validated)', data:loo, borderColor:'#ffb020', backgroundColor:'#ffb020', borderWidth:2,
            pointRadius:(c)=> c.raw && c.raw.x === sd.chosenDegree ? 7 : 3, pointStyle:(c)=> c.raw && c.raw.x === sd.chosenDegree ? 'star' : 'circle' },
        ] },
        options:{ responsive:true, maintainAspectRatio:false, animation:false,
          plugins:{ legend:LEGEND, tooltip:{ callbacks:{ title:(it)=> it.length ? `Degree ${it[0].parsed.x}` : '', label:(c)=> `${c.dataset.label}: ${c.parsed.y.toFixed(3)} vol pts` } } },
          scales:{ x:{ type:'linear', ticks:{ ...TICK, stepSize:1 }, grid:GRID, title:title('Polynomial degree (flexibility)') },
                   y:{ beginAtZero:true, ticks:{ ...TICK }, grid:GRID, title:title('RMS error, vol pts') } } },
      });
      draw('valSmileCurve', {
        type:'line',
        data:{ datasets:[
          { label:'Market', type:'scatter', data:data.quotes.map(q=>({ x:q.strike, y:q.iv*100 })), backgroundColor:'#eae7dc', pointRadius:3 },
          { label:`Chosen (degree ${sd.chosenDegree})`, data:sd.curve.map(p=>({ x:p.strike, y:p.iv*100 })), borderColor:'#3ddc84', borderWidth:2, pointRadius:0 },
          { label:`Most flexible (degree ${sd.flexibleDegree})`, data:sd.flexibleCurve.map(p=>({ x:p.strike, y:p.iv*100 })), borderColor:'#ff5c5c', borderDash:[4,3], borderWidth:1.5, pointRadius:0 },
        ] },
        options:{ responsive:true, maintainAspectRatio:false, animation:false, interaction:{ mode:'nearest', intersect:false },
          plugins:{ legend:LEGEND, tooltip:{ callbacks:{ title:(it)=> it.length ? `Strike ${it[0].parsed.x.toLocaleString('en-IN')}` : '', label:(c)=> `${c.dataset.label}: ${c.parsed.y.toFixed(2)}%` } } },
          scales:{ x:{ type:'linear', ticks:{ ...TICK, maxRotation:0, callback:(v)=> Number(v).toLocaleString('en-IN') }, grid:GRID },
                   y:{ ticks:{ ...TICK, callback:(v)=> v+'%' }, grid:GRID, title:title('Implied volatility') } } },
      });
    },
  });
})();

/* ---------- Parameter stability: bootstrap the calibration ---------- */
if(typeof window !== 'undefined' && window.Validation) (function(){
  const F = ValidationFormat;
  const cache = new WeakMap();   // report -> stability promise, so re-renders don't refetch

  function fetchStability(data){
    if(!cache.has(data)){
      const qs = new URLSearchParams({ expiry:data.expiry, rate:data.rate*100, div:data.div*100, samples:20 });
      if(data.contract){ qs.set('strike', data.contract.strike); qs.set('type', data.contract.type); }
      cache.set(data, apiGet(`/api/validation/${encodeURIComponent(data.symbol)}/stability?${qs}`));
    }
    return cache.get(data);
  }

  /* Price range of the input strip's contract across the bootstrap parameter sets. */
  function bandHtml(band){
    if(!band) return '';
    const ids = F.ORDER.filter(id=> band.models[id]);
    if(!ids.length) return '';
    const inr = (v)=> '₹' + Number(v).toLocaleString('en-IN', { minimumFractionDigits:2, maximumFractionDigits:2 });
    const vals = ids.flatMap(id=> [band.models[id].low, band.models[id].high]).concat(band.market != null ? [band.market] : []);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const pad = (hi - lo) * 0.08 || hi * 0.01 || 1;
    lo -= pad; hi += pad;
    const at = (v)=> ((v - lo) / (hi - lo) * 100).toFixed(2);
    return `<div class="val-band"><div class="val-chart-title">${band.strike.toLocaleString('en-IN')} ${band.type.toUpperCase()}: price range from parameter uncertainty (90% of refits)</div>
      ${ids.map(id=>{
        const b = band.models[id];
        return `<div class="val-band-row"><span class="lbl">${F.esc(F.NAMES[id])}</span>
          <span class="track">${band.market != null ? `<span class="mkt" style="left:${at(band.market)}%" title="Market ${inr(band.market)}"></span>` : ''}
            <span class="rng" style="left:${at(b.low)}%; width:${Math.max(0.6, at(b.high) - at(b.low)).toFixed(2)}%"></span></span>
          <span class="txt">${inr(b.low)} – ${inr(b.high)}${b.widthPct != null ? ` · ±${(b.widthPct*50).toFixed(1)}%` : ''}</span></div>`;
      }).join('')}
      <p>${band.market != null ? `White tick = market mid ${inr(band.market)}. ` : ''}Even where a parameter wanders, what matters for a
        trade is whether this contract's <em>price</em> does: a narrow band means the fit's uncertainty is irrelevant here; a market
        price outside every band means the models genuinely disagree with it.</p></div>`;
  }

  function html(result){
    const rows = F.stabilityRows(result);
    const blocks = F.ORDER.filter(id=> result.models[id]).map(id=>{
      const m = result.models[id];
      return `<div class="val-stab-model"><div class="val-stab-name">${F.esc(F.NAMES[id])}
          <span class="val-verdict ${F.STATUS_CLASS[m.status]}">${F.esc(m.status)}</span></div>
        ${rows.filter(r=>r.model===id).map(r=>`
          <div class="val-stab-row" title="90% of refits fell in ${F.esc(r.range)}: ${(r.share*100).toFixed(0)}% of the allowed range">
            <span class="lbl">${F.esc(r.label)}</span>
            <span class="est">${F.esc(r.estimate)}</span>
            <span class="bar"><span class="${r.cls}" style="width:${Math.max(2, Math.min(100, r.share*100)).toFixed(1)}%"></span></span>
            <span class="rng">${F.esc(r.range)}${r.atBound ? ' · on limit' : ''}</span>
          </div>`).join('')}
      </div>`;
    }).join('');
    const shaky = rows.filter(r=> r.status === 'unidentified' || r.atBound).map(r=> `${r.modelName}: ${r.label.toLowerCase()}${r.atBound ? " (stuck on its limit)" : ""}`);
    const rec = result.recovery || {};
    const recIds = F.ORDER.filter(id=> rec[id]);
    const recovery = recIds.length ? `<div class="val-recovery"><span class="lbl">Self-test</span>${recIds.map(id=>{
        const r = rec[id], lost = Object.values(r.params).filter(p=> !p.recovered).map(p=> p.label.toLowerCase());
        return `<span class="val-verdict ${r.recovered ? 'ok' : 'bad'}" title="Prices generated by the fitted ${F.esc(F.NAMES[id])} model plus ${r.noiseVolPts.toFixed(2)} vol pts of noise, recalibrated ${r.trials} times">
          ${F.esc(F.NAMES[id])}: ${r.recovered ? 'recovers its own parameters' : `cannot recover its own ${F.esc(lost.join(', '))}`}</span>`;
      }).join('')}</div>` : '';
    return `<h4>Parameter stability · ${result.samples} bootstrap refits · ${Math.round(result.elapsedMs)} ms</h4>
      <div class="val-stab">${blocks}</div>${recovery}${bandHtml(result.priceBand)}
      <p>Each model was recalibrated on ${result.samples} resampled versions of today's quotes. Bars show how much of its
        allowed range each parameter wandered over (90% of refits). A parameter the market pins down stays put;
        ${shaky.length ? `<strong>${F.esc(shaky.join(', '))}</strong> ${shaky.length>1?'are':'is'} not pinned down by this expiry, so treat ${shaky.length>1?'those values':'that value'} as a guess, not a measurement.`
          : 'here every parameter is pinned down well.'}
        The self-test goes further: it generates prices from each fitted model, adds noise the size of its real misses and
        recalibrates. A model that cannot recover parameters from its own data has more knobs than this chain can set.</p>`;
  }

  window.Validation.register({
    id:'stability', title:'Parameter stability',
    render(data, box){
      box.innerHTML = '<h4>Parameter stability</h4><p>Recalibrating on 20 resampled versions of the chain…</p>';
      fetchStability(data).then((result)=>{ if(box.isConnected) box.innerHTML = html(result); })
        .catch((err)=>{ if(box.isConnected) box.innerHTML = `<h4>Parameter stability</h4><p>Could not run: ${F.esc(err.message)}</p>`; });
    },
  });
})();
