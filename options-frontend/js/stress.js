/* Stress test: profit or loss of the contract in the input strip when the
   price AND implied volatility move together - the two risks an option
   holder carries at once. The scenario table above moves price and time;
   this grid moves price and volatility, at a chosen point in time.
   Self-contained: reads the input strip and re-renders after each analysis. */

/* ---------- Pure maths (no DOM), unit-tested in node ---------- */
const StressMath = (function(){
  const SPOT_MOVES = [-0.10, -0.07, -0.05, -0.03, -0.01, 0, 0.01, 0.03, 0.05, 0.07, 0.10];
  const VOL_SHIFTS = [-0.10, -0.05, -0.02, 0, 0.02, 0.05, 0.10];   // absolute, in volatility (0.05 = 5 points)
  const MIN_VOL = 0.01;

  /* P&L of `qty` units bought (side=1) or sold (side=-1) at `premium`, for each spot move (rows)
     and volatility shift (columns), with `daysLeft` calendar days to expiry. */
  function grid(p, type, premium, qty, side, daysLeft, moves = SPOT_MOVES, shifts = VOL_SHIFTS){
    const T = Math.max(daysLeft, 0) / 365;
    return moves.map(m=> shifts.map(dv=>{
      const S = p.S * (1 + m), vol = Math.max(p.sigma + dv, MIN_VOL);
      const bs = blackScholes(S, p.K, T, p.r, vol, p.q);
      return side * ((type === 'call' ? bs.call : bs.put) - premium) * qty;
    }));
  }

  function extremes(cells, moves = SPOT_MOVES, shifts = VOL_SHIFTS){
    let worst = { pnl:Infinity }, best = { pnl:-Infinity };
    cells.forEach((row, i)=> row.forEach((pnl, j)=>{
      if(pnl < worst.pnl) worst = { pnl, move:moves[i], shift:shifts[j] };
      if(pnl > best.pnl) best = { pnl, move:moves[i], shift:shifts[j] };
    }));
    return { worst, best };
  }

  /* Days left after `elapsed` ('now' | '1' | '7' | 'half' | 'expiry'). */
  function daysLeftAfter(days, elapsed){
    if(elapsed === 'expiry') return 0;
    if(elapsed === 'half') return Math.ceil(days / 2);
    return Math.max(days - (Number(elapsed) || 0), 0);
  }

  /* Background colour for a cell: green for gains, red for losses, stronger as |pnl| grows. */
  function heat(pnl, scale){
    if(!scale || !isFinite(pnl) || Math.abs(pnl) < 1e-9) return 'transparent';
    const a = (0.08 + 0.5 * Math.min(Math.abs(pnl) / scale, 1)).toFixed(3);
    return pnl > 0 ? `rgba(61,220,132,${a})` : `rgba(255,92,92,${a})`;
  }

  return { SPOT_MOVES, VOL_SHIFTS, grid, extremes, daysLeftAfter, heat };
})();

