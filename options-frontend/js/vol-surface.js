/* Volatility surface: implied volatility by moneyness (strike / spot) across
   the next few expiries, as a heatmap from /api/vol-surface. Read across a
   row for the skew of one expiry, down a column for how volatility changes
   with time at the same moneyness. Loads with each new symbol. */

/* ---------- Pure helpers (no DOM), unit-tested in node ---------- */
const VolSurface = (function(){
  /* Colour for an IV between lo and hi: cool blue (low) to amber to red (high). */
  function colour(iv, lo, hi){
    if(iv == null || !isFinite(iv)) return 'transparent';
    const t = hi > lo ? Math.min(Math.max((iv - lo) / (hi - lo), 0), 1) : 0.5;
    const stops = [[127, 212, 255], [255, 176, 32], [255, 92, 92]];
    const seg = t < 0.5 ? 0 : 1, f = t < 0.5 ? t * 2 : (t - 0.5) * 2;
    const c = stops[seg].map((a, i)=> Math.round(a + (stops[seg + 1][i] - a) * f));
    return `rgba(${c[0]},${c[1]},${c[2]},0.35)`;
  }

  function range(rows){
    const all = rows.flatMap(r=> r.ivs).filter(v=> v != null && isFinite(v));
    return all.length ? { lo:Math.min(...all), hi:Math.max(...all) } : null;
  }

  /* One-line reading: skew of the nearest expiry and the term slope at the money. */
  function reading(data){
    const rows = data.rows, m = data.moneyness, atm = m.indexOf(1);
    if(!rows.length || atm < 0) return '';
    const near = rows[0].ivs, lo = m.indexOf(0.95), hi = m.indexOf(1.05);
    const parts = [];
    if(near[lo] != null && near[hi] != null){
      const skew = near[lo] - near[hi];
      parts.push(`In ${rows[0].expiry}, a strike 5% below the price trades at ${skew >= 0 ? skew.toFixed(1) + ' vol points more' : Math.abs(skew).toFixed(1) + ' vol points less'} than one 5% above.`);
    }
    const first = rows[0].ivs[atm], last = rows[rows.length - 1].ivs[atm];
    if(rows.length > 1 && first != null && last != null){
      const d = last - first;
      parts.push(Math.abs(d) < 0.5 ? 'At the money, volatility is about the same across expiries.'
        : d > 0 ? `At the money, later expiries carry more volatility (+${d.toFixed(1)} pts): calmer near term than later.`
        : `At the money, the nearest expiry carries the most volatility (${Math.abs(d).toFixed(1)} pts more): an event is priced soon.`);
    }
    return parts.join(' ');
  }

  return { colour, range, reading };
})();

if(typeof document !== 'undefined' && document.getElementById('surfaceCard')) (function(){
  const $ = (id)=> document.getElementById(id);
  let loadedFor = null, lastData = null;

  function render(data){
    const body = $('surfaceBody');
    if(!data.rows.length){ body.innerHTML = '<div class="surf-empty">NSE reported no implied volatility for these expiries.</div>'; return; }
    const r = VolSurface.range(data.rows);
    const selected = $('expirySelect').value;
    body.innerHTML = `<div class="surf-wrap"><table class="surf-table">
        <tr><th>Expiry \\ strike</th>${data.moneyness.map(m=>`<th class="${m === 1 ? 'atm' : ''}" title="Strike ${Math.round(data.spot * m).toLocaleString('en-IN')}">${Math.round(m * 1000) / 10}%</th>`).join('')}</tr>
        ${data.rows.map(row=>`<tr class="${row.expiry === selected ? 'sel' : ''}"><th>${row.expiry} <span class="surf-k">${row.days}d</span></th>${
          row.ivs.map((v, i)=>`<td style="background:${VolSurface.colour(v, r.lo, r.hi)}" title="${row.expiry}, strike ${Math.round(data.spot * data.moneyness[i]).toLocaleString('en-IN')}">${v == null ? '—' : v.toFixed(1)}</td>`).join('')}</tr>`).join('')}
      </table></div>
      <div class="surf-note">${VolSurface.reading(data)} Implied volatility in %, by strike as a share of the price (${Math.round(data.spot).toLocaleString('en-IN')}); blue = cheaper volatility, red = dearer. "—" where NSE quotes no strike that far out.</div>`;
  }

  async function load(symbol){
    loadedFor = symbol;
    $('surfaceBody').innerHTML = '<div class="surf-empty">Reading every expiry…</div>';
    try{
      const data = await apiGet(`/api/vol-surface/${encodeURIComponent(symbol)}?max=4`);
      if(symbol === loadedFor){ lastData = data; render(data); }
    }catch(err){
      if(symbol === loadedFor) $('surfaceBody').innerHTML = `<div class="surf-empty">Could not load the surface: ${err.message}</div>`;
    }
  }

  new MutationObserver(()=>{
    const m = /^LIVE CHAIN LOADED — (.+)$/.exec($('statusText').textContent);
    if(m && m[1].trim() !== loadedFor) load(m[1].trim());
  }).observe($('statusText'), { childList:true, characterData:true, subtree:true });
  $('expirySelect').addEventListener('change', ()=>{ if(lastData) render(lastData); });
})();
