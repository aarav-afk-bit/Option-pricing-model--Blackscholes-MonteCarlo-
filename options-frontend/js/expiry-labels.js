/* Expiry dropdown: label each date with the days left and whether it is a
   weekly or the monthly expiry ("30-Dec-2026 · 14d · monthly"). Index
   options have several expiries a month; the monthly one (the last in its
   month) is usually the most liquid, and the days left is what every price
   on the page depends on. Option values stay the plain date, so nothing
   that reads the selection changes. */

/* ---------- Pure helpers (no DOM), unit-tested in node ---------- */
const ExpiryLabels = (function(){
  const MONTHS = { jan:0, feb:1, mar:2, apr:3, may:4, jun:5, jul:6, aug:7, sep:8, oct:9, nov:10, dec:11 };
  const RE = /^(\d{2})-([A-Za-z]{3})-(\d{4})$/;

  function parse(expiry){
    const m = RE.exec(expiry || '');
    if(!m) return null;
    const month = MONTHS[m[2].toLowerCase()];
    return month == null ? null : { y:Number(m[3]), m:month, d:Number(m[1]) };
  }

  /* Calendar days from `today` (a Date, read in India time) to expiry, counting today as the app does. */
  function daysLeft(expiry, today){
    const p = parse(expiry);
    if(!p) return null;
    const ist = new Date(today.getTime() + 330 * 60000);
    const start = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate());
    return Math.max(Math.round((Date.UTC(p.y, p.m, p.d) - start) / 86400000), 0) + 1;
  }

  /* expiry -> 'monthly' | 'weekly': the last listed expiry of each calendar month is the monthly. */
  function kinds(expiries){
    const last = {};
    expiries.forEach(e=>{
      const p = parse(e);
      if(!p) return;
      const key = `${p.y}-${p.m}`, t = Date.UTC(p.y, p.m, p.d);
      if(!last[key] || t > last[key].t) last[key] = { e, t };
    });
    const monthly = new Set(Object.values(last).map(x=> x.e));
    const out = {};
    expiries.forEach(e=>{ if(parse(e)) out[e] = monthly.has(e) ? 'monthly' : 'weekly'; });
    return out;
  }

  function label(expiry, kind, days){
    return days == null ? expiry : `${expiry} · ${days}d · ${kind}`;
  }

  return { parse, daysLeft, kinds, label };
})();

if(typeof document !== 'undefined' && document.getElementById('expirySelect')) (function(){
  const select = document.getElementById('expirySelect');
  // Room for the label: the header caps selects at 170px on wide screens (phones stretch them anyway).
  const style = document.createElement('style');
  style.textContent = '@media (min-width:721px){ select.sel#expirySelect{ max-width:240px; } }';
  document.head.appendChild(style);
  function relabel(){
    const options = [...select.options].filter(o=> ExpiryLabels.parse(o.value));
    if(!options.length) return;
    const kinds = ExpiryLabels.kinds(options.map(o=> o.value));
    const now = new Date();
    options.forEach(o=>{
      // Same count as the "days" input (app.js's daysToExpiry) when it is loaded.
      const days = typeof daysToExpiry === 'function' ? daysToExpiry(o.value) : ExpiryLabels.daysLeft(o.value, now);
      o.textContent = ExpiryLabels.label(o.value, kinds[o.value], days);
    });
  }
  // app.js rebuilds the options for every symbol; label them each time (and daily, past midnight).
  new MutationObserver(relabel).observe(select, { childList:true });
  setInterval(relabel, 15 * 60 * 1000);
  relabel();
})();
