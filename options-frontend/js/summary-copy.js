/* ============================================================
   COPY SUMMARY AS TEXT
   A "Copy" button on the plain-English summary card that puts the
   summary on the clipboard as plain text - title, one bullet per
   point, the disclaimer and a link back - ready to paste into a chat
   or a note. Uses navigator.clipboard, falling back to a hidden
   textarea + execCommand where the Clipboard API isn't allowed
   (plain http, some in-app browsers).
============================================================ */
const SummaryCopy = (() => {
  /* Collapse whitespace the way the rendered text reads. */
  function clean(s){ return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }

  /* parts: { title, points:[string], foot, url } -> plain text */
  function text(parts){
    const p = parts || {};
    const lines = [];
    const title = clean(p.title);
    if(title) lines.push(title, '');
    (p.points || []).map(clean).filter(Boolean).forEach(pt => lines.push('• ' + pt));
    const foot = clean(p.foot);
    if(foot) lines.push('', foot);
    if(p.url) lines.push(String(p.url));
    return lines.join('\n');
  }

  function fromCard(card){
    const points = [...card.querySelectorAll('#summaryList li')].map(li => {
      const spans = li.querySelectorAll(':scope > span');
      return spans.length > 1 ? spans[spans.length - 1].textContent : li.textContent;
    });
    const foot = card.querySelector('.summary-foot');
    return text({
      title: (card.querySelector('#summaryTitle') || {}).textContent,
      points,
      foot: foot ? foot.textContent : '',
      url: location.href,
    });
  }

  function fallbackCopy(s){
    const ta = document.createElement('textarea');
    ta.value = s;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch(e){ ok = false; }
    ta.remove();
    return ok;
  }

  async function copy(s){
    try {
      if(navigator.clipboard && window.isSecureContext){
        await navigator.clipboard.writeText(s);
        return true;
      }
    } catch(e){ /* fall through */ }
    return fallbackCopy(s);
  }

  function init(){
    const card = document.getElementById('summaryCard');
    const head = card && card.querySelector('.summary-head');
    if(!head || document.getElementById('summaryCopyBtn')) return;
    const btn = document.createElement('button');
    btn.id = 'summaryCopyBtn';
    btn.className = 'export-btn';
    btn.type = 'button';
    btn.title = 'Copy this summary as plain text';
    btn.textContent = '⧉ Copy';
    // Sits right of the CSV button, which already takes the free space
    // (margin-left:auto) and pushes both to the end of the row.
    const csv = document.getElementById('exportCsvBtn');
    if(csv){ btn.style.marginLeft = '0'; csv.after(btn); } else head.appendChild(btn);
    let timer = null;
    btn.addEventListener('click', async () => {
      const ok = await copy(fromCard(card));
      btn.textContent = ok ? '✓ Copied' : 'Copy failed';
      clearTimeout(timer);
      timer = setTimeout(() => { btn.textContent = '⧉ Copy'; }, 1800);
    });
  }

  if(typeof document !== 'undefined'){
    if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
  }

  return { clean, text };
})();
