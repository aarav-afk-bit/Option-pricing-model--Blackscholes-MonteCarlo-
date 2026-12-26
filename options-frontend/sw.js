/* Service worker: makes the dashboard installable and quick to open on a
   slow connection by caching the app's own files. Live market data always
   comes from the backend and is never cached here (it's on another origin).
   - The app's own files (the page, its scripts and styles): network first,
     so a new deploy is used as soon as it is live and the page never runs
     with a mix of new and old scripts; the cached copy is only used offline.
   - Third-party files (Chart.js, fonts): their URLs are versioned, so they
     are served from the cache at once and refreshed in the background
     (stale-while-revalidate).
   Bump CACHE when this file's strategy changes; old caches are deleted. */
const CACHE = 'options-terminal-v2';
const CORE = [
  './', 'index.html', 'manifest.webmanifest',
  'css/style.css', 'css/mc-lab.css', 'css/scanner.css', 'css/strategy.css', 'css/watchlist.css', 'css/print.css',
  'js/config.js', 'js/pricing.js', 'js/api.js', 'js/mc-lab.js', 'js/app.js', 'js/glossary.js', 'js/pwa.js',
  'js/export.js', 'js/permalink.js', 'js/term-structure.js', 'js/scanner.js', 'js/strategy.js', 'js/watchlist.js', 'js/print.js',
  'data/nse_companies.json', 'icons/icon-192.png', 'icons/favicon.png',
];

// Third-party files the page needs to render (cached when first fetched).
const CACHEABLE_HOSTS = ['cdnjs.cloudflare.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', (event)=>{
  // Cache what we can; one missing file must not block installation.
  event.waitUntil(caches.open(CACHE).then((cache)=>
    Promise.allSettled(CORE.map((url)=> cache.add(new Request(url, { cache:'reload' }))))
  ).then(()=> self.skipWaiting()));
});

self.addEventListener('activate', (event)=>{
  event.waitUntil(caches.keys()
    .then((keys)=> Promise.all(keys.filter((k)=> k !== CACHE).map((k)=> caches.delete(k))))
    .then(()=> self.clients.claim()));
});

async function networkFirst(request){
  const cache = await caches.open(CACHE);
  try{
    const response = await fetch(request);
    if(response.ok) cache.put(request, response.clone());
    return response;
  }catch(err){
    const cached = await cache.match(request);
    if(cached) return cached;
    // Offline and never cached: fall back to the app shell for a page, otherwise fail cleanly.
    return (request.mode === 'navigate' && await cache.match('index.html')) || Response.error();
  }
}

async function staleWhileRevalidate(request, event){
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  const refresh = fetch(request).then((response)=>{
    if(response.ok || response.type === 'opaque') cache.put(request, response.clone());
    return response;
  }).catch(()=> cached);
  if(cached){ event.waitUntil(refresh); return cached; }
  return refresh;
}

self.addEventListener('fetch', (event)=>{
  const request = event.request;
  if(request.method !== 'GET') return;
  const url = new URL(request.url);
  const sameOrigin = url.origin === self.location.origin;
  if(!sameOrigin && !CACHEABLE_HOSTS.includes(url.hostname)) return;   // the API and anything else: untouched
  // Same-origin = this app's own code: always the deployed version when online. Serving a cached
  // script first would run last deploy's app.js inside this deploy's page until the next reload.
  if(sameOrigin) event.respondWith(networkFirst(request));
  else event.respondWith(staleWhileRevalidate(request, event));
});
