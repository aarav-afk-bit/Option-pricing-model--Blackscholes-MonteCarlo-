/* Saved strategies: keep a Strategy Builder position under a name and bring
   it back later. A saved position keeps the premiums it was saved with, so
   reopening it after the market has moved shows how the position has done
   since - a simple way to track a trade you entered. Kept in this browser
   only (localStorage). Positions are tied to a symbol and expiry: load that
   chain first. */

/* ---------- Pure helpers (no DOM), unit-tested in node ---------- */
const StrategySaves = (function(){
  const MAX = 20;
  const SIDES = new Set(['buy', 'sell']), TYPES = new Set(['call', 'put']);

  function cleanLeg(l){
    const leg = { side:l.side, type:l.type, strike:Number(l.strike), qty:Math.round(Number(l.qty)), premium:Number(l.premium), iv:Number(l.iv) };
    const ok = SIDES.has(leg.side) && TYPES.has(leg.type) && leg.strike > 0 && leg.qty >= 1 && leg.premium >= 0 && leg.iv > 0;
    return ok ? leg : null;
  }

  /* A position as stored, or null if it can't be saved. */
  function entry(name, symbol, expiry, legs, now = new Date()){
    const clean = (legs || []).map(cleanLeg);
    const label = String(name || '').trim().slice(0, 40);
    if(!label || !symbol || !expiry || !clean.length || clean.some(l=> !l)) return null;
    return { name:label, symbol, expiry, legs:clean, savedAt:now.toISOString() };
  }

  /* Add or replace (same name, symbol and expiry), newest first, at most MAX. */
  function upsert(list, e){
    const same = (x)=> x.name === e.name && x.symbol === e.symbol && x.expiry === e.expiry;
    return [e, ...list.filter(x=> !same(x))].slice(0, MAX);
  }

  /* Stored data -> valid entries only (anything malformed is dropped, not trusted). */
  function parse(raw){
    let list;
    try{ list = JSON.parse(raw || '[]'); }catch(e){ return []; }
    if(!Array.isArray(list)) return [];
    return list.map((x)=>{
      const e = x && entry(x.name, x.symbol, x.expiry, x.legs);
      return e && { ...e, savedAt:typeof x.savedAt === 'string' ? x.savedAt : e.savedAt };
    }).filter(Boolean);
  }

  return { MAX, entry, upsert, parse };
})();

if(typeof document !== 'undefined' && document.getElementById('strategyBuilder')) document.addEventListener('DOMContentLoaded', ()=>{
  const $ = (id)=> document.getElementById(id);
  const KEY = 'strategySaves.v1';
  const esc = (s)=> String(s).replace(/[&<>"]/g, (c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const load = ()=>{ try{ return StrategySaves.parse(localStorage.getItem(KEY)); }catch(e){ return []; } };
  const store = (list)=>{ try{ localStorage.setItem(KEY, JSON.stringify(list)); return true; }catch(e){ return false; } };
  let saves = load();

  const bar = document.createElement('div');
  bar.className = 'strat-saves';
  bar.innerHTML = `<input id="stratSaveName" type="text" maxlength="40" placeholder="Name this position…" aria-label="Name for the saved position">
    <button class="run-btn secondary" id="stratSave">SAVE</button>
    <select id="stratSaved" aria-label="Saved positions"></select>
    <button class="run-btn secondary" id="stratLoad">LOAD</button>
    <button class="strat-del" id="stratDelete" title="Delete the selected saved position" aria-label="Delete saved position">✕</button>
    <span class="strat-saves-msg" id="stratSaveMsg"></span>`;
  bar.style.cssText = 'display:flex; flex-wrap:wrap; gap:6px; align-items:center; padding:8px 13px; border-bottom:1px solid var(--border-soft); font-size:10.5px;';
  const body = $('strategyBuilder').querySelector('.strat-body');
  body.parentNode.insertBefore(bar, body);
  const fieldCss = 'background:var(--panel2); border:1px solid var(--border); color:var(--text); font-family:var(--mono); font-size:10.5px; padding:5px 7px; border-radius:4px;';
  $('stratSaveName').style.cssText = fieldCss + 'width:170px;';
  $('stratSaved').style.cssText = fieldCss + 'max-width:240px;';
  bar.querySelectorAll('.run-btn').forEach(b=> b.style.cssText = 'padding:5px 10px; font-size:10px;');
  $('stratDelete').style.cssText = 'background:none; border:none; color:var(--text-faint); cursor:pointer; font-size:12px;';
  $('stratSaveMsg').style.cssText = 'color:var(--text-faint);';

  const say = (text)=>{ $('stratSaveMsg').textContent = text; };
  function fill(){
    $('stratSaved').innerHTML = saves.length
      ? saves.map((s, i)=> `<option value="${i}">${esc(s.name)} · ${esc(s.symbol)} ${esc(s.expiry)}</option>`).join('')
      : '<option value="">No saved positions</option>';
    $('stratLoad').disabled = $('stratDelete').disabled = !saves.length;
  }

  $('stratSave').addEventListener('click', ()=>{
    // currentSymbol is app.js's top-level `let` (a global, not a window property).
    const symbol = typeof currentSymbol !== 'undefined' ? currentSymbol : null;
    const e = StrategySaves.entry($('stratSaveName').value, symbol, $('expirySelect').value, window.StrategyBuilder.legs());
    if(!e){ say('Build a position and give it a name first.'); return; }
    saves = StrategySaves.upsert(saves, e);
    say(store(saves) ? `Saved "${e.name}".` : 'Could not save: this browser is not storing data.');
    fill();
  });

  $('stratLoad').addEventListener('click', ()=>{
    const s = saves[Number($('stratSaved').value)];
    if(!s) return;
    const symbol = typeof currentSymbol !== 'undefined' ? currentSymbol : null;
    if(symbol !== s.symbol || $('expirySelect').value !== s.expiry){
      say(`Load ${s.symbol} ${s.expiry} first, then press Load.`);
      return;
    }
    const legs = window.StrategyBuilder.legs();
    legs.splice(0, legs.length, ...s.legs.map(l=> ({ ...l })));
    window.StrategyBuilder.render();
    document.querySelectorAll('#stratPresets [data-preset]').forEach(x=> x.classList.remove('active'));
    say(`Loaded "${s.name}" with the premiums saved on ${new Date(s.savedAt).toLocaleDateString('en-IN', { day:'numeric', month:'short' })}.`);
  });

  $('stratDelete').addEventListener('click', ()=>{
    const i = Number($('stratSaved').value);
    if(!saves[i]) return;
    const name = saves[i].name;
    saves = saves.filter((_, j)=> j !== i);
    store(saves);
    fill();
    say(`Deleted "${name}".`);
  });

  fill();
});
