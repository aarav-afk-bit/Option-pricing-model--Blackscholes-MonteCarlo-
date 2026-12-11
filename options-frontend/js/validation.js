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

  return { NAMES, ORDER, pts, pct, esc, verdictClass, paramsText, modelRows };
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
