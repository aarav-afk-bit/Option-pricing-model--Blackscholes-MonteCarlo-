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

  return { NAMES, ORDER, pts, pct, esc, verdictClass, paramsText, modelRows, paramValue, stabilityRows, STATUS_CLASS, nextExpiry };
})();

if(typeof document !== 'undefined' && document.getElementById('validation')) (function(){
  const F = ValidationFormat;
  const $ = (id)=> document.getElementById(id);
  const COLORS = { blackScholes:'#7fd4ff', heston:'#ffb020', jumps:'#c792ea' };
  const sections = [];
  let lastData = null, runId = 0, chart = null;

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
      <div class="val-headline">${F.esc(data.headline)}</div>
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
    $('valRun').disabled = true;
    $('valRun').classList.add('loading');
    status.className = 'mc-status';
    status.textContent = `Calibrating every model ${$('valFolds').value} times on the ${symbol} ${expiry} chain…`;
    try{
      const data = await apiGet(`/api/validation/${encodeURIComponent(symbol)}?${qs}`);
      if(id !== runId) return;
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

/* ---------- Parameter stability: bootstrap the calibration ---------- */
if(typeof window !== 'undefined' && window.Validation) (function(){
  const F = ValidationFormat;
  const cache = new WeakMap();   // report -> stability promise, so re-renders don't refetch

  function fetchStability(data){
    if(!cache.has(data)){
      const qs = new URLSearchParams({ expiry:data.expiry, rate:data.rate*100, div:data.div*100, samples:20 });
      cache.set(data, apiGet(`/api/validation/${encodeURIComponent(data.symbol)}/stability?${qs}`));
    }
    return cache.get(data);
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
    return `<h4>Parameter stability · ${result.samples} bootstrap refits · ${Math.round(result.elapsedMs)} ms</h4>
      <div class="val-stab">${blocks}</div>
      <p>Each model was recalibrated on ${result.samples} resampled versions of today's quotes. Bars show how much of its
        allowed range each parameter wandered over (90% of refits). A parameter the market pins down stays put;
        ${shaky.length ? `<strong>${F.esc(shaky.join(', '))}</strong> ${shaky.length>1?'are':'is'} not pinned down by this expiry, so treat ${shaky.length>1?'those values':'that value'} as a guess, not a measurement.`
          : 'here every parameter is pinned down well.'}</p>`;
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
