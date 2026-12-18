/* Butler – Service Worker: Benachrichtigungen und schneller Start */
const CACHE = 'butler-familien-1-3-1';
const SHELL = ['./', 'index.html', 'app.css', 'fonts.css', 'app.js', 'art.js', 'fragen.js', 'config.js', 'manifest.webmanifest', 'icon-192.png', 'vendor/js/supabase.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// Erst aus dem Netz (immer aktuell), bei Funkloch aus dem Speicher
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  // Demo-Datenbank (sehr groß) nicht zwischenspeichern
  if (u.pathname.includes('/vendor/pglite/') || u.pathname.includes('/demo/')) return;
  // immer frisch vom Server holen (kein veralteter Browser-Zwischenspeicher)
  const fresh = e.request.mode === 'navigate' ? new Request(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }) : new Request(e.request, { cache: 'no-cache' });
  e.respondWith(fetch(fresh).then(r => {
    const copy = r.clone();
    caches.open(CACHE).then(c => c.put(e.request, copy));
    return r;
  }).catch(() => caches.match(e.request).then(r => r || caches.match('./'))));
});

self.addEventListener('push', e => {
  let d = {};
  try { d = e.data.json(); } catch { d = { title: 'Butler', body: e.data && e.data.text() }; }
  // Zahl am App-Symbol (was auf diese Person wartet)
  const setBadge = typeof d.badge === 'number' && self.navigator && 'setAppBadge' in self.navigator
    ? (d.badge > 0 ? self.navigator.setAppBadge(d.badge) : self.navigator.clearAppBadge()).catch(() => { }) : Promise.resolve();
  e.waitUntil(Promise.all([setBadge, self.registration.showNotification(d.title || 'Butler', {
    body: d.body || '', icon: 'icon-192.png', badge: 'icon-192.png', tag: d.tag, data: { url: d.url || './' }
  })]));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || './', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) {
      if (c.url.startsWith(self.registration.scope)) { c.focus(); c.postMessage({ url: new URL(url).hash }); return; }
    }
    return self.clients.openWindow(url);
  }));
});
