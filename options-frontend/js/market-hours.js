/* Market hours: NSE's equity derivatives trade 09:15-15:30 IST, Monday to
   Friday. Outside those hours the "live" chain is the last session's: last
   traded prices can be many hours old and bid/ask quotes mostly vanish, so
   implied volatility, the mispricing views and fair-value comparisons are
   less reliable. This shows a notice when that is the case - from the clock,
   and from the chain itself (no quotes during trading hours usually means a
   trading holiday, which the clock can't know). */

/* ---------- Pure logic (no DOM), unit-tested in node ---------- */
const MarketHours = (function(){
  const IST_OFFSET_MIN = 330;                 // UTC+5:30, no daylight saving
  const OPEN_MIN = 9 * 60 + 15, CLOSE_MIN = 15 * 60 + 30;
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  /* Day of week and minutes since midnight in India for an instant. */
  function ist(date){
    const t = new Date(date.getTime() + IST_OFFSET_MIN * 60000);
    return { day:t.getUTCDay(), minutes:t.getUTCHours() * 60 + t.getUTCMinutes() };
  }

  /* { open, minutesToClose | minutesToOpen, nextOpenDay } for an instant (holidays not known). */
  function state(date){
    const { day, minutes } = ist(date);
    const weekday = day >= 1 && day <= 5;
    if(weekday && minutes >= OPEN_MIN && minutes < CLOSE_MIN) return { open:true, minutesToClose:CLOSE_MIN - minutes };
    // Next weekday session.
    let ahead = weekday && minutes < OPEN_MIN ? 0 : 1;
    while(((day + ahead) % 7 === 0) || ((day + ahead) % 7 === 6)) ahead++;
    const minutesToOpen = ahead * 1440 + OPEN_MIN - minutes;
    return { open:false, minutesToOpen, nextOpenDay: ahead === 0 ? 'today' : ahead === 1 ? 'tomorrow' : DAYS[(day + ahead) % 7],
             session: weekday && minutes >= CLOSE_MIN ? 'after the close' : weekday ? 'before the open' : 'weekend' };
  }

  /* Share of chain legs (one expiry: { strike: { CE, PE } }) quoting both a bid and an ask. */
  function quotedShare(legs){
    let total = 0, quoted = 0;
    Object.values(legs || {}).forEach(row=> ['CE', 'PE'].forEach(side=>{
      const leg = row[side];
      if(!leg) return;
      total++;
      if(leg.bid > 0 && leg.ask > 0) quoted++;
    }));
    return total ? quoted / total : null;
  }

  function duration(minutes){
    const h = Math.floor(minutes / 60), m = minutes % 60;
    return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m} min`;
  }

  /* The notice to show, or null when the market is open and quoting. */
  function notice(date, share){
    const s = state(date);
    if(!s.open){
      return { level:'closed', text:`NSE is closed (${s.session}); it opens ${s.nextOpenDay} at 09:15 IST, in ${duration(s.minutesToOpen)}. ` +
        'Prices shown are from the last session: last-traded prices can be hours old and most bid/ask quotes are missing, ' +
        'so implied volatility and fair-value comparisons are less reliable until trading resumes.' };
    }
    if(share != null && share < 0.05){
      return { level:'noquotes', text:'It is trading hours, but NSE is sending almost no bid/ask quotes for this expiry — it may be a trading ' +
        'holiday, or the market has paused. Treat the prices as stale.' };
    }
    return null;
  }

  return { ist, state, quotedShare, notice, duration };
})();

if(typeof document !== 'undefined' && document.getElementById('marketBanner')) (function(){
  const $ = (id)=> document.getElementById(id);
  function render(){
    const expiry = $('expirySelect').value;
    // currentChain is app.js's top-level `let`: a global binding, not a window property.
    const legs = typeof currentChain !== 'undefined' && currentChain && currentChain.chain && currentChain.chain[expiry];
    const n = MarketHours.notice(new Date(), legs ? MarketHours.quotedShare(legs) : null);
    const box = $('marketBanner');
    box.classList.toggle('show', !!n);      // .banner is hidden unless .show
    box.textContent = n ? n.text : '';
    box.dataset.level = n ? n.level : '';
  }
  new MutationObserver(()=>{ if(/^LIVE CHAIN LOADED/.test($('statusText').textContent)) render(); })
    .observe($('statusText'), { childList:true, characterData:true, subtree:true });
  $('expirySelect').addEventListener('change', ()=> setTimeout(render, 0));
  setInterval(render, 60000);
  render();
})();