if(typeof document !== 'undefined' && document.getElementById('stressCard')) (function(){
  const $ = (id)=> document.getElementById(id);
  const money = (v)=>{
    const a = Math.abs(v), s = v < 0 ? '−' : v > 0 ? '+' : '';
    return s + '₹' + (a >= 1e7 ? (a/1e7).toFixed(2)+'Cr' : a >= 1e5 ? (a/1e5).toFixed(2)+'L' : a >= 1e3 ? (a/1e3).toFixed(1)+'k' : a.toFixed(0));
  };
  const pctMove = (m)=> m === 0 ? 'Flat' : `${m > 0 ? '+' : '−'}${Math.abs(m*100).toFixed(0)}%`;
  const volShift = (d)=> d === 0 ? 'IV now' : `${d > 0 ? '+' : '−'}${Math.abs(d*100).toFixed(0)} pts`;

  function inputs(){
    const num = (id)=> parseFloat($(id).value);
    const S = num('pSpot'), K = num('pStrike'), days = num('pDays'), sigma = num('pVol') / 100;
    if(!(S > 0 && K > 0 && days > 0 && sigma > 0)) return null;
    const r = (isNaN(num('pRate')) ? 6.5 : num('pRate')) / 100, q = (num('pDiv') || 0) / 100;
    const type = $('btnPut').classList.contains('active') ? 'put' : 'call';
    const bs = blackScholes(S, K, days / 365, r, sigma, q);
    const fair = type === 'call' ? bs.call : bs.put;
    const market = num('pMarket');
    // app.js keeps these as top-level `let`s: global bindings, not window properties.
    const ref = typeof companiesRef !== 'undefined' && typeof currentSymbol !== 'undefined'
      ? companiesRef.find(c=> c.symbol === currentSymbol) : null;
    return { p:{ S, K, r, q, sigma }, days, type, premium: market > 0 ? market : fair, usedMarket: market > 0,
             qty: ref && ref.lotSize ? ref.lotSize : 1 };
  }

  function render(){
    const inp = inputs();
    if(!inp){ $('stressBody').innerHTML = '<div class="stress-empty">Fetch live data (or fill the input strip) to stress-test the contract.</div>'; return; }
    const side = $('stressSide').value === 'short' ? -1 : 1;
    const left = StressMath.daysLeftAfter(inp.days, $('stressWhen').value);
    const cells = StressMath.grid(inp.p, inp.type, inp.premium, inp.qty, side, left);
    const scale = Math.max(...cells.flat().map(Math.abs));
    const { worst, best } = StressMath.extremes(cells);
    const at = (i, j)=> cells[i][j];
    const zeroRow = StressMath.SPOT_MOVES.indexOf(0), zeroCol = StressMath.VOL_SHIFTS.indexOf(0);
    const volOnly = (at(zeroRow, zeroCol + 1) - at(zeroRow, zeroCol - 1)) / ((StressMath.VOL_SHIFTS[zeroCol + 1] - StressMath.VOL_SHIFTS[zeroCol - 1]) * 100);
    const head = `<tr><th>Price ↓ · IV →</th>${StressMath.VOL_SHIFTS.map(d=>`<th class="${d===0?'now':''}">${volShift(d)}</th>`).join('')}</tr>`;
    const body = StressMath.SPOT_MOVES.map((m, i)=> `<tr class="${m===0?'now':''}"><th title="Price ${Math.round(inp.p.S*(1+m)).toLocaleString('en-IN')}">${pctMove(m)}</th>${
      cells[i].map((pnl, j)=> `<td style="background:${StressMath.heat(pnl, scale)}" class="${StressMath.VOL_SHIFTS[j]===0 && m===0 ? 'origin' : ''}"
        title="Price ${pctMove(m)}, IV ${volShift(StressMath.VOL_SHIFTS[j])} (${((inp.p.sigma + StressMath.VOL_SHIFTS[j])*100).toFixed(1)}%): ${money(pnl)}">${money(pnl)}</td>`).join('')}</tr>`).join('');
    const unit = inp.qty > 1 ? `per lot of ${inp.qty}` : 'per unit';
    const when = left === 0 ? 'at expiry (volatility no longer matters)' : left === inp.days ? 'right now' : `with ${left} day${left===1?'':'s'} left`;
    $('stressBody').innerHTML = `
      <div class="stress-wrap"><table class="stress-table">${head}${body}</table></div>
      <div class="stress-note">${side > 0 ? 'Long' : 'Short'} ${inp.p.K.toLocaleString('en-IN')} ${inp.type.toUpperCase()} at ${money(inp.premium).replace('+','')}
        (${inp.usedMarket ? 'market premium' : 'Black-Scholes fair value'}), ${unit}, ${when}.
        Worst cell ${money(worst.pnl)} (price ${pctMove(worst.move)}, IV ${volShift(worst.shift)}); best ${money(best.pnl)}
        (price ${pctMove(best.move)}, IV ${volShift(best.shift)}).
        ${left > 0 ? `With the price unchanged, each point of implied volatility is worth about ${money(volOnly)} ${unit} — a big move in IV alone, as after results, can outweigh a correct view on direction.` : ''}
        Black-Scholes repricing with the rate and dividend in the input strip. Educational only.</div>`;
  }

  ['stressSide', 'stressWhen'].forEach(id=> $(id).addEventListener('change', render));
  new MutationObserver(()=>{ if(/^(LIVE —|LOCAL RECALC)/.test($('statusText').textContent)) render(); })
    .observe($('statusText'), { childList:true, characterData:true, subtree:true });
  render();
})();
