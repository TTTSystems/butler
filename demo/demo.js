/* Butler-Demo: echte App + echte Datenbank, beides nur im Browser.
   Erfundene Beispielfamilie. Nichts wird gespeichert oder verschickt – beim Neuladen beginnt alles von vorn. */
'use strict';
(async function () {
  const PGLITE = new URL('../vendor/pglite/', location.href).href; // PGlite 0.6.3, liegt bei der App
  const FAM = 'd0000000-0000-0000-0000-00000000f001', AGNES = 'd0000000-0000-0000-0000-0000000000b1';
  const ROLES = [
    { em: '👵', t: 'Oma Agnes', s: 'Einfache Ansicht: große Kacheln, Einkaufen mit Bildern, Notfall-Knopf', user: 'agnes', nur: false },
    { em: '👴', t: 'Opa Georg', s: 'Erweiterte Ansicht: mit „Was steht heute an?“, Regenradar und Tabletten', user: 'georg' },
    { em: '🎙️', t: 'Oma Agnes – Nur Sprech-Modus', s: 'Einfach sprechen und antippen – der Butler schickt es an alle Helfer', user: 'agnes', nur: true },
    { em: '🧒', t: 'Enkel Paul (Helfer)', s: 'Aufgaben übernehmen, Punkte und Sammelkarten, Danke bekommen', user: 'paul' },
    { em: '🛠️', t: 'Thomas (Admin)', s: 'Alles einstellen: Personen einladen, Kacheln, Termine, Medikamente', user: 'thomas' }
  ];
  const el = () => document.getElementById('app');

  // Eigener Speicher: getrennt von der echten App auf diesem Gerät, beim Neuladen leer
  const mem = new Map();
  const memStore = {
    getItem: k => mem.has(k) ? mem.get(k) : null, setItem: (k, v) => { mem.set(k, String(v)); }, removeItem: k => { mem.delete(k); },
    clear: () => mem.clear(), key: i => [...mem.keys()][i] ?? null, get length() { return mem.size; }
  };
  try { Object.defineProperty(window, 'localStorage', { value: memStore, configurable: true }); } catch (e) { console.warn(e); }
  memStore.setItem('butler-install-hint', '"off"');
  try { Object.defineProperty(window, 'sessionStorage', { value: memStore, configurable: true }); } catch { }
  // keine Benachrichtigungen und kein eigener Service Worker in der Demo
  try { delete window.PushManager; } catch { }
  if (navigator.serviceWorker) navigator.serviceWorker.register = () => Promise.resolve();

  let db;
  try {
    const [{ PGlite }, { pgcrypto }, sqlText] = await Promise.all([
      import(PGLITE + 'index.js'), import(PGLITE + 'contrib/pgcrypto.js'),
      fetch('db.sql', { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error('db.sql fehlt'); return r.text(); })
    ]);
    db = new PGlite({ extensions: { pgcrypto }, parsers: { 1082: v => v } }); // Datum wie PostgREST als Text
    await db.waitReady;
    await db.exec(sqlText);
  } catch (e) {
    console.error(e);
    el().innerHTML = `<div class="demo-load"><p>Die Beispiel-Familie konnte nicht geladen werden.</p><small>Bitte die Internetverbindung prüfen und die Seite neu laden. (${String(e.message || e).replace(/</g, '&lt;')})</small></div>`;
    return;
  }

  const blobs = new Map();
  const demoFetch = window.ButlerPgRest.makeFetch(db, { blobs, fileUrl: p => /^\.\.\/img\//.test(p) ? p : '' });
  window.BUTLER_CONFIG = { url: 'https://demo.butler.invalid', anonKey: 'demo' };
  const create = window.supabase.createClient;
  window.supabase.createClient = (u, k, o = {}) => create(u, k, { ...o, global: { ...(o.global || {}), fetch: demoFetch } });

  let appLoaded = false;
  const loadScript = src => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error(src)); document.body.append(s); });
  async function loadApp() {
    if (appLoaded) return;
    for (const s of ['../art.js', '../fragen.js', '../app.js']) await loadScript(s);
    appLoaded = true;
    // Demo: keine Live-Verbindung (alles läuft hier im Browser), Dateien direkt aus dem Speicher
    window.listen = function () { startPolling(); };
    window.signedUrl = async p => blobs.get(p)?.url || '';
    window.signedUrls = async paths => Object.fromEntries(paths.map(p => [p, blobs.get(p)?.url || '']));
    ribbon();
  }

  async function pick(r) {
    await db.query(`update public.settings set value = jsonb_set(value, array[$2], coalesce(value -> $2, '{}'::jsonb) || $3::jsonb)
                     where family_id = $1 and key = 'user_opts'`, [FAM, AGNES, JSON.stringify(r.user === 'agnes' ? { nur_sprechen: !!r.nur, sprechmodus: !!r.nur } : {})]);
    el().innerHTML = `<div class="demo-load"><p>Einen Moment …</p><div class="demo-bar-anim"><i></i></div></div>`;
    await loadApp();
    try {
      me = null;
      const key = 'DEMO:' + r.user;
      const ok = accounts().some(a => accKey(a) === key) ? await activate(key) : await login('DEMO', r.user, 'demo1234');
      cache.settings = null;
      if (typeof speakPending !== 'undefined') speakPending = true;
      if (ok) { location.hash = '#/'; route(); }
    } catch (e) { fail(e); }
  }

  function picker() {
    document.body.classList.remove('big');
    el().innerHTML = `<main class="demo-pick"><div class="hello" style="justify-content:center;flex-direction:column;text-align:center">
      <h1>Butler ausprobieren</h1><p class="muted">Schau dir den Butler aus Sicht der Familie an. Tippe auf eine Person.</p></div>
      <div class="demo-roles">${ROLES.map((r, i) => `<button class="demo-role" data-i="${i}"><span class="em" aria-hidden="true">${r.em}</span><span><b>${r.t}</b><span>${r.s}</span></span></button>`).join('')}</div>
      <p class="demo-note">Familie Beispiel: Oma Agnes, Opa Georg, Sohn Thomas, seine Partnerin Ina und Enkel Paul. Alle Namen sind erfunden.<br>
      Hier wird nichts gespeichert oder verschickt – beim Neuladen beginnt alles von vorn. Die Rolle kannst du jederzeit unten wechseln.</p></main>`;
    el().onclick = e => { const b = e.target.closest('[data-i]'); if (b) { el().onclick = null; pick(ROLES[+b.dataset.i]); } };
  }
  function ribbon() {
    if (document.querySelector('.demo-ribbon')) return;
    const d = document.createElement('div');
    d.className = 'demo-ribbon';
    d.innerHTML = `<span>Beispiel-Familie</span><button type="button">Rolle wechseln</button>`;
    d.querySelector('button').onclick = () => {
      try { if (typeof closeSpeak === 'function') closeSpeak(); } catch { }
      try { clearInterval(pollTimer); me = null; sb = null; } catch { }
      document.querySelectorAll('dialog').forEach(x => x.close?.());
      history.replaceState(null, '', location.pathname);
      picker();
    };
    document.body.append(d);
  }
  window.addEventListener('error', e => console.warn('Demo:', e.message));
  picker();
})();
