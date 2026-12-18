/* Butler – die App. Ohne Baukasten, läuft direkt im Browser. */
'use strict';

/* ---------- Grundlagen ---------- */
const CFG = window.BUTLER_CONFIG || {};
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const app = () => $('#app');
const ACC_KEY = 'butler-accounts', ACTIVE_KEY = 'butler-active', FAM_KEY = 'butler-family-code';
const APP_VERSION = '1.3.1';
const APP_URL = () => location.origin + location.pathname.replace(/index\.html$/, '');

const TYPES = {
  einkauf: ['Einkaufen', 'Mit Bildern wie im Laden'],
  fahrt: ['Fahrdienst', 'Arzt, Friseur, Besuch'],
  arzt: ['Arzt und Apotheke', 'Rezept, Überweisung, Termin'],
  technik: ['Technik-Problem', 'Handy, iPad, Fernseher'],
  defekt: ['Etwas ist kaputt', 'Wasserhahn, Heizung, Lampe'],
  besuch: ['Zum Besprechen kommen', 'Briefe, Versicherung, Pläne'],
  sonst: ['Etwas anderes', 'Alles, was sonst anliegt'],
  notfall: ['Notfall', 'Sofort Hilfe']
};
const APPT_KINDS = ['Hausarzt', 'Zahnarzt', 'Augenarzt', 'Facharzt', 'Physiotherapie', 'Fußpflege', 'Friseur', 'Krankenhaus'];
const TZ = 'Europe/Berlin';
const dayKey = d => new Date(d).toLocaleDateString('sv-SE', { timeZone: TZ });
const todayKey = () => dayKey(Date.now());
const fmtDay = d => {
  const k = dayKey(d), t = todayKey(), m = dayKey(Date.now() + 864e5);
  return k === t ? 'Heute' : k === m ? 'Morgen' : new Date(d).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
};
const SUB = {
  arzt: ['Rezept in der Praxis abholen', 'Medikamente aus der Apotheke holen', 'Überweisung abholen', 'Arzttermin vereinbaren', 'Befund oder Brief abholen', 'Zum Termin begleiten'],
  defekt: ['Wasserhahn oder Toilette', 'Heizung', 'Licht oder Lampe', 'Tür, Fenster oder Rollladen', 'Haushaltsgerät', 'Fernseher oder Radio', 'Telefon'],
  technik: ['iPad', 'Handy', 'Fernseher', 'Internet oder WLAN', 'Drucker'],
  fahrt: ['Arzt', 'Friseur', 'Einkaufen', 'Besuch', 'Kirche']
};
const CATS = [['obst', 'Obst und Gemüse'], ['kuehl', 'Kühlregal'], ['fleisch', 'Fleisch und Wurst'], ['brot', 'Brot und Frühstück'], ['vorrat', 'Nudeln und Konserven'], ['tk', 'Tiefkühl'], ['suess', 'Süßes und Knabbern'], ['getr', 'Getränke und Kaffee'], ['alk', 'Wein, Bier und Sekt'], ['dro', 'Drogerie']];
const DUE = { heute: 'Heute', woche: 'Diese Woche', irgendwann: 'Irgendwann', datum: 'Bis zum …' };
const STATUS = { entwurf: ['Entwurf', ''], offen: ['Wartet auf Helfer', 'warn'], uebernommen: ['In Arbeit', ''], gemeldet: ['Fertig – wartet auf Haken', 'ok'], erledigt: ['Erledigt', 'ok'], storniert: ['Zurückgezogen', 'red'], abgelaufen: ['Abgelaufen', ''] };
const STORES = { aldi: 'Aldi', ecenter: 'E-Center', egal: 'Egal' };

/* ---------- Konten auf diesem Gerät ----------
   Jede angemeldete Person hat ihren eigenen Supabase-Zugang. So können Oma und Opa
   auf dem iPad zwischen sich wechseln, ohne jedes Mal ein Passwort einzutippen. */
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)) } catch { } }
};
/* Mehrere Familien: Jeder Zugang gehört zu genau einer Familie (Familien-ID + Benutzername).
   Die Familie wird bei jeder Anfrage mitgeschickt (x-family) und von der Datenbank geprüft. */
const clients = {};
const accKey = a => a.code + ':' + a.username;
function client(a) {
  const k = accKey(a);
  if (!clients[k]) {
    clients[k] = window.supabase.createClient(CFG.url, CFG.anonKey, {
      auth: { storageKey: 'butler-auth-' + k, persistSession: true, autoRefreshToken: true },
      global: { headers: { 'x-family': a.fam } }
    });
  }
  return clients[k];
}
// ohne Anmeldung (Anmelden, Einladung annehmen, Familie anlegen, Passwort vergessen)
let pubClient = null;
const pub = () => pubClient ||= window.supabase.createClient(CFG.url, CFG.anonKey, { auth: { storageKey: 'butler-pub', persistSession: false, autoRefreshToken: false } });
async function prpc(name, args) {
  const { data, error } = await pub().rpc(name, args);
  if (error) throw error;
  return data;
}
const accounts = () => store.get(ACC_KEY, []).filter(a => a && a.code && a.fam && a.username);
let sb = null;      // aktiver Zugang
let me = null;      // aktives Profil
let fam = null;     // aktive Familie { id, code, name }
const cache = { products: null, people: null, groups: null, tiles: null, settings: null, names: null, members: null };

/* ---------- Kleine Helfer ---------- */
function toast(msg, err) {
  document.querySelectorAll('.toast').forEach(t => t.remove());
  const t = document.createElement('div');
  t.className = 'toast' + (err ? ' err' : '');
  t.setAttribute('role', 'status');
  t.textContent = msg;
  // Version 1.1: bei offenem Fenster (Dialog) in das Fenster hängen, sonst liegt die Meldung dahinter
  const host = [...document.querySelectorAll('dialog[open]')].pop() || document.body;
  host.append(t);
  setTimeout(() => t.remove(), err ? 5000 : 2800);
}
function fail(e) {
  console.error(e);
  let m = e?.message || String(e);
  if (/Invalid login/i.test(m)) m = 'Familien-ID, Benutzername oder Passwort stimmt nicht.';
  if (/Failed to fetch|NetworkError/i.test(m)) m = 'Keine Verbindung zum Internet.';
  toast(m, true);
}
async function rpc(name, args) {
  const { data, error } = await sb.rpc(name, args);
  if (error) throw error;
  return data;
}
async function q(promise) {
  const { data, error } = await promise;
  if (error) throw error;
  return data;
}
function ask(title, text, okLabel = 'Ja', cancelLabel = 'Nein', danger) {
  return new Promise(res => {
    const d = document.createElement('dialog');
    d.innerHTML = `<div class="db"><h2>${esc(title)}</h2>${text ? `<p class="muted">${esc(text)}</p>` : ''}</div>
      <div class="df"><button class="btn ghost" value="0">${esc(cancelLabel)}</button><button class="btn ${danger ? 'red' : ''}" value="1">${esc(okLabel)}</button></div>`;
    d.addEventListener('click', e => { const b = e.target.closest('button'); if (b) { d.close(); res(b.value === '1'); d.remove(); } });
    d.addEventListener('cancel', () => { res(false); d.remove(); });
    document.body.append(d); d.showModal();
  });
}
function dialog(html, onMount) {
  const d = document.createElement('dialog');
  d.innerHTML = html;
  d.addEventListener('close', () => d.remove());
  document.body.append(d); d.showModal();
  onMount && onMount(d);
  return d;
}
function confetti() {
  const c = document.createElement('div'); c.className = 'confetti';
  const cols = ['#FFB400', '#00A8C8', '#0B3B6F', '#4CC38A', '#F2867E'];
  for (let i = 0; i < 60; i++) {
    const p = document.createElement('i');
    p.style.left = Math.random() * 100 + 'vw';
    p.style.background = cols[i % cols.length];
    p.style.animationDelay = Math.random() * .5 + 's';
    c.append(p);
  }
  document.body.append(c); setTimeout(() => c.remove(), 2400);
}
const fmtDate = d => d ? new Date(d).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' }) : '';
const fmtTime = d => d ? new Date(d).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '';
const ago = d => {
  const m = Math.round((Date.now() - new Date(d)) / 60000);
  if (m < 1) return 'gerade eben'; if (m < 60) return `vor ${m} Min.`;
  const h = Math.round(m / 60); if (h < 24) return `vor ${h} Std.`;
  return fmtDate(d);
};
function dueText(r) {
  if (r.type === 'fahrt' && r.depart_at) return `Abfahrt ${fmtDate(r.depart_at)}, ${fmtTime(r.depart_at)} Uhr`;
  if (r.due_kind === 'datum' && r.due_date) return 'Bis ' + fmtDate(r.due_date);
  return DUE[r.due_kind] || '';
}
function greeting() {
  const h = new Date().getHours();
  return h < 11 ? 'Guten Morgen' : h < 18 ? 'Guten Tag' : 'Guten Abend';
}
// Version 7: Oma/Opa heißen je nach Betrachter anders (Kinder: Mama/Papa, Enkel: Oma/Opa …)
function name(id) {
  const p = cache.people?.[id];
  if (!p) return 'Jemand';
  return p.role === 'eltern' && me && me.role !== 'eltern' ? seniorName(id) : p.display_name;
}
function seniorName(id, viewer = me?.id, vGroups = myGroupIds) {
  const N = cache.names || [], p = cache.people?.[id];
  const own = N.find(n => n.senior === id && n.person === viewer);
  if (own) return own.name;
  const gs = (cache.groups || []).filter(g => (vGroups || []).includes(g.id)).sort((a, b) => (a.kind === 'familie') - (b.kind === 'familie') || a.name.localeCompare(b.name));
  for (const g of gs) { const n = N.find(x => x.senior === id && x.group_id === g.id); if (n) return n.name; }
  return p?.display_name || 'Jemand';
}
const isParent = () => me?.role === 'eltern';
const isAdmin = () => me?.role === 'admin';

/* ---------- Kacheln und Einstellungen (vom Admin einstellbar) ---------- */
async function tiles() {
  if (!cache.tiles) cache.tiles = await q(sb.from('tiles').select('*').order('sort').order('key'));
  return cache.tiles;
}
let settingsAt = 0;
async function settings() {
  // höchstens 1 Minute alt, damit Schalter des Admins überall bald wirken
  if (!cache.settings || Date.now() - settingsAt > 60000) settingsAt = Date.now(), cache.settings = Object.fromEntries((await q(sb.from('settings').select('*'))).map(r => [r.key, r.value]));
  return cache.settings;
}
const setting = (k, d = true) => cache.settings?.[k] ?? d;
// Version 8: Punkte-Bereiche pro Person ausblenden (nur unsichtbar, gesammelt wird weiter)
const GAME_PARTS = [['punkte', 'Punktestand und Rang'], ['rang', 'Rangliste'], ['danke', 'Danke-Zähler'], ['stempel', 'Stempelkarte'], ['belohn', 'Belohnungen'], ['karten', 'Sammelalbum'], ['abz', 'Abzeichen']];
const gameHidden = id => (cache.settings?.game_hidden || {})[id] || [];
const gv = k => !gameHidden(me.id).includes(k);
// Version 9: Schalter pro Person (vom Admin im Benutzer-Dialog): eingeschränkt, Fotofreigabe, Kalender, Startseite …
const uopts = id => (cache.settings?.user_opts || {})[id] || {};
const uo = (k, d = false, id = me?.id) => uopts(id)[k] ?? d;
const restricted = () => !!me && !isAdmin() && !!uo('eingeschraenkt');
const icsOk = () => !!uo('kalender', true);
// Version 10: Fotos freigeben ist ein eigenes Recht (Admin darf immer, Oma/Opa nur mit Haken)
const canApprovePhotos = () => isAdmin() || !!uo('foto_freigeben');
const apptsVisible = () => isParent() || isAdmin() || setting('appts_helpers', true) !== false;
const tileOf = k => (cache.tiles || []).find(t => t.key === k);
const typeTitle = k => tileOf(k)?.title || TYPES[k]?.[0] || 'Aufgabe';
const typeIcon = k => IC[tileOf(k)?.icon] || IC[k] || IC.sonst;
const tileVisible = (t, pid = me?.id) => !!t && t.active && !(t.hidden_for || []).includes(pid);
const parentsList = () => Object.values(cache.people || {}).filter(p => p.role === 'eltern' && p.active);
// Darf ich diese Aufgabe abhaken? (Auftraggeber, wer sie eingetragen hat, Oma/Opa, Admin – nie der Helfer selbst)
const canConfirm = r => ['offen', 'uebernommen', 'gemeldet'].includes(r.status)
  && (isAdmin() || (r.assignee !== me.id && (isParent() || r.created_by === me.id || r.entered_by === me.id)));
function statusOf(r) {
  if (r.status === 'gemeldet') return canConfirm(r) ? ['Fertig – bitte abhaken', 'gold'] : ['Fertig gemeldet', 'ok'];
  return STATUS[r.status] || ['', ''];
}

/* ---------- Version 5: Neu-Hinweise, Zeitstempel, Bilder, Kalender ---------- */
let unread = { list: [], byId: {} }, pendingPhotos = 0;
async function loadUnread() {
  // Version 10: Fotos, die auf Freigabe warten, zählen an der Glocke mit
  pendingPhotos = 0;
  if (!cache.settings) await settings().catch(() => { });
  if (canApprovePhotos()) {
    try { const { count } = await sb.from('photos').select('id', { count: 'exact', head: true }).eq('approved', false).neq('created_by', me.id); pendingPhotos = count || 0; }
    catch (e) { console.warn('Fotofreigabe', e); }
  }
  try {
    const rows = await rpc('unread_counts');
    unread = { list: rows || [], byId: Object.fromEntries((rows || []).map(r => [r.request_id, r])) };
  } catch (e) { console.warn('Neu-Hinweise', e); unread = { list: [], byId: {} }; }
}
const unreadTotal = () => unread.list.reduce((s, r) => s + r.n, 0) + pendingPhotos;
const photoWaitText = () => pendingPhotos === 1 ? 'Neues Foto wartet auf Freigabe' : pendingPhotos + ' neue Fotos warten auf Freigabe';
const stamp = d => d ? `${fmtDate(d)}, ${fmtTime(d)}` : '';
// Kleine graue Zeile: eingestellt von wem und wann, übernommen von wem und wann
function stampLine(r) {
  if (!setting(isParent() ? 'stamp_parents' : 'stamp_helpers')) return '';
  const by = r.entered_by || r.created_by;
  const parts = [`Eingestellt ${stamp(r.sent_at || r.created_at)} von ${esc(name(by))}`];
  if (r.assignee && r.taken_at) parts.push(`übernommen ${stamp(r.taken_at)} von ${esc(name(r.assignee))}`);
  return `<div class="stampline">${parts.join(' · ')}</div>`;
}
// Personenbild (Foto aus dem Profil oder Anfangsbuchstabe)
function avatar(id, size = 48) {
  const p = cache.people?.[id];
  const st = `width:${size}px;height:${size}px;font-size:${Math.round(size * .42)}px`;
  if (p?.avatar && /^data:image\//.test(p.avatar)) return `<span class="ava" style="${st}"><img src="${esc(p.avatar)}" alt=""></span>`;
  return `<span class="ava" style="${st}">${esc((p?.display_name || '?')[0])}</span>`;
}
function blobToDataURL(blob) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
}
// Butler-Bild vom Admin (gespeichert in den Einstellungen, auf dem Gerät gemerkt für den Startbildschirm)
function applyButlerImg() {
  const u = cache.settings?.butler_img;
  if (typeof u === 'string' && /^data:image\//.test(u)) { BUTLER = `<img class="bimg" src="${esc(u)}" alt="">`; store.set('butler-img', u); }
  else { BUTLER = imgOk(brand.figure) ? `<img class="bimg" src="${esc(brand.figure)}" alt="">` : BUTLER_SVG; if (cache.settings) store.set('butler-img', null); }
}
const telHref = p => 'tel:' + String(p || '').replace(/[^0-9+]/g, '');
// Kalender-Eintrag (.ics) mit Erinnerung
function icsFor(title, start, opts = {}) {
  const pad = n => String(n).padStart(2, '0');
  const utc = d => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00Z`;
  const day = k => k.replace(/-/g, '');
  const escI = s => String(s || '').replace(/[\\;,]/g, m => '\\' + m).replace(/\n/g, '\\n');
  let when;
  if (opts.allDay) {
    const next = new Date(start + 'T12:00'); next.setDate(next.getDate() + 1);
    when = [`DTSTART;VALUE=DATE:${day(start)}`, `DTEND;VALUE=DATE:${day(dayKey(next))}`, 'BEGIN:VALARM', 'TRIGGER:-PT15H', 'ACTION:DISPLAY', `DESCRIPTION:${escI(title)}`, 'END:VALARM'];
  } else {
    const s = new Date(start), e = new Date(s.getTime() + (opts.minutes || 60) * 60e3);
    when = [`DTSTART:${utc(s)}`, `DTEND:${utc(e)}`, 'BEGIN:VALARM', `TRIGGER:-PT${opts.remind || 60}M`, 'ACTION:DISPLAY', `DESCRIPTION:${escI(title)}`, 'END:VALARM'];
  }
  const ev = ['BEGIN:VEVENT', `UID:butler-${opts.uid || rid()}@butler.app`, `DTSTAMP:${utc(new Date())}`, `SUMMARY:${escI(title)}`,
    ...(opts.place ? [`LOCATION:${escI(opts.place)}`] : []), ...(opts.note ? [`DESCRIPTION:${escI(opts.note)}`] : []),
    ...(opts.url ? [`URL:${opts.url}`] : []), ...when, 'END:VEVENT'];
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Butler//DE', 'CALSCALE:GREGORIAN', ...ev, 'END:VCALENDAR'].join('\r\n');
}
async function downloadIcs(ics, file = 'butler-termin.ics') {
  if (isIOS()) {
    // iPhone/iPad: Datei kurz hochladen und als Link öffnen – dann bietet das iPhone „Zum Kalender hinzufügen“ an
    const wait = dialog(`<div class="db center-text"><h2>${IC.cal} Einen Moment …</h2><p class="muted">Der Kalender-Eintrag wird vorbereitet.</p></div>`);
    try {
      const path = await uploadFile(`ics/${me.id}/${rid()}.ics`, new Blob([ics], { type: 'text/calendar' }), 'text/calendar');
      const url = await signedUrl(path);
      wait.close();
      const d = dialog(`<form method="dialog"><div class="db center-text"><h2>${IC.cal} In den Kalender</h2>
        <p class="muted">Auf den Knopf tippen, dann „Hinzufügen“ wählen.</p>
        <a class="btn wide" href="${esc(url)}" target="_blank" rel="noopener" data-go>${IC.cal} Kalender-Eintrag öffnen</a></div>
        <div class="df"><button class="btn ghost" value="0">Schließen</button></div></form>`);
      d.querySelector('[data-go]').addEventListener('click', () => setTimeout(() => d.close(), 300));
    } catch (err) { wait.close(); fail(err); }
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' })); a.download = file;
  document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
function requestIcs(r) {
  const link = location.origin + location.pathname + '#/aufgabe/' + r.id;
  const note = [r.note, 'Im Butler: ' + link].filter(Boolean).join('\n');
  const title = r.title + (r.created_by ? ' (für ' + name(r.created_by) + ')' : '');
  if (r.depart_at) return icsFor('Abfahrt: ' + title, r.depart_at, { uid: 'r' + r.id, note, url: link, remind: 60 });
  let d = todayKey();
  if (r.due_kind === 'datum' && r.due_date) d = r.due_date;
  else if (r.due_kind === 'woche') { const x = new Date(d + 'T12:00'); const add = (5 - x.getDay() + 7) % 7; x.setDate(x.getDate() + add); d = dayKey(x); }
  else if (r.due_kind === 'irgendwann') { const x = new Date(d + 'T12:00'); x.setDate(x.getDate() + 7); d = dayKey(x); }
  return icsFor(title, d, { allDay: true, uid: 'r' + r.id, note, url: link });
}
// Version 9: Vor dem Kalender-Eintrag Tag und Uhrzeit wählen (vorbelegt). Am iPhone lässt sich das Datum
// im Kalender-Fenster nicht mehr ändern – bei „Diese Woche“ oder „Irgendwann“ landete es sonst irgendwo.
function requestIcsFlow(r) {
  if (r.depart_at) return downloadIcs(requestIcs(r));
  let d = todayKey();
  if (r.due_kind === 'datum' && r.due_date) d = r.due_date;
  else if (r.due_kind === 'woche') { const x = new Date(d + 'T12:00'); const add = (5 - x.getDay() + 7) % 7; x.setDate(x.getDate() + add); d = dayKey(x); }
  else if (r.due_kind === 'irgendwann') { const x = new Date(d + 'T12:00'); x.setDate(x.getDate() + 7); d = dayKey(x); }
  const h = new Date().getHours();
  const tm = r.due_kind === 'heute' ? String(Math.min(20, Math.max(9, h + 1))).padStart(2, '0') + ':00' : '10:00';
  const dl = dialog(`<form method="dialog"><div class="db"><h2>${IC.cal} Wann machst du das?</h2>
    <p class="muted">Wähle Tag und Uhrzeit. Eine Stunde vorher erinnert dich dein Handy.</p>
    <label class="f" for="icd">Tag</label><input class="in-f" type="date" id="icd" required min="${todayKey()}" value="${d < todayKey() ? todayKey() : d}">
    <label class="f" for="ict">Uhrzeit</label><input class="in-f" type="time" id="ict" required value="${tm}" style="width:160px"></div>
    <div class="df"><button class="btn ghost" value="0" formnovalidate>Abbrechen</button><button class="btn" value="1">${IC.cal} In meinen Kalender</button></div></form>`);
  dl.addEventListener('close', () => {
    if (dl.returnValue !== '1') return;
    const at = new Date(dl.querySelector('#icd').value + 'T' + (dl.querySelector('#ict').value || '10:00'));
    if (isNaN(at)) return toast('Bitte Tag und Uhrzeit wählen.', true);
    const link = location.origin + location.pathname + '#/aufgabe/' + r.id;
    downloadIcs(icsFor(r.title + (r.created_by ? ' (für ' + name(r.created_by) + ')' : ''), at.toISOString(),
      { uid: 'r' + r.id, note: [r.note, 'Im Butler: ' + link].filter(Boolean).join('\n'), url: link, minutes: 60, remind: 60 }));
    // Version 10: merken, wann der Helfer kommt – Oma/Opa sehen es in der Aufgabe
    rpc('set_cal_at', { p_id: r.id, p_at: at.toISOString() }).then(() => softRefresh()).catch(e => console.warn('Kalender-Zeit', e));
  });
}
// Drucken: eigene, schlichte Druckansicht
function printDoc(title, html) {
  document.querySelectorAll('#printarea').forEach(x => x.remove());
  const el = document.createElement('div'); el.id = 'printarea';
  el.innerHTML = `<h1>${esc(title)}</h1><p class="pmeta">Butler · gedruckt am ${esc(new Date().toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))}</p>${html}`;
  if (isIOS()) { el.remove(); return pdfPrint(title, el); }
  document.body.append(el); document.body.classList.add('printing');
  const done = () => { document.body.classList.remove('printing'); el.remove(); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  setTimeout(() => window.print(), 50);
}
function printShopping(r, items) {
  printDoc('Einkaufszettel' + (r?.created_by ? ' für ' + name(r.created_by) : ''), `${r?.store && r.store !== 'egal' ? `<p>Laden: <b>${esc(STORES[r.store] || r.store)}</b></p>` : ''}
    <table class="ptable"><tbody>${items.map(i => { const p = itemProduct(i); return `<tr><td class="pbox">☐</td><td><b>${i.qty} ×</b></td><td><b>${esc(p?.name)}</b>${p?.size || i.note ? `<br><small>${esc([p?.size, i.note].filter(Boolean).join(' · '))}</small>` : ''}</td></tr>`; }).join('')}</tbody></table>
    ${r?.note ? `<p>Hinweis: ${esc(r.note)}</p>` : ''}`);
}

// iPhone/iPad: Drucken geht in der Startbildschirm-App nicht. Deshalb ein PDF bauen und über „Teilen“ anbieten (dort gibt es „Drucken“).
let jspdfLoad = null;
const JSPDF_URL = 'vendor/js/jspdf.umd.min.js'; // jsPDF 4.2.1, liegt bei der App
function loadJsPDF() {
  if (window.jspdf) return Promise.resolve(window.jspdf);
  return jspdfLoad ||= new Promise((res, rej) => {
    const sc = document.createElement('script');
    sc.src = JSPDF_URL;
    sc.onload = () => window.jspdf ? res(window.jspdf) : rej(new Error('PDF-Baustein fehlt'));
    sc.onerror = () => { jspdfLoad = null; rej(new Error('Keine Verbindung zum Internet.')); };
    document.head.append(sc);
  });
}
const pdfTxt = s => String(s || '').replace(/[–—]/g, '-').replace(/[“”„]/g, '"').replace(/[‚‘’]/g, "'").replace(/…/g, '...').replace(/€/g, 'EUR').replace(/☐/g, '').replace(/[^\x00-\xFF]/g, '').replace(/[ \t]+/g, ' ').trim();
async function pdfPrint(title, el) {
  const wait = dialog(`<div class="db center-text"><h2>${IC.print} Einen Moment …</h2><p class="muted">Die Druckansicht wird vorbereitet.</p></div>`);
  try {
    const { jsPDF } = await loadJsPDF();
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const W = 210, M = 16, B = 287; let y = 20;
    const need = h => { if (y + h > B) { doc.addPage(); y = 20; } };
    const para = (txt, size, bold, gap = 2) => {
      doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size);
      const ls = doc.splitTextToSize(pdfTxt(txt), W - 2 * M);
      for (const l of ls) { need(size * .45); doc.text(l, M, y); y += size * .45; }
      y += gap;
    };
    const cellText = td => { const c = td.cloneNode(true); c.querySelectorAll('br').forEach(b => b.replaceWith('\n')); return c.textContent.split('\n').map(pdfTxt).filter(Boolean); };
    const table = tb => {
      const rows = [...tb.querySelectorAll('tr')];
      const n = Math.max(...rows.map(r => r.children.length));
      // Spaltenbreiten: Kästchen schmal, kurze Spalten (Uhrzeit, Menge) etwas breiter, Rest teilt sich den Platz
      const ws = [];
      for (let i = 0; i < n; i++) {
        const tds = rows.map(r => r.children[i]).filter(Boolean);
        if (tds.every(td => td.classList.contains('pbox'))) ws.push(9);
        else if (tds.every(td => td.textContent.trim().length <= 5)) ws.push(15);
        else if (tds.every(td => td.textContent.trim().length <= 10)) ws.push(24);
        else ws.push(0);
      }
      const free = W - 2 * M - ws.reduce((a, b) => a + b, 0), flex = ws.filter(w => !w).length || 1;
      const widths = ws.map(w => w || free / flex);
      doc.setFontSize(12);
      for (const tr of rows) {
        const cells = [...tr.children].map((td, i) => ({ td, lines: td.classList.contains('pbox') ? [] : cellText(td).flatMap(l => doc.splitTextToSize(l, widths[i] - 3)) }));
        const h = Math.max(1, ...cells.map(c => c.lines.length)) * 5.4 + 3;
        need(h);
        let x = M;
        cells.forEach((c, i) => {
          if (c.td.classList.contains('pbox')) doc.rect(x + 1, y - 3.8, 4.5, 4.5);
          c.lines.forEach((l, k) => { doc.setFont('helvetica', k === 0 ? 'bold' : 'normal'); doc.text(l, x, y + k * 5.4); });
          x += widths[i];
        });
        doc.setDrawColor(210); doc.line(M, y + h - 4.2, W - M, y + h - 4.2); doc.setDrawColor(0);
        y += h;
      }
      y += 3;
    };
    for (const node of el.children) {
      if (node.tagName === 'H1') para(node.textContent, 20, true, 1);
      else if (node.tagName === 'H2') { y += 2; para(node.textContent, 15, true); }
      else if (node.tagName === 'TABLE') table(node);
      else para(node.textContent, node.classList.contains('pmeta') ? 10 : 12, false, 3);
    }
    const blob = doc.output('blob');
    const fileName = pdfTxt(title).replace(/[^A-Za-z0-9ÄÖÜäöüß ]+/g, '').trim().replace(/ +/g, '-') + '.pdf';
    const file = new File([blob], fileName || 'Butler.pdf', { type: 'application/pdf' });
    wait.close();
    const d = dialog(`<form method="dialog"><div class="db center-text"><h2>${IC.print} Druckansicht fertig</h2>
      <p class="muted">Auf „Drucken oder teilen“ tippen, dann <b>Drucken</b> wählen.</p></div>
      <div class="df"><button class="btn ghost" value="0">Schließen</button><button type="button" class="btn" data-share>${IC.print} Drucken oder teilen</button></div></form>`);
    d.querySelector('[data-share]').onclick = async () => {
      try {
        if (navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: pdfTxt(title) });
        else { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.target = '_blank'; a.rel = 'noopener'; document.body.append(a); a.click(); a.remove(); }
        d.close();
      } catch (err) { if (err?.name !== 'AbortError') fail(err); }
    };
  } catch (err) { wait.close(); fail(err); }
}

/* ---------- Zahl am App-Symbol ---------- */
async function updateBadge() {
  if (!('setAppBadge' in navigator) || !sb || !me) return;
  try { const n = await rpc('my_badge'); n > 0 ? navigator.setAppBadge(n) : navigator.clearAppBadge(); } catch (e) { console.warn('App-Symbol', e); }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') updateBadge(); });

/* ---------- Schriftgröße und Startbildschirm-Hinweis (pro Gerät) ---------- */
const FONT_KEY = 'butler-font';
function applyFont() { const f = store.get(FONT_KEY, 0); document.body.classList.toggle('fs1', f === 1); document.body.classList.toggle('fs2', f === 2); }
let installPrompt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; });
window.addEventListener('appinstalled', () => { installPrompt = null; store.set('butler-install-hint', 'done'); });
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function installHint() {
  if (isStandalone() || store.get('butler-install-hint')) return '';
  return `<div class="card hint" id="ihint"><span class="ic">${IC.home}</span><div class="grow"><b>Tipp: ${esc(APPN)} auf den Startbildschirm legen</b><br><small class="muted">Dann öffnet sich die App mit eigenem Symbol. Geht auch später unter ${isParent() ? 'Einstellungen' : '„Ich“'}.</small></div>
    <button class="btn sec small" data-install>Zeigen</button><button class="iconbtn" data-hint-off aria-label="Hinweis schließen">×</button></div>`;
}
function bindInstallHint() {
  const h = $('#ihint'); if (!h) return;
  h.addEventListener('click', e => {
    if (e.target.closest('[data-hint-off]')) { store.set('butler-install-hint', 'off'); h.remove(); }
    else if (e.target.closest('[data-install]')) { store.set('butler-install-hint', 'off'); h.remove(); installDialog(); }
  });
}
const IOS_SHARE = `<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="#007AFF" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12M8 7l4-4 4 4"/><path d="M6 11H5v10h14V11h-1"/></svg>`;
const IOS_ADD = `<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="#333" stroke-width="1.8" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8v8M8 12h8"/></svg>`;
async function installDialog() {
  if (isStandalone()) return toast(APPN + ' liegt schon auf dem Startbildschirm.');
  if (installPrompt) {
    installPrompt.prompt();
    const r = await installPrompt.userChoice.catch(() => null);
    if (r?.outcome === 'accepted') { toast('Fertig! ' + APPN + ' ist jetzt auf dem Startbildschirm.'); installPrompt = null; }
    return;
  }
  const ios = isIOS();
  const step = (n, pic, txt) => `<div class="istep"><span class="inum">${n}</span><span class="ipic">${pic}</span><span>${txt}</span></div>`;
  dialog(`<form method="dialog"><div class="db"><h2>${esc(APPN)} auf den Startbildschirm</h2>
    ${ios ? `<p class="muted">Bitte in <b>Safari</b> öffnen. So geht es:</p>
      ${step(1, IOS_SHARE, 'Unten (beim iPad oben rechts) auf das Teilen-Symbol tippen.')}
      ${step(2, IOS_ADD, 'Etwas nach unten wischen und <b>„Zum Home-Bildschirm“</b> tippen.')}
      ${step(3, `<b style="color:#007AFF">Hinzufügen</b>`, 'Oben rechts auf <b>„Hinzufügen“</b> tippen.')}
      ${step(4, `<span class="fig" style="width:34px;height:34px;display:inline-block">${BUTLER}</span>`, 'Ab jetzt die App über das neue Symbol öffnen.')}`
    : `<p class="muted">So geht es auf Android (Chrome):</p>
      ${step(1, '<b style="font-size:26px;line-height:1">⋮</b>', 'Oben rechts auf die drei Punkte tippen.')}
      ${step(2, IOS_ADD, '<b>„App installieren“</b> oder <b>„Zum Startbildschirm hinzufügen“</b> tippen.')}
      ${step(3, `<span class="fig" style="width:34px;height:34px;display:inline-block">${BUTLER}</span>`, 'Bestätigen. Die App erscheint als Symbol auf dem Startbildschirm.')}`}
    </div><div class="df"><button class="btn wide" value="1">Verstanden</button></div></form>`);
}

/* ---------- Startbildschirm (ca. 1,5 Sekunden) ---------- */
function splash() {
  try { if (sessionStorage.getItem('butler-splash')) return; sessionStorage.setItem('butler-splash', '1'); } catch { }
  // Version 1.1: Aussehen der zuletzt benutzten Familie bzw. des Unterordners
  const bd0 = store.get(CHANNEL && !accounts().length ? BRAND_KEY + '-' + CHANNEL : BRAND_KEY, null);
  if (CHANNEL && !bd0) return;  // Unterordner beim ersten Besuch: Aussehen kommt gleich, kein „Butler“-Startbild
  const bd = bd0 || {};
  applyBrand(bd);
  const u = store.get('butler-img', null);
  const fig = imgOk(bd.start_img) ? `<img class="sl" src="${esc(bd.start_img)}" alt="">` : `<span class="fig">${typeof u === 'string' && /^data:image\//.test(u) ? `<img class="bimg" src="${esc(u)}" alt="">` : imgOk(bd.figure) ? `<img class="bimg" src="${esc(bd.figure)}" alt="">` : BUTLER_SVG}</span>`;
  const s = document.createElement('div'); s.className = 'splash'; s.setAttribute('aria-hidden', 'true');
  s.innerHTML = `${fig}<b>${esc(APPN)}</b><small>${esc(bd.start_text || DEF_START)}</small>`;
  document.body.append(s);
  setTimeout(() => { s.classList.add('out'); setTimeout(() => s.remove(), 450); }, 1500);
}

/* ---------- An wen geht eine Anfrage? ---------- */
let myGroupIds = null;
async function loadTargets() {
  await groups();
  if (!cache.members) cache.members = await q(sb.from('profile_groups').select('group_id,profile_id'));
  if (!myGroupIds) myGroupIds = cache.members.filter(x => x.profile_id === me.id).map(x => x.group_id);
  if (!cache.names) cache.names = await q(sb.from('senior_names').select('*')).catch(() => []);
}
// Gruppen ohne (aktive) Helfer tauchen in der App nicht auf – nur im Admin
const groupFilled = g => (cache.members || []).some(m => m.group_id === g.id && cache.people?.[m.profile_id]?.active && cache.people[m.profile_id].role !== 'eltern');
function isForMe(r) {
  if (!r.target_group && !r.target_person) return true;
  if (isAdmin()) return true;
  return r.target_person === me.id || (myGroupIds || []).includes(r.target_group);
}
function targetName(r) {
  if (r.target_person) return r.target_person === me?.id ? 'dich' : name(r.target_person);
  if (r.target_group) { const g = (cache.groups || []).find(x => x.id === r.target_group); return g ? (g.kind === 'familie' ? 'Familie ' : '') + g.name : 'eine Gruppe'; }
  return '';
}
function targetField(r = {}, all) {
  const cur = r.target_person ? 'p:' + r.target_person : r.target_group ? 'g:' + r.target_group : '';
  const gs = (cache.groups || []).filter(g => all || groupFilled(g) || 'g:' + g.id === cur);
  const ppl = Object.values(cache.people || {}).filter(p => p.active && p.role !== 'eltern').sort((a, b) => a.display_name.localeCompare(b.display_name));
  const opt = (v, l) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`;
  return `<label class="f" for="tg">An wen?</label><select class="in-f" id="tg">${opt('', 'Alle Helfer')}
    ${gs.some(g => g.kind === 'familie') ? `<optgroup label="Familien">${gs.filter(g => g.kind === 'familie').map(g => opt('g:' + g.id, 'Familie ' + g.name)).join('')}</optgroup>` : ''}
    ${gs.some(g => g.kind !== 'familie') ? `<optgroup label="Gruppen">${gs.filter(g => g.kind !== 'familie').map(g => opt('g:' + g.id, g.name)).join('')}</optgroup>` : ''}
    ${ppl.length ? `<optgroup label="Einzelne Personen">${ppl.map(p => opt('p:' + p.id, p.display_name)).join('')}</optgroup>` : ''}
  </select>`;
}
function targetArgs(root) {
  const v = root.querySelector('#tg')?.value || '';
  return { p_target_group: v.startsWith('g:') ? +v.slice(2) : null, p_target_person: v.startsWith('p:') ? v.slice(2) : null };
}

/* ---------- Produkte ---------- */
async function products() {
  if (!cache.products) {
    const rows = await q(sb.from('products').select('*').order('sort'));
    cache.products = Object.fromEntries(rows.map(p => [p.id, p]));
  }
  return cache.products;
}
function art(p, cls = 'art') {
  if (!p) return `<span class="${cls}"></span>`;
  if (p.image_url) return `<span class="${cls}"><img src="${esc(p.image_url)}" alt="" loading="lazy"></span>`;
  const d = { n: p.name, c: p.color, c2: p.color2, t: p.label };
  const f = ART[p.shape] || ART.custom;
  return `<span class="${cls}"><svg viewBox="0 0 120 120" aria-hidden="true">${f(d)}</svg></span>`;
}
function itemProduct(it) {
  return it.product_id ? cache.products?.[it.product_id] : { name: it.custom_name, shape: 'custom', color: '#8593A3', color2: '#8593A3', label: '' };
}

async function people() {
  if (!cache.people) {
    const rows = await q(sb.from('profiles').select('*'));
    cache.people = Object.fromEntries(rows.map(p => [p.id, p]));
  }
  return cache.people;
}

/* ---------- Anmeldung ---------- */
async function activate(key) {
  const a = accounts().find(x => accKey(x) === key);
  if (!a) return false;
  sb = client(a);
  const { data: { session } } = await sb.auth.getSession();
  if (!session) { removeAccount(key); return false; }
  const prof = await q(sb.from('profiles').select('*').eq('user_id', session.user.id).maybeSingle());
  if (!prof || !prof.active) { toast('Dieses Konto oder diese Familie ist gesperrt.', true); await sb.auth.signOut(); removeAccount(key); sb = null; return false; }
  me = prof;
  fam = { id: a.fam, code: a.code, name: a.famName || '' };
  store.set(ACTIVE_KEY, key);
  // Live-Meldungen kennen keine Kopfzeile: Familie zusätzlich im Konto merken (wird von der Datenbank geprüft)
  if (session.user.user_metadata?.fam !== a.fam) {
    sb.auth.updateUser({ data: { fam: a.fam } }).then(() => sb.auth.refreshSession()).then(() => { if (me === prof) listen(); }).catch(() => { });
  }
  cache.products = cache.people = cache.groups = cache.tiles = cache.settings = cache.names = cache.members = null;
  myGroupIds = null;
  document.body.classList.toggle('big', isParent());
  applyFont();
  await loadBrand(a);
  listen();
  reportDevice();
  return true;
}
// Version 9: welches Gerät nutzt welche App-Version? (Übersicht für den Admin)
function deviceId() {
  let d = store.get('butler-device');
  if (!d) { d = (window.crypto?.randomUUID?.() || rid() + rid() + rid()).replace(/-/g, '').slice(0, 24); store.set('butler-device', d); }
  return d;
}
function deviceLabel() {
  const u = navigator.userAgent;
  const os = /Silk|KF[A-Z]{2,5}\b|AFT/.test(u) ? 'Echo Show / Fire' : /iPhone/.test(u) ? 'iPhone' : isIOS() ? 'iPad' : /Android/.test(u) ? 'Android' : /Windows/.test(u) ? 'Windows-PC' : /Macintosh/.test(u) ? 'Mac' : /Linux/.test(u) ? 'Linux' : 'Gerät';
  const br = /Silk/.test(u) ? 'Silk' : /Edg\//.test(u) ? 'Edge' : /Firefox|FxiOS/.test(u) ? 'Firefox' : /Chrome|CriOS/.test(u) ? 'Chrome' : /Safari/.test(u) ? 'Safari' : 'Browser';
  return `${os} · ${br}${isStandalone() ? ' · App' : ''}`;
}
function reportDevice() {
  if (!sb || !me) return;
  sb.rpc('report_device', { p_device: deviceId() + '-' + me.id.slice(0, 8), p_version: APP_VERSION, p_label: deviceLabel() }).then(() => { }, () => { });
}
function removeAccount(key) {
  store.set(ACC_KEY, accounts().filter(a => accKey(a) !== key));
  if (store.get(ACTIVE_KEY) === key) store.set(ACTIVE_KEY, null);
}
// Anmelden mit Familien-ID + Benutzername + Passwort (die Datenbank sperrt nach 5 Fehlversuchen)
async function login(code, username, password) {
  const r = await prpc('login_check', { p_code: code, p_username: username, p_password: password });
  if (r?.error) throw new Error(r.error);
  return loginWith(r, password);
}
async function loginWith(r, password) {
  const a = { code: r.code, fam: r.family, username: r.username, famName: r.family_name };
  const c = client(a);
  const { error } = await c.auth.signInWithPassword({ email: r.email, password });
  if (error) throw error;
  store.set(FAM_KEY, r.code);
  const list = accounts().filter(x => accKey(x) !== accKey(a));
  list.push(a);
  store.set(ACC_KEY, list);
  me = null;
  return activate(accKey(a));
}
/* ---------- Version 1.2: Anmeldung nur für den Partner-Bereich (E-Mail + Passwort, ohne Familie) ---------- */
const PACC_KEY = 'butler-partner-acc';
let pClient = null;
const partnerClient = () => pClient ||= window.supabase.createClient(CFG.url, CFG.anonKey, { auth: { storageKey: 'butler-auth-partner', persistSession: true, autoRefreshToken: true } });
async function activatePartner() {
  if (!store.get(PACC_KEY)) return false;
  const c = partnerClient();
  const { data: { session } } = await c.auth.getSession();
  if (!session) { store.set(PACC_KEY, null); return false; }
  sb = c; fam = null;
  me = { id: null, partnerOnly: true, role: 'partner', display_name: session.user.email, active: true };
  document.body.classList.remove('big');
  return true;
}
async function partnerLogin(email, password) {
  const c = partnerClient();
  const { error } = await c.auth.signInWithPassword({ email, password });
  if (error) throw /Invalid login/i.test(error.message) ? new Error('E-Mail oder Passwort stimmt nicht.') : error;
  const { data: mine } = await c.rpc('my_partners');
  if (!(mine || []).length) {
    await c.auth.signOut().catch(() => { });
    throw new Error('Mit diesem Konto gibt es keinen Partner-Zugang. Familien melden sich auf der normalen Anmeldeseite mit Familien-ID an.');
  }
  store.set(PACC_KEY, { email: email.toLowerCase() });
  me = null;
  return activatePartner();
}
function renderPartnerLogin() {
  pubShell('Partner-Bereich', 'Für Partner-Admins (z. B. einer Genossenschaft): Anmelden mit E-Mail und Passwort.',
    `<form class="card" id="plf"><label class="f" for="plm">E-Mail</label><input class="in-f" id="plm" type="email" autocomplete="username" required>
      <label class="f" for="plp">Passwort</label><div class="pwbox"><input class="in-f" id="plp" type="password" autocomplete="current-password" required>${eyeBtn('plp')}</div>
      <button class="btn wide" style="margin-top:18px">Anmelden</button></form>
     <p style="text-align:center"><a href="#/vergessen">Passwort vergessen?</a></p>`);
  bindEyes($('#plf'));
  $('#plf').onsubmit = e => {
    e.preventDefault();
    busy(e.target.querySelector('button'), async () => { if (await partnerLogin($('#plm').value.trim(), $('#plp').value)) { location.hash = '#/partner'; route(); } });
  };
}
async function renderPartnerInvite(token) {
  let inv;
  try { inv = await prpc('partner_invite_info', { p_token: token }); }
  catch (err) { return pubShell('Einladung abgelaufen', esc(err.message), ''); }
  pubShell(`Willkommen${inv.name ? ', ' + esc(inv.name) : ''}!`, `Du wirst Partner-Admin für <b>${esc(inv.partner)}</b>. Damit gibst du neue Familien frei und pflegst Aussehen und Rechtstexte. Familiendaten (Aufgaben, Namen, Fotos) siehst du nicht.`,
    `<form class="card" id="pif"><label class="f">E-Mail</label><div class="code">${esc(inv.email)}</div>
      ${inv.has_account ? `<p class="muted">Zu dieser E-Mail gibt es schon ein Konto. Bitte dessen Passwort eingeben.</p>
        <label class="f" for="pip1">Passwort</label><div class="pwbox"><input class="in-f" id="pip1" type="password" autocomplete="current-password" required>${eyeBtn('pip1')}</div>`
      : pwPair('pip', 10)}
      <button class="btn wide" style="margin-top:18px">${inv.has_account ? 'Einladung annehmen' : 'Passwort festlegen und loslegen'}</button></form>`, false);
  bindEyes($('#pif'));
  $('#pif').onsubmit = e => {
    e.preventDefault();
    busy(e.target.querySelector('button'), async () => {
      const pw = inv.has_account ? $('#pip1').value : pwPairRead($('#pif'), 'pip', 10);
      if (!inv.has_account && !/[A-ZÄÖÜ]/.test(pw) | !/[a-zäöüß]/.test(pw) | !/[\d\W_]/.test(pw)) throw new Error('Bitte Groß- und Kleinbuchstaben und eine Zahl oder ein Sonderzeichen benutzen.');
      const r = await prpc('partner_invite_accept', { p_token: token, p_password: pw });
      if (await partnerLogin(r.email, pw)) { location.hash = '#/partner'; route(); }
    });
  };
}
async function logout() {
  if (!(await ask('Abmelden?', 'Auf diesem Gerät muss danach wieder das Passwort eingegeben werden.', 'Abmelden', 'Abbrechen'))) return;
  if (me?.partnerOnly) {
    await sb.auth.signOut().catch(() => { });
    store.set(PACC_KEY, null); me = sb = null;
    location.hash = '#/'; return route();
  }
  const u = store.get(ACTIVE_KEY);
  try { await unsubscribePush(); } catch { }
  await sb.auth.signOut();
  removeAccount(u);
  me = sb = null;
  const rest = accounts();
  if (rest.length) await activate(accKey(rest[0]));
  location.hash = '#/';
  route();
}

/* ---------- Live-Aktualisierung ----------
   Version 9: verlässlich auf allen Geräten (Handy, Tablet, Echo Show, PC).
   1) Sofort-Meldungen der Datenbank (Realtime) – bei Abbruch automatisch neu verbinden.
   2) Zusätzlich alle 30 Sekunden ein kleiner „Fingerabdruck“ (live_stamp) – nur wenn er sich
      ändert, wird neu gezeichnet. 3) Beim Zurückkehren ins Fenster/an den Bildschirm sofort prüfen. */
let channel = null, refreshTimer = null, rejoinTimer = null, liveStamp = null, pollTimer = null, stampFails = 0;
function listen() {
  clearTimeout(rejoinTimer);
  if (channel) { try { sb.removeChannel ? sb.removeChannel(channel) : channel.unsubscribe(); } catch { } channel = null; }
  if (!sb) return;
  const ch = sb.channel('butler-live-' + Math.random().toString(36).slice(2, 7));
  ['requests', 'shopping_items', 'comments', 'appointments', 'med_log', 'photos', 'checkins', 'reward_claims', 'stories', 'invitations', 'invitation_replies']
    .forEach(t => ch.on('postgres_changes', { event: '*', schema: 'public', table: t }, softRefresh));
  ch.on('postgres_changes', { event: '*', schema: 'public', table: 'tiles' }, () => { cache.tiles = null; softRefresh(); })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'requests' }, soundFor)
    .subscribe(status => {
      if (ch !== channel) return;
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        clearTimeout(rejoinTimer);
        rejoinTimer = setTimeout(() => { if (ch === channel) listen(); }, 8000);
      }
    });
  channel = ch;
  liveStamp = null;
  startPolling();
}
function startPolling() {
  clearInterval(pollTimer);
  pollTimer = setInterval(() => { if (document.visibilityState === 'visible') checkLive(); }, 30000);
}
async function checkLive(force) {
  if (!sb || !me) return;
  let st = null;
  try { st = await rpc('live_stamp'); stampFails = 0; }
  catch (e) {
    // Datenbank noch ohne Version 9: ab und zu einfach neu zeichnen
    if (++stampFails % 4 === 0 || force) { softRefresh(); updateBadge(); }
    return;
  }
  if (liveStamp !== null && st !== liveStamp) { cache.settings = null; softRefresh(); }
  if (liveStamp === null && force) softRefresh();
  liveStamp = st;
  updateBadge();
}
// Zurück ins Fenster, Bildschirm wieder an, Internet wieder da: gleich nachsehen (und Realtime ggf. neu verbinden)
let lastWake = 0;
function wakeUp() {
  if (!sb || !me || document.visibilityState !== 'visible' || Date.now() - lastWake < 3000) return;
  lastWake = Date.now();
  if (!channel || channel.state === 'closed' || channel.state === 'errored') listen();
  checkLive(true);
}
document.addEventListener('visibilitychange', wakeUp);
window.addEventListener('focus', wakeUp);
window.addEventListener('online', wakeUp);
window.addEventListener('pageshow', wakeUp);
function softRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    // nicht neu zeichnen, während jemand tippt oder ein Dialog offen ist – dann etwas später nochmal versuchen
    const a = document.activeElement;
    if ($('dialog[open]') || (a && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) || $('.slides')) { refreshTimer = setTimeout(softRefresh, 15000); return; }
    route(true);
  }, 600);
}

/* ---------- Kopf und Navigation ---------- */
function header(title, back) {
  const switchBtn = isParent() && accounts().length > 1
    ? `<button class="btn sec small" data-act="switch">Wechseln</button>` : '';
  const n = unreadTotal();
  return `<header class="top"><div class="in">
    ${back ? `<a class="iconbtn" href="${back}" data-back aria-label="Zurück">${IC.back}</a>` : `<span class="logo">${logoHtml()}</span>`}
    <b class="${!back && title === APPN && nameInLogo() ? 'vh' : ''}">${esc(title)}</b><span class="sp"></span>${switchBtn}
    <button class="iconbtn bellbtn ${n ? 'has' : ''}" data-act="bell" aria-label="${n ? n + ' neue Nachrichten' : 'Keine neuen Nachrichten'}">${IC.bell}${n ? `<span class="dot">${n > 9 ? '9+' : n}</span>` : ''}</button>
    ${!isParent() ? `` : `<a class="iconbtn" href="#/profil" aria-label="Einstellungen">${IC.gear}</a>`}
  </div></header>${n && !back && !unread.list.length ? `<a class="newbar" href="#/fotos"><span class="ndot"></span>📷 ${esc(photoWaitText())}</a>` : ''}${n && !back && unread.list.length ? `<a class="newbar" href="#/aufgabe/${unread.list[0].request_id}"><span class="ndot"></span>${n - pendingPhotos === 1 ? `Neue Nachricht von ${esc(name(unread.list[0].last_author))}: ${esc(unread.list[0].title)}` : `${n - pendingPhotos} neue Nachrichten – ${unread.list.length === 1 ? esc(unread.list[0].title) : 'bei ' + unread.list.length + ' Aufgaben'}`}</a>` : ''}`;
}
function bellDialog() {
  const L = unread.list;
  const ph = pendingPhotos ? `<a class="card req" href="#/fotos" style="color:inherit;text-decoration:none;margin-bottom:10px"><span class="newdot">${pendingPhotos}</span><div class="grow"><h3>📷 ${esc(photoWaitText())}</h3><div class="meta">Auf der Fotowand freigeben oder löschen</div></div></a>` : '';
  const d = dialog(`<form method="dialog"><div class="db"><h2>${L.length ? 'Neue Nachrichten' : pendingPhotos ? 'Neues auf der Fotowand' : 'Nichts Neues'}</h2>${ph}
    ${L.length ? `<div class="list">${L.map(u => `<a class="card req" href="#/aufgabe/${u.request_id}" style="color:inherit;text-decoration:none"><span class="newdot">${u.n}</span><div class="grow"><h3>${esc(u.title)}</h3><div class="meta">${esc(name(u.last_author))} · ${ago(u.last_at)}</div></div></a>`).join('')}</div>`
      : pendingPhotos ? '' : `<p class="muted">Sobald jemand zu einer Aufgabe schreibt, erscheint hier ein roter Punkt.</p>`}</div>
    <div class="df">${L.length > 1 ? `<button type="button" class="btn ghost" data-allread>Alle gelesen</button>` : ''}<button class="btn" value="0">Schließen</button></div></form>`);
  d.addEventListener('click', async e => {
    if (e.target.closest('a')) { d.close(); return; }
    if (e.target.closest('[data-allread]')) {
      try { await Promise.all(L.map(u => rpc('mark_read', { p_id: u.request_id }))); } catch (err) { fail(err); }
      d.close(); route(true);
    }
  });
}
IC.gear = I('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>');
const TAB_ICONS = {
  offen: IC.bell, meine: IC.tick, rangliste: IC.star, profil: IC.gear, admin: IC.defekt
};
function tabs(cur, counts = {}) {
  const t = [['offen', 'Offen', '#/'], ['meine', 'Meine', '#/meine'], ['rangliste', 'Punkte', '#/rangliste'], ['profil', 'Ich', '#/profil']];
  if (isAdmin()) t.splice(3, 0, ['admin', 'Verwalten', '#/admin']);
  return `<nav class="tabs">${t.map(([k, l, h]) => `<a href="${h}" ${k === cur ? 'aria-current="page"' : ''}>${TAB_ICONS[k]}<span>${l}${counts[k] ? `<span class="n">${counts[k]}</span>` : ''}</span></a>`).join('')}</nav>`;
}

/* ---------- Router ---------- */
async function route(soft, keepY) {
  const scrollY = window.scrollY;
  if (!CFG.url || !CFG.anonKey) return renderNoConfig();
  const h = location.hash.replace(/^#\/?/, '');
  const [page, arg, arg2] = h.split('/');
  // Version 9: Vollbild (z. B. nach der Diashow am PC) beim Verlassen beenden
  if (page !== 'diashow' && document.fullscreenElement) document.exitFullscreen?.().catch(() => { });

  if (!me) {
    const list = accounts();
    const active = store.get(ACTIVE_KEY);
    const pick = list.find(a => accKey(a) === active) || list[0];
    if (publicPage(page)) return publicPage(page)(arg, arg2);
    if (pick && await activate(accKey(pick)).catch(() => false)) { /* weiter */ }
    else if (await activatePartner().catch(() => false)) { /* nur Partner-Bereich */ }
    else if (page === 'partner') return renderPartnerLogin();
    else if (page !== 'login') return renderLogin();
  }
  if (publicPage(page) && page !== 'login') return publicPage(page)(arg, arg2);
  if (page === 'login') return renderLogin(arg === 'weitere', arg === 'weitere' ? arg2 : arg);
  // Version 1.2: Partner-Admin ohne eigene Familie sieht nur den Partner-Bereich
  if (me?.partnerOnly) { try { await renderPartner(page === 'partner' ? arg : undefined); } catch (e) { fail(e); } return; }
  // Version 1.1: Datenschutz/Nutzungsbedingungen/Gesundheitsdaten zuerst bestätigen
  if (await consentGate()) return;
  if (page === 'master') { try { await renderMaster(); } catch (e) { fail(e); } return; }
  if (page === 'partner') { try { await renderPartner(arg); } catch (e) { fail(e); } return; }
  if (page === 'wer') return renderWho();
  try {
    await Promise.all([people(), products(), tiles(), settings(), loadUnread()]);
    applyButlerImg();
    await loadTargets();
    updateBadge();
    // Version 9: eingeschränkte Benutzer tragen nichts im Auftrag ein
    if (restricted() && !isParent() && (page === 'auftrag' || page === 'termin' || (['einkauf', 'einladen'].includes(page) && arg) || (page === 'neu' && arg2))) { location.hash = '#/'; return; }
    if (page === 'einkauf') await renderShop(arg);
    else if (page === 'neu') await renderNew(arg, arg2);
    else if (page === 'auftrag') await renderOrder(arg);
    else if (page === 'abfall') await renderWaste();
    else if (page === 'nummern') await renderContacts();
    else if (page === 'dokumente') await renderDocs();
    else if (page === 'fotos') await renderPhotos();
    else if (page === 'diashow') await renderSlideshow();
    else if (page === 'belohnungen') await renderRewards();
    else if (page === 'aufgabe') await renderRequest(+arg);
    else if (page === 'profil') await renderProfile();
    else if (page === 'meine') await renderHelper('meine');
    else if (page === 'rangliste') await renderRanking();
    else if (page === 'tabletten') await renderMedsPage();
    else if (page === 'admin') await renderAdmin(arg);
    else if (page === 'anfragen') await renderParentHome(true);
    else if (page === 'notfall') await renderEmergency(+arg);
    else if (page === 'termine') await renderAppointments();
    else if (page === 'termin') await renderNewAppointment(arg);
    else if (page === 'geschichten') await renderStories(arg);
    else if (page === 'einladen') await renderInviteNew(arg);
    else if (page === 'einladung') await renderInvite(+arg);
    else if (page === 'meinetermine') await renderMyAppointments();
    else if (page === 'radio') await renderRadio();
    else if (page === 'regenradar') await renderRadar();
    else if (isParent()) await renderParentHome();
    else await renderHelper('offen');
  } catch (e) { fail(e); }
  window.scrollTo(0, soft ? scrollY : keepY || 0);
  if (me && isParent()) maybeSpeak();
}
// Scrollposition: Filter-Knöpfe (data-keep) bleiben an der Stelle, „Zurück“ (data-back) springt dorthin, wo man war
const scrollMem = {};
let lastHash = location.hash, navMode = null, prevHash = '';
// Version 10.3: nach Zurückziehen, Abgeben usw. dorthin zurück, wo man herkam – an dieselbe Stelle (nicht nach oben)
const listPage = h => /^#\/(|anfragen|meine|einladung\/\d+|termine|meinetermine)$/.test(h || '#/');
function goBack(def = '#/') {
  const t = listPage(prevHash) ? (prevHash || '#/') : def;
  navMode = 'back';
  if (location.hash === t || (t === '#/' && !location.hash)) { navMode = null; route(true); } else location.hash = t;
}
document.addEventListener('click', e => { const a = e.target.closest('a[data-keep], a[data-back]'); navMode = a ? ('keep' in a.dataset ? 'keep' : 'back') : null; }, true);
window.addEventListener('hashchange', () => {
  const y = window.scrollY;
  scrollMem[lastHash] = y;
  prevHash = lastHash;
  lastHash = location.hash;
  const m = navMode; navMode = null;
  route(false, m === 'keep' ? y : m === 'back' ? scrollMem[location.hash] || 0 : 0);
});

/* ---------- Ohne Einstellungen ---------- */
function renderNoConfig() {
  app().innerHTML = `<div class="wrap center card stack"><span class="fig" style="width:90px;display:block">${BUTLER}</span>
    <h1>Fast geschafft</h1><p>In der Datei <b>config.js</b> fehlen noch die Supabase-Adresse und der öffentliche Schlüssel.
    Bitte nach der Anleitung (Schritt 4) eintragen.</p></div>`;
}

/* „Mit wem habe ich die Ehre?“ – für das gemeinsame iPad */
async function renderWho() {
  const list = accounts();
  const names = {};
  const fams = new Set(list.map(a => a.code));
  for (const a of list) {
    const c = client(a);
    const { data } = await c.auth.getSession();
    if (!data.session) continue;
    const p = await c.from('profiles').select('display_name').eq('user_id', data.session.user.id).maybeSingle();
    names[accKey(a)] = (p.data?.display_name || a.username) + (fams.size > 1 ? ' · ' + (a.famName || a.code) : '');
  }
  document.body.classList.add('big');
  app().innerHTML = `<main class="wrap"><div class="hello"><span class="fig">${BUTLER}</span><h1>Mit wem habe ich die Ehre?</h1></div>
    <div class="who">${Object.entries(names).map(([u, n]) => `<button data-u="${esc(u)}">${esc(n)}</button>`).join('')}</div></main>`;
  app().onclick = async e => {
    const b = e.target.closest('[data-u]'); if (!b) return;
    app().onclick = null;
    me = null;
    if (await activate(b.dataset.u)) { location.hash = '#/'; route(); }
  };
}

/* ---------- Startseite Oma und Opa ---------- */
async function myRequests(all) {
  let qq = sb.from('requests').select('*').neq('status', 'entwurf').order('created_at', { ascending: false });
  if (!all) qq = qq.in('status', ['offen', 'uebernommen', 'gemeldet']);
  else qq = qq.limit(40);
  const rows = await q(qq);
  const parents = Object.values(cache.people).filter(p => p.role === 'eltern').map(p => p.id);
  return rows.filter(r => r.created_by === me.id || (isParent() && parents.includes(r.created_by)));
}
// Version 10: Wann kommt der Helfer? (aus „In meinen Kalender“)
const calShown = r => r.cal_at && r.assignee && ['uebernommen', 'gemeldet'].includes(r.status) && new Date(r.cal_at) > Date.now() - 6 * 3600e3;
function calNote(r) {
  if (!calShown(r) || r.status !== 'uebernommen') return '';
  const t = r.assignee === me.id ? 'In deinem Kalender' : isParent() ? esc(name(r.assignee)) + ' kommt' : esc(name(r.assignee)) + ' hat es eingeplant';
  return `<div class="calnote">${IC.cal}<span>${t}: <b>${esc(fmtWhen(r.cal_at))}</b></span></div>`;
}
function reqCard(r, opts = {}) {
  const [st, cls] = statusOf(r);
  const who = r.assignee ? (isParent() ? `${esc(name(r.assignee))} kümmert sich darum${calShown(r) && r.status === 'uebernommen' ? ` · kommt ${esc(fmtWhen(r.cal_at))}` : ''}` : `bei ${esc(name(r.assignee))}`) : '';
  const nu = unread.byId[r.id];
  return `<a class="card req ${r.type === 'notfall' && ['offen', 'uebernommen'].includes(r.status) ? 'alarm' : ''} ${nu ? 'hasnew' : ''}" href="${r.type === 'notfall' && isParent() ? '#/notfall/' : '#/aufgabe/'}${r.id}" style="color:inherit;text-decoration:none">
    <span class="ic">${typeIcon(r.type)}</span>${nu ? `<span class="newdot" title="Neue Nachricht">${nu.n}</span>` : ''}
    <div class="grow"><h3>${esc(r.title)}</h3>
      <div class="meta">${opts.from ? `von ${esc(name(r.created_by))}${r.entered_by ? ` (eingetragen von ${esc(name(r.entered_by))})` : ''} · ` : ''}${esc(dueText(r))}${r.status === 'offen' && !isParent() ? ` · ${ago(r.sent_at || r.created_at)}` : ''}</div>
      <div class="row" style="margin-top:6px;gap:8px"><span class="pill ${cls}">${st}</span>${who ? `<span class="muted" style="font-size:.9em">${who}</span>` : ''}
      ${!isParent() && r.status === 'offen' && gv('punkte') ? `<span class="pill gold">+${r.points} Punkte</span>` : ''}
      ${r.needs_license ? `<span class="pill">Führerschein</span>` : ''}
      ${targetName(r) && r.status === 'offen' ? `<span class="pill">An ${esc(targetName(r))}</span>` : ''}${nu ? `<span class="pill newpill">Neue Nachricht</span>` : ''}${r.thanked_at ? `<span class="heartmini" title="Danke gesagt">${IC.heart}</span>` : ''}${r.status === 'uebernommen' && (r.offers || []).length && (r.assignee === me.id || isAdmin()) ? `<span class="pill offerpill">🙋 ${r.offers.length === 1 ? '1 kann' : r.offers.length + ' können'} auch</span>` : ''}${r.status === 'uebernommen' && r.assignee !== me.id && (r.offers || []).includes(me.id) ? `<span class="pill offerpill">🙋 Angeboten</span>` : ''}</div>
      ${opts.thumbs || ''}${stampLine(r)}
    </div></a>`;
}
async function renderParentHome(all) {
  const T = cache.tiles.filter(t => tileVisible(t));
  const has = k => T.some(t => t.kind === k);
  const [reqs, meds, appts, claims, checked, waste, photo, invs] = await Promise.all([
    myRequests(all), has('medikamente') ? todaysMeds(me.id) : [], has('termine') ? upcomingAppointments(3) : [],
    setting('rewards_on') ? q(sb.from('reward_claims').select('*').eq('status', 'angefragt').order('created_at')) : [],
    has('checkin') ? q(sb.from('checkins').select('day').eq('profile_id', me.id).eq('day', todayKey())) : [],
    has('abfall') ? nextWaste(2) : [], has('fotos') ? latestPhoto() : null, tileOf('einladung')?.active ? upcomingInvites().catch(() => []) : []]);
  const myInvs = invs.filter(i => parentsList().some(p => p.id === i.host));
  const today = setting('today_line', false) ? await todayLine(meds, invs).catch(e => (console.warn(e), '')) : '';
  const todayPos = uo('heute_pos', 'oben');
  const sos = reqs.find(r => r.type === 'notfall' && ['offen', 'uebernommen'].includes(r.status));
  const toConfirm = reqs.filter(r => r.status === 'gemeldet');
  const rest = reqs.filter(r => r.status !== 'gemeldet');
  const wx = T.find(t => t.kind === 'wetter');
  const grid = T.filter(t => ['anfrage', 'einkauf', 'termine', 'abfall', 'nummern', 'dokumente', 'fotos', 'einladung', 'meinetermine', 'radio', 'regenradar'].includes(t.kind));
  const bigWx = wx?.fields?.style === 'gross';
  app().innerHTML = header(APPN) + `<main class="wrap">
    <div class="hello"><span class="fig">${BUTLER}</span><div><h1>${greeting()}, ${esc(me.display_name)}.</h1><p class="muted">Womit darf ich Ihnen helfen?</p></div></div>
    ${installHint()}
    ${speakOn() ? `<button class="btn sec wide speakback" data-act="speak">${IC.mic} Zurück zum Sprech-Modus</button>` : ''}
    ${todayPos === 'oben' ? today : ''}
    ${has('notfall') && (sos || !restricted()) ? (sos ? `<a class="sos" href="#/notfall/${sos.id}">${IC.notfall}<span><b>${sos.created_by === me.id ? 'Notfall gemeldet' : 'Notfall: ' + esc(name(sos.created_by))}</b><small>${sos.assignee ? esc(name(sos.assignee)) + ' kommt' : 'Ihre Familie ist alarmiert'}</small></span></a>`
      : `<button class="sos" data-act="sos">${IC.notfall}<span><b>Notfall</b><small>Sofort die Familie rufen</small></span></button>`) : ''}
    ${has('checkin') ? (checked.length ? `<div class="okmini">${IC.tick} Heute gemeldet – danke!</div>`
      : `<button class="checkin" data-act="checkin">${IC.heart}<span><b>Mir geht es gut</b><small>Einmal am Tag tippen, dann weiß die Familie Bescheid</small></span></button>`) : ''}
    ${todayPos === 'notfall' ? today : ''}
    ${toConfirm.length ? `<h2 style="margin:6px 0 12px">Bitte abhaken</h2><div class="list" style="margin-bottom:18px">${toConfirm.map(r => `<div class="card confirm">
      <div class="row"><span class="ic">${typeIcon(r.type)}</span><div class="grow"><h3>${esc(r.title)}</h3><p class="muted">${esc(name(r.assignee))} hat das erledigt. Stimmt das?</p></div></div>
      <div class="row"><button class="btn ok" data-confirm="${r.id}">${IC.tick} Ja, erledigt</button><a class="btn ghost" href="#/aufgabe/${r.id}">Ansehen</a></div></div>`).join('')}</div>` : ''}
    ${claims.map(c => `<div class="card confirm" style="margin-bottom:14px"><div class="row"><span class="ic">${IC.gift}</span><div class="grow"><h3>${esc(name(c.profile_id))} möchte einlösen</h3><p>${esc(c.title)}</p></div></div>
      <div class="row"><button class="btn ok" data-claim="${c.id}" data-ok="1">Ja, eingelöst</button><button class="btn ghost" data-claim="${c.id}" data-ok="0">Nein</button></div></div>`).join('')}
    ${bigWx ? `<div class="card wxbig" id="wxbig" data-lat="${esc(wx.fields?.lat ?? 52.1253)}" data-lon="${esc(wx.fields?.lon ?? 7.3936)}" data-place="${esc(wx.fields?.place || '')}"><span class="muted">Wetter wird geladen …</span></div>` : ''}
    ${(wx && !bigWx) || waste.length ? `<div class="infos ${bigWx || !wx ? 'one' : ''}">${wx && !bigWx ? `<div class="card wx" id="wx" data-lat="${esc(wx.fields?.lat ?? 52.1253)}" data-lon="${esc(wx.fields?.lon ?? 7.3936)}" data-place="${esc(wx.fields?.place || '')}"><span class="muted">Wetter wird geladen …</span></div>` : ''}
      ${waste.length ? `<a class="card wastecard" href="#/abfall">${IC.trash}<div><b>${esc(fmtDay(waste[0].day + 'T12:00'))}</b><div class="bins">${waste[0].bins.map(b => `<span class="bin" style="--c:${esc(b.color)}">${esc(b.name)}</span>`).join('')}</div></div></a>` : ''}</div>` : ''}
    ${homeRadarLine()}${homeRadio()}
    ${has('medikamente') && !today ? medCard(meds, { openOnly: true }) : ''}
    ${parentInvites(myInvs.filter(i => !(today && dayKey(i.starts_at) === todayKey())))}
    <div class="tiles">${grid.map(t => tileLink(t, null, t.kind === 'fotos' && uo('foto_diashow'))).join('')}</div>
    ${todayPos === 'unten' ? today : ''}
    ${photo ? `<div class="row between" style="margin:28px 0 12px"><h2>Neu auf der Fotowand</h2><a class="btn ghost small" href="#/fotos">Alle Fotos</a></div>
      <a class="card photocard" href="#/fotos"><img src="${esc(photo.url)}" alt=""><span>${esc(photo.caption || '')}<small class="muted"> · ${esc(name(photo.created_by))}, ${ago(photo.created_at)}</small></span></a>` : ''}
    ${appts.length ? `<div class="row between" style="margin:28px 0 12px"><h2>Nächste Termine</h2><a class="btn ghost small" href="#/termine">Alle Termine</a></div>
      <div class="list">${appts.map(apptCard).join('')}</div>` : ''}
    <div class="row between" style="margin:28px 0 12px"><h2>${all ? 'Alle Ihre Anfragen' : 'Ihre offenen Anfragen'}</h2>
      <a class="btn ghost small" data-keep href="${all ? '#/' : '#/anfragen'}">${all ? 'Nur offene' : 'Alle zeigen'}</a></div>
    <div class="list">${rest.length ? rest.map(r => remindable(r) ? `<div class="reqwrap">${reqCard(r)}${remindBtn(r)}</div>` : reqCard(r)).join('') : `<div class="card empty">Im Moment ist nichts offen.</div>`}</div>
  </main>`;
  bindHeader();
  if (wx) bigWx ? loadWeatherBig($('#wxbig')) : loadWeather($('#wx'));
  loadRainLine(); startTileShow();
  app().onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    try {
      if (b.dataset.hradio) { const st = stations().find(x => x.url === b.dataset.hradio); if (!st) return; if (radioNow?.url === st.url) radioStop(); else radioPlay(st); return route(true); }
      if (b.dataset.act === 'sos') return sosDialog();
      if (b.dataset.act === 'speak') return speakEl || openSpeak(true);
      if (b.dataset.act === 'checkin') { await rpc('checkin'); confetti(); toast('Danke! Ihre Familie weiß Bescheid.'); return route(true); }
      if (b.dataset.med) return toggleMed(b);
      if (b.dataset.confirm) {
        const r = await rpc('complete_request', { p_id: +b.dataset.confirm }); confetti(); await route(true);
        return r?.assignee ? thanksDialog(r) : toast('Abgehakt. Danke!');
      }
      if (b.dataset.remind) { const r = reqs.find(x => x.id === +b.dataset.remind); await rpc('remind_request', { p_id: r.id }); toast(r.assignee ? name(r.assignee) + ' wird erinnert.' : 'Die Helfer werden erinnert.'); return route(true); }
      if (b.dataset.claim) { await rpc('settle_claim', { p_id: +b.dataset.claim, p_ok: b.dataset.ok === '1' }); if (b.dataset.ok === '1') confetti(); return route(true); }
    } catch (err) { fail(err); }
  };
}
// Erinnern-Knopf auf der Startseite: erst, wenn eine Bitte seit einem Tag wartet (im Detail immer)
const remindable = r => ['offen', 'uebernommen'].includes(r.status) && r.type !== 'notfall' && Date.now() - new Date(r.sent_at || r.created_at) > 864e5;
const remindBtn = r => r.nudged_at && Date.now() - new Date(r.nudged_at) < 4 * 3600e3
  ? `<span class="remindline muted">${IC.bell} Erinnert um ${fmtTime(r.nudged_at)} Uhr</span>`
  : `<button class="btn ghost small remindline" data-remind="${r.id}">${IC.bell} ${r.assignee ? esc(name(r.assignee)) + ' erinnern' : 'Helfer erinnern'}</button>`;
/* Version 9: Regenradar-Zeile, Radio-Knöpfe und Fotowand-Diashow auf der Startseite (pro Person, nur Oma/Opa) */
function homeRadarLine() {
  const t = tileOf('regenradar');
  if (!isParent() || !uo('start_radar') || !t?.active || !tileVisible(t)) return '';
  return `<a class="card rainline" id="rainline" href="#/regenradar"><span class="remo" aria-hidden="true">${IC.umbrella}</span><span class="grow"><span class="muted">Regen-Vorhersage wird geladen …</span></span><span class="go">›</span></a>`;
}
function loadRainLine() {
  if (!$('#rainline')) return;
  const F = tileOf('regenradar')?.fields || {};
  rainSoon(+F.lat || 52.1253, +F.lon || 7.3936).then(([k, txt]) => {
    const x = $('#rainline'); if (!x) return;
    x.className = 'card rainline ' + k;
    x.querySelector('.remo').textContent = k === 'dry' ? '☀️' : k === 'soon' ? '🌦️' : '🌧️';
    x.querySelector('.grow').innerHTML = `<b>${esc(txt)}</b><small class="muted">Antippen für das Regenradar</small>`;
  }).catch(() => { const x = $('#rainline .grow'); if (x) x.innerHTML = '<b>Regenradar ansehen</b>'; });
}
function homeRadio() {
  const t = tileOf('radio');
  if (!isParent() || !t?.active || !tileVisible(t)) return '';
  const want = uo('start_radio', []);
  const S = Array.isArray(want) ? stations().filter(s => want.includes(s.url)) : [];
  if (!S.length) return '';
  return `<div class="radiomini"><span class="rlab">${IC.radio}<b>Radio</b></span>${S.map(s => { const on = radioNow?.url === s.url;
    return `<button class="rbtn ${on ? 'on' : ''}" data-hradio="${esc(s.url)}" aria-label="${esc(s.name)} ${on ? 'ausschalten' : 'hören'}">${on ? IC.stop : '<span class="tri" aria-hidden="true">▶</span>'}<span>${esc(s.name)}</span></button>`; }).join('')}</div>`;
}
let tileShowTimer = null;
async function startTileShow() {
  clearInterval(tileShowTimer);
  const el = $('[data-tshow]'); if (!el) return;
  try {
    const rows = (await q(sb.from('photos').select('*').order('created_at', { ascending: false }).limit(40))).filter(r => r.approved !== false);
    if (!rows.length || !document.body.contains(el)) return;
    // neue Fotos (jünger als ein Tag) zuerst, danach der Rest
    const fresh = rows.filter(r => Date.now() - new Date(r.created_at) < 864e5);
    const list = [...fresh, ...rows.filter(r => !fresh.includes(r))];
    const urls = await signedUrls(list.map(r => r.path)).catch(() => ({}));
    const L = list.filter(r => urls[r.path]);
    if (!L.length || !document.body.contains(el)) return;
    el.innerHTML = L.map((r, k) => `<img ${k < 2 ? 'src' : 'data-src'}="${esc(urls[r.path])}" alt="" style="opacity:${k ? 0 : 1}">`).join('');
    el.closest('.tile')?.classList.add('hasshow');
    const imgs = [...el.children]; let k = 0;
    if (imgs.length < 2) return;
    tileShowTimer = setInterval(() => {
      if (!document.body.contains(el)) return clearInterval(tileShowTimer);
      const n = (k + 1) % imgs.length, after = imgs[(n + 1) % imgs.length];
      imgs[k].style.opacity = 0; imgs[n].style.opacity = 1; k = n;
      if (after.dataset.src) { after.src = after.dataset.src; delete after.dataset.src; }
    }, 10000);
  } catch (e) { console.warn('Fotowand-Kachel', e); }
}
function tileLink(t, forId, show) {
  const f = forId ? '/' + forId : '';
  const href = { anfrage: '#/neu/' + t.key + f, einkauf: '#/einkauf' + f, termine: forId ? '#/termin/' + forId : '#/termine', abfall: '#/abfall', nummern: '#/nummern', dokumente: '#/dokumente', fotos: '#/fotos',
    einladung: '#/einladen' + f, meinetermine: '#/meinetermine', radio: '#/radio', regenradar: '#/regenradar' }[t.kind] || '#/';
  return `<a class="tile ${t.kind === 'einkauf' ? 'main' : ''}" href="${href}">${show ? '<span class="tshow" data-tshow aria-hidden="true"></span>' : ''}<span class="ic">${tileImg(t) || IC[t.icon] || IC.sonst}</span><b>${esc(t.title)}</b><span>${esc(t.subtitle)}</span></a>`;
}
const tileImg = t => typeof t?.fields?.img === 'string' && /^data:image\//.test(t.fields.img) ? `<img class="timg" src="${esc(t.fields.img)}" alt="">` : '';
function bindHeader() {
  const s = $('[data-act=switch]');
  if (s) s.onclick = () => { location.hash = '#/wer'; };
  const b = $('[data-act=bell]');
  if (b) b.onclick = e => { e.stopPropagation(); bellDialog(); };
  const tp = $('[data-act=top]');
  if (tp) tp.onclick = e => { e.stopPropagation(); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  markScrolled();
  bindInstallHint();
}
// Version 10.4: „▲ Nach oben“ oben in der Kopfzeile, erst sichtbar, wenn man ein Stück nach unten gescrollt hat
function markScrolled() { document.body.classList.toggle('scrolled', window.scrollY > 600); }
window.addEventListener('scroll', markScrolled, { passive: true });

/* ---------- Laden: Einkaufen mit Bildern ---------- */
let shopCat = 'obst', shopSearch = '';
async function renderShop(forId) {
  if (forId && !parentsList().some(p => p.id === forId)) { location.hash = '#/auftrag'; return; }
  const list = await rpc('current_shopping_list', forId ? { p_for: forId } : {});
  const items = await q(sb.from('shopping_items').select('*').eq('request_id', list.id).order('created_at'));
  const P = cache.products;
  const inList = Object.fromEntries(items.filter(i => i.product_id).map(i => [i.product_id, i]));
  const frequent = await frequentProducts();
  const cats = [...(frequent.length ? [['oft', 'Oft gekauft']] : []), ['alle', 'Alle Artikel'], ...CATS];
  if (!cats.find(c => c[0] === shopCat)) shopCat = cats[0][0];
  const term = shopSearch.trim().toLowerCase();
  let shown = Object.values(P).filter(p => p.active && (term ? p.name.toLowerCase().includes(term) : shopCat === 'oft' ? frequent.includes(p.id) : shopCat === 'alle' ? true : p.category === shopCat));
  if (shopCat === 'alle' && !term) shown = shown.sort((a, b) => a.name.localeCompare(b.name, 'de'));
  const count = items.reduce((s, i) => s + i.qty, 0);
  const sent = list.status !== 'entwurf';

  app().innerHTML = header(forId ? 'Einkauf für ' + name(forId) : 'Einkaufen', forId ? '#/auftrag/' + forId : '#/') + `<main class="wrap">
    ${forId ? `<div class="card forbox">Sie tragen den Einkauf für <b>${esc(name(forId))}</b> ein, zum Beispiel nach einem Anruf. Oma und Opa sehen denselben Zettel.</div>` : ''}
    ${sent ? `<div class="card" style="margin-bottom:14px;background:var(--okbg);border-color:transparent">Dieser Einkaufszettel ist schon abgeschickt${list.assignee ? ` – ${esc(name(list.assignee))} kümmert sich darum` : ''}. Sie können trotzdem noch etwas ergänzen.</div>` : ''}
    <div class="shop"><section>
      <div class="search"><input class="in-f" id="sq" type="search" placeholder="Suchen, z. B. Milch" value="${esc(shopSearch)}" aria-label="Produkt suchen"></div>
      ${term ? '' : `<div class="cats" role="tablist">${cats.map(([k, l]) => `<button class="chip" data-cat="${k}" aria-pressed="${k === shopCat}">${l}</button>`).join('')}</div>`}
      <div class="grid">${shown.map(p => `<button class="prod" data-add="${p.id}" ${inList[p.id] ? 'data-in' : ''}>
        ${art(p)}<b>${esc(p.name)}</b><small>${esc(p.size)}</small>${inList[p.id] ? `<span class="q">${inList[p.id].qty}</span>` : ''}</button>`).join('')}
        <button class="prod" data-custom style="justify-content:center;align-items:center;text-align:center;min-height:180px"><span class="ic" style="width:56px;height:56px;border-radius:16px;background:var(--tint);display:grid;place-items:center;font-size:32px;color:var(--brand)">+</span><b>Etwas anderes</b><small>selbst eintippen</small></button>
      </div>
    </section>
    <aside class="card basket" id="basket"><div class="row between"><h2>Ihr Einkaufszettel</h2>${items.length ? `<button class="btn ghost small" data-print>${IC.print} Drucken</button>` : ''}</div>
      ${items.length ? items.map(i => {
        const p = itemProduct(i);
        return `<div class="item">${art(p)}<div class="nm">${esc(p?.name)}<br><small class="muted">${esc(p?.size || i.note || '')}</small></div>
        <div class="qty"><button data-minus="${i.id}" aria-label="Weniger">−</button><b>${i.qty}</b><button data-plus="${i.id}" aria-label="Mehr">+</button></div></div>`;
      }).join('') : `<p class="muted">Noch leer. Tippen Sie einfach auf ein Produkt.</p>`}
      <button class="btn wide" style="margin-top:14px" data-send ${items.length ? '' : 'disabled'}>${sent ? 'Änderungen melden' : 'Einkauf abschicken'}</button>
    </aside></div></main>
    <div class="bar shopbar"><b class="grow">${count} ${count === 1 ? 'Artikel' : 'Artikel'}</b><button class="btn sec" data-basket>Zettel ansehen</button></div>`;
  bindHeader();

  const sq = $('#sq');
  sq.oninput = () => { shopSearch = sq.value; clearTimeout(sq._t); sq._t = setTimeout(() => { route(true).then(() => { const n = $('#sq'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }); }, 350); };
  app().onclick = async e => {
    const t = e.target.closest('button'); if (!t) return;
    try {
      if ('basket' in t.dataset) { $('#basket').scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
      if ('print' in t.dataset) return printShopping({ ...list, created_by: forId || list.created_by }, items);
      if (t.dataset.cat) { shopCat = t.dataset.cat; return route(true); }
      if (t.dataset.add) {
        const ex = inList[t.dataset.add];
        if (ex) await q(sb.from('shopping_items').update({ qty: Math.min(99, ex.qty + 1) }).eq('id', ex.id));
        else await q(sb.from('shopping_items').insert({ request_id: list.id, product_id: t.dataset.add, qty: 1 }));
        return route(true);
      }
      if (t.dataset.plus || t.dataset.minus) {
        const it = items.find(i => i.id === +(t.dataset.plus || t.dataset.minus));
        const n = it.qty + (t.dataset.plus ? 1 : -1);
        if (n < 1) await q(sb.from('shopping_items').delete().eq('id', it.id));
        else await q(sb.from('shopping_items').update({ qty: Math.min(99, n) }).eq('id', it.id));
        return route(true);
      }
      if ('custom' in t.dataset) {
        const d = dialog(`<form method="dialog"><div class="db"><h2>Etwas anderes</h2>
          <label class="f" for="cn">Was soll mitgebracht werden?</label><input class="in-f" id="cn" required maxlength="80" placeholder="z. B. Hustenbonbons">
          <label class="f" for="cz">Menge oder Hinweis (freiwillig)</label><input class="in-f" id="cz" maxlength="80" placeholder="z. B. die gelbe Packung"></div>
          <div class="df"><button class="btn ghost" value="0" formnovalidate>Abbrechen</button><button class="btn" value="1">Auf den Zettel</button></div></form>`);
        d.addEventListener('close', async () => {
          if (d.returnValue !== '1') return;
          try { await q(sb.from('shopping_items').insert({ request_id: list.id, custom_name: d.querySelector('#cn').value.trim(), note: d.querySelector('#cz').value.trim() })); route(true); } catch (err) { fail(err); }
        });
        return;
      }
      if ('send' in t.dataset) return sendListDialog(list, forId);
    } catch (err) { fail(err); }
  };
}
async function frequentProducts() {
  const rows = await q(sb.from('shopping_items').select('product_id').not('product_id', 'is', null).order('created_at', { ascending: false }).limit(200));
  const n = {};
  rows.forEach(r => n[r.product_id] = (n[r.product_id] || 0) + 1);
  return Object.entries(n).sort((a, b) => b[1] - a[1]).slice(0, 16).map(e => e[0]);
}
function dueFields(r = {}) {
  const kind = r.due_kind || 'woche';
  return `<label class="f">Bis wann?</label><div class="chips" data-group="due">${Object.entries(DUE).map(([k, l]) => `<button type="button" class="chip" data-v="${k}" aria-pressed="${k === kind}">${l}</button>`).join('')}</div>
    <input class="in-f" type="date" id="dd" style="margin-top:10px;${kind === 'datum' ? '' : 'display:none'}" value="${r.due_date || ''}" aria-label="Datum">`;
}
function bindChips(root) {
  root.querySelectorAll('[data-group]').forEach(g => g.addEventListener('click', e => {
    const b = e.target.closest('.chip'); if (!b) return;
    g.querySelectorAll('.chip').forEach(c => c.setAttribute('aria-pressed', c === b));
    if (g.dataset.group === 'due') root.querySelector('#dd').style.display = b.dataset.v === 'datum' ? '' : 'none';
  }));
}
const chipVal = (root, g) => root.querySelector(`[data-group=${g}] [aria-pressed=true]`)?.dataset.v;
function sendListDialog(list, forId) {
  const F = tileOf('einkauf')?.fields || {};
  const d = dialog(`<form method="dialog"><div class="db"><h2>Einkauf abschicken</h2>
    ${F.due !== false ? dueFields(list) : ''}
    ${F.target !== false ? targetField(list) : ''}
    ${F.store !== false ? `<label class="f">Welcher Laden?</label><div class="chips" data-group="store">${Object.entries(STORES).map(([k, l]) => `<button type="button" class="chip" data-v="${k}" aria-pressed="${k === (list.store || 'egal')}">${l}</button>`).join('')}</div>` : ''}
    ${F.note !== false ? `<label class="f" for="sn">Noch etwas dazu? (freiwillig)</label><textarea class="in-f" id="sn" maxlength="500">${esc(list.note || '')}</textarea>` : ''}</div>
    <div class="df"><button class="btn ghost" value="0" formnovalidate>Zurück</button><button class="btn" value="1">Abschicken</button></div></form>`, bindChips);
  d.addEventListener('close', async () => {
    if (d.returnValue !== '1') return;
    const due = chipVal(d, 'due') || 'woche', dd = d.querySelector('#dd')?.value || null;
    if (due === 'datum' && !dd) return toast('Bitte ein Datum wählen.', true);
    try {
      await rpc('send_shopping_list', { p_id: list.id, p_due_kind: due, p_due_date: due === 'datum' ? dd : null, p_store: chipVal(d, 'store') || null, p_note: d.querySelector('#sn')?.value || '', ...targetArgs(d) });
      toast(forId ? 'Abgeschickt. Die Helfer und ' + name(forId) + ' bekommen Bescheid.' : 'Abgeschickt. Ihre Helfer werden benachrichtigt.');
      location.hash = '#/';
    } catch (err) { fail(err); }
  });
}

/* ---------- Neue Anfrage (Fahrdienst, Technik, …) ---------- */
async function renderNew(type, forId) {
  const t = tileOf(type);
  if (!t || t.kind !== 'anfrage' || (!forId && isParent() && !tileVisible(t))) { location.hash = '#/'; return; }
  const forP = forId ? parentsList().find(p => p.id === forId) : null;
  if (forId && !forP) { location.hash = '#/auftrag'; return; }
  const F = t.fields || {};
  const sub = Array.isArray(F.sub) ? F.sub.filter(Boolean) : [];
  app().innerHTML = header(t.title, forId ? '#/auftrag/' + forId : '#/') + `<main class="wrap" style="max-width:720px"><form class="card" id="nf">
    <div class="row"><span class="tile" style="min-height:0;padding:0;border:0;box-shadow:none"><span class="ic">${IC[t.icon] || IC.sonst}</span></span><div><h1>${esc(t.title)}</h1><p class="muted">${esc(t.subtitle)}</p></div></div>
    ${forP ? `<div class="forbox">Auftrag für <b>${esc(name(forP.id))}</b>, zum Beispiel nach einem Anruf. ${esc(name(forP.id))} bekommt Bescheid und kann ihn später abhaken.</div>` : ''}
    ${sub.length ? `<label class="f">Worum geht es?</label><div class="chips" data-group="sub">${sub.map(s => `<button type="button" class="chip" data-v="${esc(s)}" aria-pressed="false">${esc(s)}</button>`).join('')}</div>` : ''}
    ${F.text !== false ? `<label class="f" for="nt">${esc(F.text_label || 'Kurz beschreiben')}</label>
    <input class="in-f" id="nt" maxlength="100" placeholder="${esc(F.text_placeholder || 'Ein paar Worte genügen')}">` : ''}
    ${F.voice ? voiceBox() : ''}
    ${F.note !== false || F.voice ? `<label class="f" for="nn">${F.note !== false ? 'Weitere Hinweise (freiwillig)' : 'Was Sie gesagt haben'}</label><textarea class="in-f" id="nn" maxlength="1000"></textarea>` : ''}
    ${F.depart ? `<label class="f" for="fd">Wann ist die Abfahrt?</label><div class="row"><input class="in-f grow" type="date" id="fd" required min="${todayKey()}"><input class="in-f" style="width:140px" type="time" id="ft" required value="09:00"></div>`
      : F.due !== false ? dueFields() : ''}
    ${F.target !== false ? targetField() : ''}
    ${t.needs_license ? `<p class="muted" style="margin-top:12px">Diese Aufgabe kann nur übernehmen, wer einen Führerschein hat.</p>` : ''}
    <button class="btn wide" style="margin-top:20px">${forP ? 'Für ' + esc(name(forP.id)) + ' abschicken' : 'Anfrage abschicken'}</button></form></main>`;
  bindHeader();
  const f = $('#nf'); bindChips(f);
  const voice = bindVoice(f, $('#nn'));
  f.onsubmit = async e => {
    e.preventDefault();
    const subv = chipVal(f, 'sub');
    const text = $('#nt')?.value.trim() || '';
    const said = $('#nn')?.value.trim() || '';
    const tt = [subv, text].filter(Boolean).join(': ') || (said && !text ? said.slice(0, 80) : '') || t.title;
    let args = { p_type: type, p_title: tt.slice(0, 140), p_note: said, p_due_kind: 'woche', p_due_date: null, p_depart_at: null, p_store: null, ...targetArgs(f), p_for: forId || null, p_audio: null };
    if (F.depart) {
      const at = new Date($('#fd').value + 'T' + $('#ft').value);
      if (isNaN(at)) return toast('Bitte Datum und Uhrzeit wählen.', true);
      args = { ...args, p_due_kind: 'datum', p_due_date: $('#fd').value, p_depart_at: at.toISOString() };
    } else if (F.due !== false) {
      args.p_due_kind = chipVal(f, 'due') || 'woche';
      args.p_due_date = args.p_due_kind === 'datum' ? ($('#dd').value || null) : null;
      if (args.p_due_kind === 'datum' && !args.p_due_date) return toast('Bitte ein Datum wählen.', true);
    }
    const btn = f.querySelector('button.btn.wide'); btn.disabled = true;
    try {
      if (voice?.on) await voice.stop();
      if (voice?.blob) args.p_audio = await uploadVoice(voice.blob);
      await rpc('create_request', args);
      toast(forP ? 'Abgeschickt. ' + name(forP.id) + ' und die Helfer bekommen Bescheid.' : 'Abgeschickt. Ihre Helfer werden benachrichtigt.');
      location.hash = '#/';
    } catch (err) { fail(err); btn.disabled = false; }
  };
}

/* ---------- Eine Anfrage im Detail ---------- */
// Version 10: „Ich kann das auch“ – andere Helfer bieten an, wer die Aufgabe hat, kann sie abgeben
const canOffer = r => !isParent() && r.status === 'uebernommen' && r.type !== 'notfall' && r.assignee && r.assignee !== me.id
  && (isForMe(r) || (r.offers || []).includes(me.id)) && (!r.needs_license || me.has_license);
function offersDialog(r) {
  const L = (r.offers || []).filter(pid => cache.people[pid]);
  const d = dialog(`<form method="dialog"><div class="db"><h2>🙋 Wer kann das auch?</h2>
    <p class="muted">Du kannst die Aufgabe samt Nachrichten abgeben. ${esc(name(r.created_by))} sieht dann den neuen Namen.</p>
    <div class="list">${L.map(pid => `<div class="offerrow">${avatar(pid, 52)}<b class="grow">${esc(name(pid))}</b><button type="button" class="btn ok small" data-to="${pid}">Abgeben</button></div>`).join('')}</div></div>
    <div class="df"><button type="button" class="btn ghost" data-keep>Ich behalte sie</button><button class="btn sec" value="0">Später</button></div></form>`);
  d.addEventListener('click', async e => {
    const to = e.target.closest('[data-to]'), keep = e.target.closest('[data-keep]');
    if (!to && !keep) return;
    try {
      if (to) { await rpc('hand_over', { p_id: r.id, p_to: to.dataset.to }); d.close(); toast('Abgegeben an ' + name(to.dataset.to) + '. Danke!'); goBack('#/meine'); return; }
      await rpc('keep_request', { p_id: r.id }); d.close(); toast('Alles klar, du behältst sie. Die anderen bekommen ein Danke.'); route(true);
    } catch (err) { fail(err); }
  });
}
async function renderRequest(id) {
  const r = await q(sb.from('requests').select('*').eq('id', id).maybeSingle());
  if (!r) { app().innerHTML = header('Nicht gefunden', '#/') + `<main class="wrap"><div class="card empty">Diese Anfrage gibt es nicht mehr.</div></main>`; return; }
  const [items, comments] = await Promise.all([
    r.type === 'einkauf' ? q(sb.from('shopping_items').select('*').eq('request_id', id).order('created_at')) : [],
    q(sb.from('comments').select('*').eq('request_id', id).order('created_at'))
  ]);
  const mine = r.assignee === me.id;
  const parentsIds = Object.values(cache.people).filter(p => p.role === 'eltern').map(p => p.id);
  const canCancel = ['offen', 'uebernommen'].includes(r.status) && (r.created_by === me.id || r.entered_by === me.id || isAdmin() || (isParent() && parentsIds.includes(r.created_by)));
  const [st, cls] = statusOf(r);
  const audio = r.audio_path ? await signedUrl(r.audio_path).catch(() => '') : '';
  const media = await signedUrls([...comments.map(c => c.audio_path), r.receipt_path].filter(Boolean)).catch(() => ({}));
  const bought = items.filter(i => i.bought).length;
  const back = listPage(prevHash) && prevHash ? prevHash : isParent() ? '#/' : mine ? '#/meine' : '#/';
  const newSince = unread.byId[id] ? Date.now() : 0;
  if (unread.byId[id]) { delete unread.byId[id]; unread.list = unread.list.filter(u => u.request_id !== id); }
  rpc('mark_read', { p_id: id }).catch(() => { });
  const calls = setting('call_buttons');
  const phoneOf = pid => cache.people[pid]?.phone;
  const callTo = [];
  if (calls && !isParent() && phoneOf(r.created_by) && r.created_by !== me.id) callTo.push(r.created_by);
  if (calls && r.assignee && r.assignee !== me.id && phoneOf(r.assignee) && (isParent() || isAdmin() || r.created_by === me.id || r.entered_by === me.id)) callTo.push(r.assignee);
  const canRemind = ['offen', 'uebernommen'].includes(r.status) && r.type !== 'notfall' && (isParent() || isAdmin() || r.created_by === me.id || r.entered_by === me.id) && r.assignee !== me.id;
  const remindedRecently = r.nudged_at && Date.now() - new Date(r.nudged_at) < 4 * 3600e3;
  const canThank = r.status === 'erledigt' && r.assignee && r.assignee !== me.id && (isParent() || isAdmin() || r.created_by === me.id || r.entered_by === me.id);

  app().innerHTML = header(typeTitle(r.type), back) + `<main class="wrap" style="max-width:820px"><div class="stack">
    <div class="card stack">
      <div class="row"><span class="pill ${cls}">${st}</span>${!isParent() && gv('punkte') ? `<span class="pill gold">${r.points} Punkte</span>` : ''}${r.needs_license ? '<span class="pill">Führerschein nötig</span>' : ''}${r.store ? `<span class="pill">${esc(STORES[r.store] || r.store)}</span>` : ''}${targetName(r) ? `<span class="pill">An ${esc(targetName(r))}</span>` : ''}</div>
      <h1>${esc(r.title)}</h1>
      <p class="muted">Von ${esc(name(r.created_by))}${r.entered_by ? ` (eingetragen von ${esc(name(r.entered_by))})` : ''} · ${esc(dueText(r))}${r.assignee ? ` · ${isParent() ? esc(name(r.assignee)) + ' kümmert sich darum' : 'übernommen von ' + esc(name(r.assignee))}` : ''}</p>
      ${stampLine(r)}
      ${calNote(r)}
      ${(mine || isAdmin()) && r.status === 'uebernommen' && (r.offers || []).length ? `<button class="offerline" data-act="offers"><span>🙋 <b>${r.offers.length === 1 ? esc(name(r.offers[0])) + ' kann' : r.offers.length + ' können'} das auch</b></span><span class="muted">Ansehen ›</span></button>` : ''}
      ${canOffer(r) && (r.offers || []).includes(me.id) ? `<p class="muted" style="margin:0">Du hast angeboten zu helfen. ${esc(name(r.assignee))} entscheidet, ob er oder sie abgibt.</p>` : ''}
      ${r.note ? `<p style="white-space:pre-wrap">${esc(r.note)}</p>` : ''}
      ${audio ? `<div><small class="muted">Sprachnachricht</small><audio controls preload="none" src="${esc(audio)}" style="width:100%"></audio></div>` : ''}
      ${r.status === 'gemeldet' ? `<div class="forbox">${esc(name(r.assignee))} hat die Aufgabe als erledigt gemeldet${r.reported_at ? ' (' + ago(r.reported_at) + ')' : ''}.${canConfirm(r) ? ' Bitte abhaken, wenn alles passt.' : ' Jetzt fehlt nur noch der Haken vom Auftraggeber.'}</div>` : ''}
      ${callTo.length ? `<div class="row">${callTo.map(pid => `<a class="btn sec" href="${esc(telHref(phoneOf(pid)))}">${IC.phone} ${esc(name(pid))} anrufen</a>`).join('')}</div>` : ''}
      ${canThank && !r.thanked_at ? `<button class="btn ok big" data-thanks style="align-self:flex-start">${IC.heart} Danke sagen</button>` : ''}
      ${r.thanked_at && r.assignee ? `<span class="pill heartpill" style="align-self:flex-start">${IC.heart} ${r.assignee === me.id ? 'Dafür hast du ein Dankeschön bekommen' : 'Danke gesagt'} · ${esc(fmtDate(r.thanked_at))}</span>` : ''}
      ${canRemind ? `<button class="btn sec" data-act="remind" style="align-self:flex-start" ${remindedRecently ? 'disabled' : ''}>${IC.bell} ${remindedRecently ? 'Erinnert um ' + fmtTime(r.nudged_at) + ' Uhr' : r.assignee ? esc(name(r.assignee)) + ' erinnern' : 'Helfer erinnern'}</button>` : ''}
      <div class="row">
        ${!isParent() && r.status === 'offen' && (isForMe(r) || r.type === 'notfall') ? `<button class="btn ok" data-act="take">Ich übernehme das</button>` : ''}
        ${canOffer(r) ? `<button class="btn ${(r.offers || []).includes(me.id) ? 'ghost' : 'sec'}" data-act="offer">${(r.offers || []).includes(me.id) ? '✓ Angeboten – zurücknehmen' : '🙋 Ich kann das auch'}</button>` : ''}
        ${mine && r.status === 'uebernommen' ? `<button class="btn ok" data-act="report">${IC.tick} Ich bin fertig</button>` : ''}
        ${mine && r.status === 'uebernommen' && icsOk() ? `<button class="btn sec" data-act="ics">${IC.cal} In meinen Kalender</button>` : ''}
        ${(mine || isAdmin()) && r.status === 'uebernommen' ? `<button class="btn warn" data-act="giveback">Abgeben</button>` : ''}
        ${canConfirm(r) ? `<button class="btn ${r.status === 'gemeldet' ? 'ok' : 'sec'}" data-act="confirm">${IC.tick} ${r.status === 'gemeldet' ? 'Ja, erledigt – abhaken' : 'Ist erledigt – abhaken'}</button>` : ''}
        ${isParent() && r.type === 'einkauf' && ['offen', 'uebernommen'].includes(r.status) ? `<a class="btn sec" href="#/einkauf">Zettel ergänzen</a>` : ''}
        ${canCancel ? `<button class="btn red" data-act="cancel">${isParent() || r.created_by === me.id ? 'Zurückziehen' : 'Absagen'}</button>` : ''}
      </div>
    </div>
    ${r.type === 'einkauf' ? `<div class="card"><div class="row between"><h2>Einkaufszettel</h2><span class="row" style="gap:8px">${!isParent() ? `<span class="pill ${bought === items.length && items.length ? 'ok' : ''}">${bought} von ${items.length} im Wagen</span>` : ''}<button class="btn ghost small" data-act="print">${IC.print} Drucken</button></span></div>
      <div class="list" style="margin-top:12px">${items.map(i => {
        const p = itemProduct(i);
        const canTick = mine && ['uebernommen', 'gemeldet'].includes(r.status);
        return `<button class="buy" ${canTick ? `data-buy="${i.id}"` : 'disabled'} aria-pressed="${i.bought}">${art(p)}
          <span class="grow"><b>${i.qty} × ${esc(p?.name)}</b><br><small class="muted">${esc([p?.size, i.note].filter(Boolean).join(' · '))}</small></span>
          ${canTick || i.bought ? `<span class="tick">${i.bought ? IC.tick : ''}</span>` : ''}</button>`;
      }).join('')}</div>
      ${r.receipt_path && media[r.receipt_path] ? `<div class="receipt"><h3>${IC.receipt} Kassenbon</h3><a href="${esc(media[r.receipt_path])}" target="_blank" rel="noopener"><img src="${esc(media[r.receipt_path])}" alt="Kassenbon" loading="lazy"></a></div>`
        : mine && ['gemeldet', 'erledigt'].includes(r.status) ? `<button class="btn ghost" data-act="bon" style="margin-top:12px">${IC.cam} Kassenbon hinzufügen</button>` : ''}</div>` : ''}
    <div class="card stack"><h2>Nachrichten</h2>
      ${comments.length ? comments.map(c => `<div class="cm ${newSince && c.author !== me.id && c === comments[comments.length - 1] ? 'fresh' : ''}"><small>${esc(name(c.author))} · ${ago(c.created_at)}</small><div style="white-space:pre-wrap">${esc(c.body)}</div>${c.audio_path && media[c.audio_path] ? `<audio controls preload="none" src="${esc(media[c.audio_path])}" style="width:100%;margin-top:6px"></audio>` : ''}</div>`).join('') : '<p class="muted">Noch keine Nachrichten.</p>'}
      <form id="cf" class="row"><input class="in-f grow" id="ct" maxlength="2000" placeholder="${isParent() ? 'Eine Nachricht schreiben' : 'z. B. Bin um 15 Uhr da'}" aria-label="Nachricht"><button class="btn">Senden</button></form>
    </div></div></main>`;
  bindHeader();

  $('#cf').onsubmit = async e => {
    e.preventDefault();
    const v = $('#ct').value.trim(); if (!v) return;
    try { await q(sb.from('comments').insert({ request_id: id, body: v })); route(true); } catch (err) { fail(err); }
  };
  app().onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    try {
      if (b.dataset.buy) {
        const it = items.find(i => i.id === +b.dataset.buy);
        await q(sb.from('shopping_items').update({ bought: !it.bought }).eq('id', it.id));
        return route(true);
      }
      if ('thanks' in b.dataset) return thanksDialog(r);
      const act = b.dataset.act;
      if (act === 'take') {
        const t = await rpc('take_request', { p_id: id }); confetti(); await route(true);
        if (!icsOk()) return toast('Super, danke! Die Aufgabe gehört jetzt dir.');
        const d = dialog(`<form method="dialog"><div class="db center-text"><h2>Super, danke!</h2><p>Die Aufgabe gehört jetzt dir.</p>
          <p class="muted">Soll sie mit Erinnerung in deinen Handy-Kalender?</p></div>
          <div class="df"><button class="btn ghost" value="0">Nein, danke</button><button class="btn" value="1">${IC.cal} In meinen Kalender</button></div></form>`);
        d.addEventListener('close', () => { if (d.returnValue === '1') requestIcsFlow(t || r); });
        return;
      }
      if (act === 'ics') return requestIcsFlow(r);
      if (act === 'offer') {
        const was = (r.offers || []).includes(me.id);
        await rpc('offer_request', { p_id: id });
        toast(was ? 'Angebot zurückgenommen.' : 'Danke! ' + name(r.assignee) + ' bekommt Bescheid und kann dir die Aufgabe geben.');
        return route(true);
      }
      if (act === 'offers') return offersDialog(r);
      if (act === 'remind') { await rpc('remind_request', { p_id: id }); toast(r.assignee ? name(r.assignee) + ' wird erinnert.' : 'Die Helfer werden erinnert.'); return route(true); }
      if (act === 'print') return printShopping(r, items);
      if (act === 'bon') return receiptDialog(r, false);
      if (act === 'report') {
        if (r.type === 'einkauf' && bought < items.length && !(await ask('Nicht alles im Wagen', `${items.length - bought} Artikel sind noch nicht abgehakt. Trotzdem als fertig melden?`, 'Ja, fertig', 'Zurück'))) return;
        if (r.type === 'einkauf' && !r.receipt_path) return receiptDialog(r, true);
        await rpc('report_done', { p_id: id }); confetti(); toast(`Super! ${name(r.created_by)} hakt es noch ab, dann gibt es die Punkte.`); return route(true);
      }
      if (act === 'confirm') {
        if (r.status !== 'gemeldet' && !(await ask('Als erledigt abhaken?', r.assignee ? `${name(r.assignee)} hat noch nicht „fertig“ gemeldet.` : 'Niemand hatte die Aufgabe übernommen.', 'Ja, abhaken', 'Zurück'))) return;
        const done = await rpc('complete_request', { p_id: id }); confetti(); await route(true);
        if (done?.assignee && done.assignee !== me.id) return thanksDialog(done);
        toast('Abgehakt.'); return;
      }
      if (act === 'giveback') {
        const d = dialog(`<form method="dialog"><div class="db"><h2>Aufgabe abgeben?</h2><p class="muted">Sie geht zurück an alle Helfer. Kein Problem, das passiert.</p>
          <label class="f" for="gr">Grund (freiwillig)</label><input class="in-f" id="gr" maxlength="200" placeholder="z. B. Bin krank"></div>
          <div class="df"><button class="btn ghost" value="0">Doch nicht</button><button class="btn warn" value="1">Abgeben</button></div></form>`);
        d.addEventListener('close', async () => {
          if (d.returnValue !== '1') return;
          try { await rpc('give_back_request', { p_id: id, p_reason: d.querySelector('#gr').value }); toast('Abgegeben.'); goBack(); } catch (err) { fail(err); }
        });
        return;
      }
      if (act === 'cancel') {
        if (!(await ask('Anfrage zurückziehen?', 'Dann wird sie nicht mehr erledigt. Ihre Helfer bekommen Bescheid.', 'Ja, zurückziehen', 'Nein, behalten', true))) return;
        await rpc('cancel_request', { p_id: id }); toast('Zurückgezogen.'); goBack(); return;
      }
    } catch (err) { fail(err); }
  };
}

// Kassenbon fotografieren (beim Fertigmelden eines Einkaufs oder später)
function receiptDialog(r, thenReport) {
  const d = dialog(`<form method="dialog"><div class="db"><h2>${IC.receipt} Kassenbon fotografieren</h2>
    <p class="muted">Dann sehen ${esc(name(r.created_by))} und die Familie, was der Einkauf gekostet hat.</p>
    <label class="btn sec wide filebtn">${IC.cam} Foto aufnehmen oder auswählen<input id="bf" type="file" accept="image/*" capture="environment" hidden></label>
    <img id="bpv" alt="" style="display:none;width:100%;border-radius:14px;margin-top:10px"></div>
    <div class="df">${thenReport ? `<button class="btn ghost" value="2" formnovalidate>Ohne Bon fertig</button>` : `<button class="btn ghost" value="0" formnovalidate>Abbrechen</button>`}<button class="btn ok" value="1">${thenReport ? 'Mit Bon fertig melden' : 'Speichern'}</button></div></form>`);
  let blob = null;
  d.querySelector('#bf').onchange = async ev => {
    const f = ev.target.files[0]; if (!f) return;
    try { blob = await shrinkImage(f, 2000); const pv = d.querySelector('#bpv'); pv.src = URL.createObjectURL(blob); pv.style.display = ''; } catch (err) { fail(err); }
  };
  d.querySelector('form').addEventListener('submit', async ev => {
    const v = ev.submitter?.value;
    if (v === '0') return;
    ev.preventDefault();
    if (v === '1' && !blob) return toast('Bitte erst den Kassenbon fotografieren.', true);
    ev.submitter.disabled = true;
    try {
      if (blob) await rpc('set_receipt', { p_id: r.id, p_path: await uploadFile(`bon/${me.id}/${rid()}.jpg`, blob, 'image/jpeg') });
      if (thenReport) { await rpc('report_done', { p_id: r.id }); confetti(); toast(`Super! ${name(r.created_by)} hakt es noch ab, dann gibt es die Punkte.`); }
      else toast('Kassenbon gespeichert.');
      d.close(); route(true);
    } catch (err) { fail(err); ev.submitter.disabled = false; }
  });
}

/* ---------- Helfer ---------- */
let takenOpen = false;
// Version 1.2: "Mir geht es gut" – eine schmale Zeile je Oma/Opa mit eingeschaltetem Check-in (ausblendbar bis morgen)
const CK_KEY = 'butler-ck-hidden';
async function checkinLines() {
  let rows = [];
  try { rows = await rpc('checkins_today') || []; } catch { return ''; }
  const hid = store.get(CK_KEY, {}), today = todayKey();
  const nowHM = new Date().toLocaleTimeString('de-DE', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
  return rows.filter(r => hid[r.profile_id] !== today).map(r => {
    const n = esc(name(r.profile_id));
    const late = !r.done_at && nowHM >= r.until;
    const t = r.done_at ? `<b>${n}</b> geht es gut <small>heute um ${new Date(r.done_at).toLocaleTimeString('de-DE', { timeZone: TZ, hour: '2-digit', minute: '2-digit' })} Uhr gemeldet</small>`
      : `<b>${n}</b> hat sich heute noch nicht gemeldet <small>${late ? 'Vielleicht kurz anrufen?' : 'Check-in bis ' + esc(r.until) + ' Uhr'}</small>`;
    return `<div class="ckline ${r.done_at ? 'ok' : late ? 'late' : ''}"><span class="e">${r.done_at ? '💚' : late ? '⚠️' : '⏳'}</span><span class="t">${t}</span><button class="xbtn" data-ckhide="${r.profile_id}" aria-label="Ausblenden bis morgen">×</button></div>`;
  }).join('');
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-ckhide]'); if (!b) return;
  const h = store.get(CK_KEY, {}); h[b.dataset.ckhide] = todayKey(); store.set(CK_KEY, h);
  b.closest('.ckline')?.remove();
});
async function renderHelper(tab) {
  const rows = await q(sb.from('requests').select('*').in('status', ['offen', 'uebernommen', 'gemeldet']).order('created_at', { ascending: true }));
  const urgent = r => (r.type === 'notfall' ? 0 : 1);
  const open = rows.filter(r => r.status === 'offen' && (r.type === 'notfall' || isForMe(r))).sort((a, b) => urgent(a) - urgent(b));
  const mine = rows.filter(r => ['uebernommen', 'gemeldet'].includes(r.status) && r.assignee === me.id).sort((a, b) => urgent(a) - urgent(b) || (a.status === 'gemeldet') - (b.status === 'gemeldet'));
  const toConfirm = rows.filter(r => r.status === 'gemeldet' && canConfirm(r) && (isAdmin() || r.created_by === me.id || r.entered_by === me.id));
  const taken = rows.filter(canOffer);
  const list = tab === 'meine' ? mine : open;
  const appts = tab === 'offen' && apptsVisible() ? await upcomingAppointments(5, 7) : [];
  const shopIds = list.filter(r => r.type === 'einkauf').map(r => r.id);
  const items = shopIds.length ? await q(sb.from('shopping_items').select('*').in('request_id', shopIds)) : [];
  const thumbs = r => {
    const its = items.filter(i => i.request_id === r.id);
    if (!its.length) return '';
    return `<div class="thumbs">${its.slice(0, 8).map(i => art(itemProduct(i))).join('')}${its.length > 8 ? `<span class="pill">+${its.length - 8}</span>` : ''}</div>`;
  };
  const firstName = me.display_name.split(' ')[0];
  const hearts = tab === 'offen' ? await heartCount().catch(() => ({ total: 0 })) : { total: 0 };
  const invs = tab === 'offen' && tileOf('einladung')?.active ? (await upcomingInvites().catch(() => [])).filter(inviteForMe) : [];
  const cks = tab === 'offen' ? await checkinLines() : '';
  const busy = mine.filter(r => r.status === 'uebernommen').length;
  app().innerHTML = header(APPN) + `<main class="wrap">
    <div class="hello"><span class="fig" style="width:72px;height:72px">${BUTLER}</span><div><h1>${tab === 'meine' ? 'Deine Aufgaben' : `Hallo ${esc(firstName)}!`}</h1>
    <p class="muted">${tab === 'meine' ? (mine.length ? 'Das hast du übernommen. Wenn du fertig bist, tippe auf „Ich bin fertig“. Abhaken macht der Auftraggeber.' : '') : open.length ? `${open.length} ${open.length === 1 ? 'Aufgabe wartet' : 'Aufgaben warten'} auf jemanden.` : 'Gerade ist alles versorgt.'}</p></div></div>
    ${tab === 'offen' ? installHint() + cks + helperInvites(invs) + (hearts.total && gv('danke') && hearts.total > store.get('butler-thanks-hidden', -1) ? `<div class="heartline hasx"><a href="#/rangliste">${IC.heart}<span><b>${hearts.month}</b> ${hearts.month === 1 ? 'Dankeschön' : 'Dankeschöns'} diesen Monat <span class="muted">· insgesamt ${hearts.total}</span></span><span class="go">›</span></a><button class="btn ghost small" data-hidethanks="${hearts.total}">Ausblenden</button></div>` : '') : ''}
    ${tab === 'offen' && parentsList().length ? `<div class="actrow">${restricted() ? '' : `<a class="btn sec" href="#/auftrag">${IC.phone} Für ${parentsList().map(p => esc(name(p.id))).join(' / ')} eintragen</a>`}<a class="sym" href="#/fotos" aria-label="Foto teilen">${IC.cam}<span>Foto</span></a>${setting('stories_on') ? `<a class="sym" href="#/geschichten" aria-label="Geschichten sammeln">${IC.book}<span>Geschichten</span></a>` : ''}</div>` : ''}
    ${toConfirm.length && tab === 'offen' ? `<h2 style="margin:0 0 12px">Bitte abhaken</h2><div class="list" style="margin-bottom:22px">${toConfirm.map(r => reqCard(r, { from: true })).join('')}</div>` : ''}
    ${!me.has_license && tab !== 'meine' && open.some(r => r.needs_license) ? `<p class="muted">Fahrdienste kann nur übernehmen, wer einen Führerschein hat.</p>` : ''}
    <div class="list">${list.length ? list.map(r => reqCard(r, { from: true, thumbs: thumbs(r) })).join('') :
      `<div class="card empty"><span class="fig">${BUTLER}</span>${tab === 'meine' ? 'Du hast gerade nichts übernommen. Schau unter „Offen“.' : 'Alles erledigt. Danke!'}</div>`}</div>
    ${tab === 'offen' && taken.length ? `<details class="taken" ${takenOpen ? 'open' : ''}><summary>🙋 Schon vergeben (${taken.length}) <small class="muted">– du kannst trotzdem anbieten</small></summary>
      <div class="list" style="margin-top:12px">${taken.map(r => reqCard(r, { from: true })).join('')}</div></details>` : ''}
    ${tab === 'offen' ? helperInvitesLater(invs) : ''}
    ${tab === 'offen' && apptsVisible() ? `<div class="row between" style="margin:28px 0 12px"><h2>Termine diese Woche</h2><a class="btn ghost small" href="#/termine">Alle Termine</a></div>
      <div class="list">${appts.length ? appts.map(apptCard).join('') : '<div class="card empty">Keine Termine in den nächsten 7 Tagen.</div>'}</div>` : ''}
  </main>` + tabs(tab, { offen: open.length + toConfirm.length + invs.filter(i => !i.replies.some(r => r.profile_id === me.id)).length, meine: busy });
  bindHeader();
  app().onclick = null;
  const det = $('details.taken'); if (det) det.ontoggle = () => { takenOpen = det.open; };
  bindInviteButtons(invs);
}

/* Auftrag im Namen von Oma/Opa (z. B. nach einem Anruf) */
async function renderOrder(forId) {
  if (isParent()) { location.hash = '#/'; return; }
  const ps = parentsList();
  const cur = ps.find(p => p.id === forId) || (ps.length === 1 ? ps[0] : null);
  const T = cache.tiles.filter(t => t.active && ['anfrage', 'einkauf', 'termine', 'einladung'].includes(t.kind));
  app().innerHTML = header('Für Oma und Opa eintragen', '#/') + `<main class="wrap" style="max-width:900px"><div class="stack">
    <p class="muted">Wenn Oma oder Opa anrufen, trägst du die Aufgabe hier für sie ein. Sie läuft dann genau so, als hätten sie sie selbst geschickt. Abhaken können danach sie, du und der Admin.</p>
    ${ps.length ? `<label class="f">Für wen?</label><div class="chips">${ps.map(p => `<a class="chip" data-keep href="#/auftrag/${p.id}" aria-pressed="${cur?.id === p.id}">${esc(name(p.id))}</a>`).join('')}</div>` : '<div class="card empty">Es gibt noch keine Benutzer mit der Rolle Oma/Opa.</div>'}
    ${cur ? `<h2 style="margin-top:22px">Was braucht ${esc(name(cur.id))}?</h2><div class="tiles">${T.map(t => tileLink(t, cur.id)).join('')}</div>` : ''}
  </div></main>` + tabs('offen');
  bindHeader();
}

/* Rangliste und Punkte */
function level(p) {
  const lv = [[0, 'Lehrling'], [100, 'Page'], [250, 'Kammerdiener'], [500, 'Hausmeister'], [1000, 'Oberbutler'], [2000, 'Legende']];
  let i = lv.findLastIndex(l => p >= l[0]);
  const next = lv[i + 1];
  return { name: lv[i][1], next: next?.[1], need: next ? next[0] - p : 0, pct: next ? Math.round((p - lv[i][0]) / (next[0] - lv[i][0]) * 100) : 100 };
}
let rankMonth = null;
const monthKey = d => dayKey(d).slice(0, 7) + '-01';
const monthName = k => new Date(k + 'T12:00').toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
function lastMonths(n) {
  const out = [], d = new Date(todayKey().slice(0, 7) + '-15T12:00');
  for (let i = 0; i < n; i++) { out.push(dayKey(d).slice(0, 7) + '-01'); d.setMonth(d.getMonth() - 1); }
  return out;
}
// Abzeichen mit Stufen (Bronze, Silber, Gold). „need“: nur sichtbar, wenn die passende Kachel/Funktion an ist – schon verdiente bleiben immer sichtbar.
const tileOn = k => (cache.tiles || []).some(t => t.active && (t.key === k || t.kind === k));
const BADGES = [
  ['erste', 'Erste Hilfe', s => s.done, [1], IC.heart, () => true, 'Aufgabe erledigt'],
  ['einkauf', 'Einkaufsheld', s => s.types.einkauf || 0, [10, 25, 50], IC.einkauf, () => tileOn('einkauf'), 'Einkäufe'],
  ['fahrt', 'Chauffeur', s => s.types.fahrt || 0, [5, 15, 30], IC.fahrt, () => tileOn('fahrt') && me.has_license, 'Fahrten'],
  ['technik', 'Technik-Profi', s => s.types.technik || 0, [5, 15, 30], IC.technik, () => tileOn('technik'), 'Technik-Aufgaben'],
  ['defekt', 'Handwerker', s => s.types.defekt || 0, [5, 15, 30], IC.defekt, () => tileOn('defekt'), 'Reparaturen'],
  ['spring', 'Einspringer', s => s.jumps, [1, 5, 15], IC.repeat, () => true, 'Mal eingesprungen'],
  ['notfall', 'Retter', s => s.types.notfall || 0, [1, 3, 5], IC.notfall, () => tileOn('notfall'), 'Notfälle übernommen'],
  ['foto', 'Fotograf', s => s.photos, [5, 20, 50], IC.cam, () => tileOn('fotos'), 'Fotos geteilt'],
  ['sammler', 'Sammler', s => s.cards, [6, 12, 24], IC.star, () => setting('cards_on'), 'verschiedene Karten'],
  ['herz', 'Herzensmensch', s => s.hearts, [3, 10, 25], IC.heart, () => true, 'Dankeschöns erhalten'],
  ['treu', 'Treue Seele', s => s.done, [25, 50, 100], IC.gift, () => true, 'Aufgaben erledigt']
];
const TIER = ['Bronze', 'Silber', 'Gold'];
const curSeason = () => { const m = +todayKey().slice(5, 7); return m === 12 || m <= 2 ? 'winter' : m <= 5 ? 'fruehling' : m <= 8 ? 'sommer' : 'herbst'; };
function badgeHtml([k, n, val, steps, ic, need, unit], st) {
  const v = val(st), got = steps.filter(x => v >= x).length;
  if (!got && !need()) return '';
  const single = steps.length === 1;
  const next = steps[got];
  const prev = got ? steps[got - 1] : 0;
  const pct = next ? Math.round((v - prev) / (next - prev) * 100) : 100;
  const tier = got ? (single ? '' : TIER[got - 1]) : '';
  return `<div class="badge ${got ? 't' + (single ? 3 : got) : 'off'}" title="${esc(n)}"><span>${ic}</span><b>${esc(n)}</b>
    ${tier ? `<em class="tier">${tier}</em>` : ''}<small>${v} ${esc(unit)}</small>
    ${next ? `<div class="track"><i style="width:${Math.max(4, pct)}%"></i></div><small>noch ${next - v} bis ${single ? 'zum Abzeichen' : TIER[got]}</small>` : `<small>${single ? '' : 'Höchste Stufe!'}</small>`}</div>`;
}
// Herzen: wie oft sich jemand bei dieser Person bedankt hat (Monat und gesamt)
async function heartCount(pid = me.id) {
  const rows = await q(sb.from('requests').select('thanked_at').eq('assignee', pid).not('thanked_at', 'is', null));
  const m = todayKey().slice(0, 7);
  return { total: rows.length, month: rows.filter(r => dayKey(r.thanked_at).slice(0, 7) === m).length };
}
const heartLine = h => h.total ? `<div class="hearts">${IC.heart}<span><b>${h.month}</b> ${h.month === 1 ? 'Dankeschön' : 'Dankeschöns'} in diesem Monat erhalten <small class="muted">· insgesamt ${h.total}</small></span></div>` : '';
// Darf ich diese Belohnung einlösen? (Gruppe, ab 18)
function rewardOk(w, myGroups) {
  if ((w.target_groups || []).length && !w.target_groups.some(g => myGroups.includes(g))) return false;
  if (w.adult_only && !(me.birth_year && new Date().getFullYear() - me.birth_year >= 18)) return false;
  return true;
}
function cardZoom(c, count) {
  const d = dialog(`<div class="zoomwrap" role="button" aria-label="Schließen"><div class="cd zoomcard">${cardArt(c)}</div>
    <p class="zoomtxt"><b>${esc(c[1])}</b>${c[4] ? ` · ${esc(SEASONS.find(x => x[0] === c[4])?.[1] || '')}-Serie` : c[0] === 'gold' ? ' · sehr selten' : ''}${count > 1 ? ` · ${count}× gesammelt` : ''}</p></div>`);
  d.classList.add('zoomd');
  d.addEventListener('click', () => d.close());
}
async function renderRanking() {
  const cur = monthKey(Date.now());
  const histOk = isAdmin() || setting('ranking_history');
  if (!rankMonth || (!histOk && rankMonth !== cur)) rankMonth = cur;
  const [rows, log, balance, rewards, claims, drops, done, photos, myG] = await Promise.all([
    rpc('ranking', { p_month: rankMonth }),
    q(sb.from('points_log').select('points,reason').eq('profile_id', me.id)),
    rpc('my_balance'),
    setting('rewards_on') ? q(sb.from('rewards').select('*').eq('active', true).order('points')) : [],
    setting('rewards_on') ? q(sb.from('reward_claims').select('*').eq('profile_id', me.id).order('created_at', { ascending: false }).limit(10)) : [],
    q(sb.from('card_drops').select('*').eq('profile_id', me.id).order('created_at')),
    q(sb.from('requests').select('type,done_at,thanked_at').eq('assignee', me.id).eq('status', 'erledigt')),
    q(sb.from('photos').select('id').eq('created_by', me.id)),
    q(sb.from('profile_groups').select('group_id').eq('profile_id', me.id))]);
  const rewardsMine = rewards.filter(w => rewardOk(w, myG.map(g => g.group_id)));
  const mKey = todayKey().slice(0, 7);
  const hearts = { total: done.filter(r => r.thanked_at).length, month: done.filter(r => r.thanked_at && dayKey(r.thanked_at).slice(0, 7) === mKey).length };
  // Stempelkarte: ein Stempel für jeden Monat mit genug erledigten Aufgaben
  const goal = Math.max(1, +setting('monthly_goal', 3) || 3), year = todayKey().slice(0, 4);
  const perMonth = Array.from({ length: 12 }, (_, i) => done.filter(r => r.done_at && dayKey(r.done_at).slice(0, 7) === `${year}-${String(i + 1).padStart(2, '0')}`).length);
  const curM = +todayKey().slice(5, 7) - 1;
  const life = log.reduce((a, l) => a + l.points, 0);
  const L = level(life);
  const monthPts = +(rows.find(r => r.profile_id === me.id)?.points || 0);
  const groupsN = [...new Set(rows.map(r => r.group_name))];
  const own = [...new Set(drops.map(d => d.card))];
  const st = { done: done.length, types: done.reduce((a, r) => (a[r.type] = (a[r.type] || 0) + 1, a), {}), jumps: log.filter(l => /Einspring/.test(l.reason)).length, photos: photos.length, cards: own.length, hearts: hearts.total };
  const pending = claims.filter(c => c.status === 'angefragt');
  app().innerHTML = header('Punkte') + `<main class="wrap" style="max-width:760px"><div class="stack">
    ${gv('punkte') ? `<div class="score"><span class="fig" style="width:72px;height:72px;flex:none">${BUTLER}</span><div class="grow">
      <div class="num">${monthPts}</div><div>Punkte im ${esc(monthName(rankMonth).split(' ')[0])} · Rang <b>${L.name}</b></div>
      <div class="lvl"><i style="width:${L.pct}%"></i></div>
      <small>Insgesamt ${life} Punkte · ${L.next ? `noch ${L.need} bis ${L.next}` : 'höchster Rang!'}</small></div></div>
    <p class="muted">Punkte gibt es, wenn der Auftraggeber die Aufgabe abgehakt hat. Wer einspringt, wenn jemand abgeben musste oder eine Aufgabe lange wartet, bekommt 10 Punkte extra. Die Rangliste beginnt jeden Monat neu.</p>` : ''}
    ${gv('rang') ? `${histOk ? `<div class="chips">${lastMonths(6).map(m => `<button class="chip" data-month="${m}" aria-pressed="${m === rankMonth}">${esc(m === cur ? 'Dieser Monat' : monthName(m))}</button>`).join('')}</div>` : ''}
    ${groupsN.length ? groupsN.map(g => {
      const rs = rows.filter(r => r.group_name === g);
      return `<div class="card"><h2>Familie ${esc(g)}</h2>${rs.map((r, i) => `<div class="rank ${r.profile_id === me.id ? 'me' : ''}"><span class="pos ${i === 0 && +r.points > 0 ? 'g1' : ''}">${i + 1}</span>
        <span class="grow"><b>${esc(r.display_name)}</b><br><small class="muted">${r.done} erledigt</small></span><b>${r.points}</b></div>`).join('')}</div>`;
    }).join('') : `<div class="card empty">Du bist noch keiner Familie zugeordnet. Das macht der Admin.</div>`}` : ''}
    ${gv('danke') ? heartLine(hearts) : ''}
    ${gv('stempel') ? `<div class="card stack"><div class="row between"><h2>Stempelkarte ${year}</h2><span class="pill ${perMonth[curM] >= goal ? 'ok' : ''}">${perMonth[curM] >= goal ? 'Diesen Monat geschafft!' : `Diesen Monat ${perMonth[curM]} von ${goal}`}</span></div>
      <div class="stamps">${perMonth.map((n, i) => `<div class="stamp ${n >= goal ? 'on' : ''} ${i === curM ? 'cur' : ''}"><span>${n >= goal ? IC.star : i <= curM ? n : ''}</span><small>${new Date(2026, i, 15).toLocaleDateString('de-DE', { month: 'short' }).replace('.', '')}</small></div>`).join('')}</div>
      <p class="muted">Jeden Monat mit mindestens ${goal} erledigten Aufgaben gibt es einen Stempel.</p></div>` : ''}
    ${gv('belohn') && setting('rewards_on') && (rewardsMine.length || pending.length) ? `<div class="card stack"><div class="row between"><h2>Belohnungen</h2><span class="pill gold">${balance} Punkte frei</span></div>
      <p class="muted">Die Belohnungen legen Oma und Opa fest. Beim Einlösen werden die Punkte abgezogen, die Rangliste bleibt gleich.</p>
      ${rewardsMine.map(w => `<div class="reward"><div class="grow"><b>${esc(w.title)}</b><br><small class="muted">${w.points} Punkte</small>
        <div class="track"><i style="width:${Math.min(100, Math.round(balance / w.points * 100))}%"></i></div></div>
        <button class="btn small ${balance >= w.points ? 'ok' : 'ghost'}" data-claim="${w.id}" ${balance >= w.points ? '' : 'disabled'}>Einlösen</button></div>`).join('')}
      ${pending.map(c => `<p class="pill warn">Angefragt: ${esc(c.title)}</p>`).join('')}</div>` : ''}
    ${gv('karten') && setting('cards_on') ? `<div class="card stack"><div class="row between"><h2>Sammelalbum</h2><span class="pill">${own.length} von ${CARDS.length}</span></div>
      ${[['', 'Grundserie'], ...SEASONS].map(([sk, sl]) => {
        const cs = CARDS.filter(c => (c[4] || '') === sk), nowS = sk && sk === curSeason();
        return `<h3 class="albumh">${esc(sl)}${sk ? ` <small class="muted">${cs.filter(c => own.includes(c[0])).length} von ${cs.length}${nowS ? ' · gibt es gerade' : ''}</small>` : ''}</h3>
        <div class="album">${cs.map(c => { const n = drops.filter(d => d.card === c[0]).length; return n ? `<button class="cd" data-card="${c[0]}" aria-label="${esc(c[1])} groß ansehen">${cardArt(c)}${n > 1 ? `<span class="pill">${n}×</span>` : ''}</button>` : `<div class="cd off"><span>?</span></div>`; }).join('')}</div>`;
      }).join('')}
      <p class="muted">Jede abgehakte Aufgabe mit Punkten bringt eine Karte. Jede Jahreszeit hat eine eigene Serie, die es nur in diesen drei Monaten gibt. Der Goldene Butler ist selten. Tippe auf eine Karte, um sie groß zu sehen.</p></div>` : ''}
    ${gv('abz') ? `<div class="card stack"><h2>Abzeichen</h2><p class="muted">Jedes Abzeichen hat drei Stufen: Bronze, Silber und Gold.</p><div class="badges">${BADGES.map(b => badgeHtml(b, st)).join('')}</div></div>` : ''}
  </div></main>` + tabs('rangliste');
  bindHeader();
  const fresh = drops.filter(d => !d.seen);
  if (fresh.length) {
    const c = CARDS.find(x => x[0] === fresh[fresh.length - 1].card);
    rpc('cards_seen').catch(() => { });
    if (c) { confetti(); dialog(`<form method="dialog"><div class="db center-text"><h2>${fresh.length > 1 ? fresh.length + ' neue Sammelkarten!' : 'Neue Sammelkarte!'}</h2><div class="cd big">${cardArt(c)}</div></div><div class="df"><button class="btn wide">In mein Album</button></div></form>`); }
  }
  app().onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    try {
      if (b.dataset.month) { rankMonth = b.dataset.month; return route(true); }
      if (b.dataset.card) { const c = CARDS.find(x => x[0] === b.dataset.card); return cardZoom(c, drops.filter(d => d.card === c[0]).length); }
      if (b.dataset.claim) {
        const w = rewardsMine.find(x => x.id === +b.dataset.claim);
        if (!(await ask(w.title + ' einlösen?', `Dafür werden ${w.points} Punkte abgezogen. Oma und Opa bekommen Bescheid.`, 'Einlösen', 'Abbrechen'))) return;
        await rpc('claim_reward', { p_reward: w.id }); confetti(); toast('Angefragt! Oma und Opa melden sich.'); return route(true);
      }
    } catch (err) { fail(err); }
  };
}

/* ---------- Profil, Push, Gerät ---------- */
async function renderProfile() {
  const [pushState, hearts] = await Promise.all([pushStatus(), isParent() ? { total: 0 } : heartCount().catch(() => ({ total: 0 }))]);
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  app().innerHTML = header(isParent() ? 'Einstellungen' : 'Ich', isParent() ? '#/' : '') + `<main class="wrap" style="max-width:720px"><div class="stack">
    <div class="card row">${avatar(me.id, 64)}<div style="flex:1 1 170px"><h2>${esc(me.display_name)}</h2><p class="muted">Angemeldet als „${esc(me.username)}“ · ${me.role === 'eltern' ? 'Oma/Opa' : me.role === 'admin' ? 'Admin' : 'Helfer'}${me.has_license ? ' · Führerschein' : ''}</p></div>
      <label class="btn ghost small filebtn">${IC.cam} ${me.avatar ? 'Foto ändern' : 'Mein Foto'}<input type="file" accept="image/*" data-avatar hidden></label></div>
    ${heartLine(hearts)}
    <div class="card stack"><h2>Schriftgröße</h2>
      <p class="muted">Gilt nur auf diesem Gerät.</p>
      <div class="chips" data-group="font">${['Normal', 'Groß', 'Sehr groß'].map((l, i) => `<button type="button" class="chip" data-v="${i}" aria-pressed="${i === store.get(FONT_KEY, 0)}">${l}</button>`).join('')}</div></div>
    <div class="card stack"><h2>${esc(APPN)} auf den Startbildschirm</h2>
      <p class="muted">${isStandalone() ? 'Die App liegt auf diesem Gerät schon auf dem Startbildschirm.' : 'Dann öffnet sich die App mit eigenem Symbol.'}</p>
      ${isStandalone() ? '' : `<button class="btn sec" data-act="install" style="align-self:flex-start">${IC.home} So geht es</button>`}</div>
    <div class="card stack"><h2>Benachrichtigungen</h2>
      ${ios && !standalone ? `<p>Auf iPhone und iPad gehen Benachrichtigungen nur, wenn die App auf dem Home-Bildschirm liegt: unten auf <b>Teilen</b> tippen, dann <b>Zum Home-Bildschirm</b>. Danach die App von dort öffnen.</p>` : ''}
      <p>${pushState === 'on' ? 'Dieses Gerät bekommt Benachrichtigungen.' : pushState === 'denied' ? 'Benachrichtigungen sind in den Geräte-Einstellungen blockiert.' : pushState === 'unsupported' ? 'Dieses Gerät oder dieser Browser kann keine Benachrichtigungen empfangen.' : pushState === 'nokey' ? 'Benachrichtigungen sind noch nicht eingerichtet (Admin: Verwalten → Benachrichtigungen).' : 'Dieses Gerät bekommt noch keine Benachrichtigungen.'}</p>
      ${pushState === 'off' ? `<button class="btn" data-act="push-on">${IC.bell} Benachrichtigungen einschalten</button>` : ''}
      ${pushState === 'on' ? `<div class="row"><button class="btn sec" data-act="push-test">Test schicken</button><button class="btn ghost" data-act="push-off">Ausschalten</button></div>` : ''}
    </div>
    <div class="card stack"><h2>Ton bei neuen Meldungen</h2>
      <p class="muted">Gilt nur auf diesem Gerät und nur, solange die App geöffnet ist. Benachrichtigungen bei geschlossener App benutzen immer den Ton des Handys (einstellbar in den Handy-Einstellungen).</p>
      <div class="chips" data-group="snd">${Object.entries(SOUNDS).map(([k, [l]]) => `<button type="button" class="chip" data-v="${k}" aria-pressed="${k === soundChoice()}">${l}</button>`).join('')}</div>
      <button class="btn ghost small" data-act="snd-test" style="align-self:flex-start">${IC.sound} Probehören</button></div>
    ${isParent() && setting('rewards_on') ? `<div class="card stack"><h2>Belohnungen für die Enkel</h2><p class="muted">Hier legen Sie fest, was es für gesammelte Punkte gibt, zum Beispiel einen Pfannkuchen-Abend.</p><a class="btn sec" href="#/belohnungen">${IC.gift} Belohnungen einstellen</a></div>` : ''}
    <div class="card stack"><h2>Dieses Gerät</h2>
      <p class="muted">Angemeldet: ${accounts().map(a => esc(a.username) + (accounts().some(b => b.code !== a.code) ? ' (' + esc(a.famName || a.code) + ')' : '')).join(', ')}</p>
      <div class="row"><a class="btn sec" href="#/login/weitere">Weitere Person anmelden</a>${accounts().length > 1 ? `<a class="btn sec" href="#/wer">Person wechseln</a>` : ''}
      <button class="btn ghost" data-act="logout">${esc(me.display_name)} abmelden</button></div></div>
    ${isParent() ? '' : `<div class="card stack" id="myfams"><h2>Meine Familien</h2><p class="muted">Wird geladen …</p></div>`}
    <div class="card stack" id="mycons"><h2>Datenschutz</h2><p class="muted">Wird geladen …</p></div>
    <p class="muted" style="text-align:center">${esc(APPN)} · Version ${APP_VERSION}<br><small>${esc(brand.start_text || DEF_START)}</small></p>
  </div></main>` + (isParent() ? '' : tabs('profil'));
  if (!isParent()) famCard($('#myfams'));
  consentCard($('#mycons'));
  bindHeader();
  const av = $('[data-avatar]');
  av.onchange = async () => {
    const f = av.files[0]; if (!f) return;
    try {
      const url = await blobToDataURL(await shrinkImage(f, 240));
      await q(sb.from('profiles').update({ avatar: url }).eq('id', me.id));
      me.avatar = url; cache.people = null; toast('Foto gespeichert.'); route(true);
    } catch (err) { fail(err); }
  };
  app().onclick = async e => {
    const fc = e.target.closest('[data-group=font] .chip');
    if (fc) { store.set(FONT_KEY, +fc.dataset.v); applyFont(); fc.parentElement.querySelectorAll('.chip').forEach(x => x.setAttribute('aria-pressed', x === fc)); return; }
    const c = e.target.closest('[data-group=snd] .chip');
    if (c) { store.set(SOUND_KEY, c.dataset.v); c.parentElement.querySelectorAll('.chip').forEach(x => x.setAttribute('aria-pressed', x === c)); playSound(c.dataset.v); return; }
    const b = e.target.closest('[data-act]'); if (!b) return;
    try {
      if (b.dataset.act === 'snd-test') return playSound(soundChoice(), true);
      if (b.dataset.act === 'logout') return logout();
      if (b.dataset.act === 'install') return installDialog();
      if (b.dataset.act === 'push-on') { await subscribePush(); toast('Eingeschaltet.'); return route(true); }
      if (b.dataset.act === 'push-off') { await unsubscribePush(); toast('Ausgeschaltet.'); return route(true); }
      if (b.dataset.act === 'push-test') {
        const reg = await navigator.serviceWorker.ready;
        await reg.showNotification(APPN, { body: 'So sieht eine Benachrichtigung aus.', icon: 'icon-192.png' });
      }
    } catch (err) { fail(err); }
  };
}

let vapidCache = '';
async function vapidKey() {
  vapidCache = (await rpc('vapid_key')) || '';
  return vapidCache;
}
async function pushStatus() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (!(await vapidKey())) return 'nokey';
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return 'off';
  const rows = await q(sb.from('push_subscriptions').select('id').eq('endpoint', sub.endpoint).eq('profile_id', me.id));
  return rows.length ? 'on' : 'off';
}
function b64ToBytes(s) {
  const pad = '='.repeat((4 - s.length % 4) % 4);
  const b = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(b, c => c.charCodeAt(0));
}
async function subscribePush() {
  // iPhone/iPad: Die Erlaubnis-Frage muss sofort beim Tippen kommen, noch vor jeder Netzwerkanfrage.
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Benachrichtigungen wurden nicht erlaubt. Bitte in den Einstellungen des Geräts erlauben.');
  const key = vapidCache || await vapidKey();
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
  const j = sub.toJSON();
  await q(sb.from('push_subscriptions').upsert({ profile_id: me.id, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, device: navigator.userAgent.slice(0, 200) }, { onConflict: 'profile_id,endpoint' }));
}
async function unsubscribePush() {
  if (!('serviceWorker' in navigator)) return;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return;
  await q(sb.from('push_subscriptions').delete().eq('endpoint', sub.endpoint).eq('profile_id', me.id));
  // nur ganz abmelden, wenn sonst niemand auf diesem Gerät das Abo nutzt
  if (accounts().length <= 1) await sub.unsubscribe();
}

/* ---------- Verwalten (Admin) ---------- */
async function renderAdmin(section) {
  if (!isAdmin()) { location.hash = '#/'; return; }
  if (section === 'benutzer') return adminUsers();
  if (section === 'produkte') return adminProducts();
  if (section === 'push') return adminPush();
  if (section === 'aufgaben') return adminRequests();
  if (section === 'medikamente') return adminMeds();
  if (section === 'kacheln') return adminTiles();
  if (section === 'statistik') return adminStats();
  if (section === 'spiel') return adminGame();
  if (section === 'abfall') return adminWaste();
  if (section === 'wiederkehrend') return adminRecurring();
  if (section === 'ha') return adminHA();
  if (section === 'bilder') return adminImages();
  if (section === 'funktionen') return adminFeatures();
  if (section === 'reset') return adminReset();
  if (section === 'namen') return adminNames();
  if (section === 'texte') return adminTexts();
  if (section === 'alarm') return adminAlarm();
  if (section === 'versionen') return adminVersions();
  if (section === 'sicherheit') return adminSecurity();
  app().innerHTML = header('Verwalten') + `<main class="wrap" style="max-width:900px">
    <div class="asearch">${IC.search}<input class="in-f" id="asq" type="search" placeholder="Suchen, z. B. Radio, Notfall, Stempel" autocomplete="off"></div>
    <p class="muted" id="asnone" hidden>Nichts gefunden.</p>
    <div class="tiles" id="amain">
    <a class="tile" href="#/admin/benutzer"><span class="ic">${IC.besuch}</span><b>Benutzer und Familien</b><span>Einladen, Passwort, Führerschein, Gruppen</span></a>
    <a class="tile" href="#/admin/kacheln"><span class="ic">${IC.grid}</span><b>Kacheln und Felder</b><span>Was Oma und Opa sehen, Führerschein, Punkte</span></a>
    <a class="tile" href="#/admin/statistik"><span class="ic">${IC.chart}</span><b>Statistik</b><span>Wer hat was erledigt, pro Monat</span></a>
    <a class="tile" href="#/admin/spiel"><span class="ic">${IC.gift}</span><b>Punkte und Belohnungen</b><span>Rangliste, Sammelkarten, Belohnungen</span></a>
    <a class="tile" href="#/admin/wiederkehrend"><span class="ic">${IC.repeat}</span><b>Wiederkehrende Aufgaben</b><span>z. B. Rasen mähen alle 2 Wochen</span></a>
    <a class="tile" href="#/admin/abfall"><span class="ic">${IC.trash}</span><b>Abfallkalender</b><span>Abholtage und Erinnerung</span></a>
    <a class="tile" href="#/nummern"><span class="ic">${IC.phone}</span><b>Wichtige Nummern</b><span>Für Oma und Opa zum Antippen</span></a>
    <a class="tile" href="#/dokumente"><span class="ic">${IC.doc}</span><b>Dokumente</b><span>Unterlagen hochladen</span></a>
    <a class="tile" href="#/fotos"><span class="ic">${IC.cam}</span><b>Fotowand</b><span>Bilder für Oma und Opa</span></a>
    <a class="tile" href="#/admin/produkte"><span class="ic">${IC.einkauf}</span><b>Produkte und Fotos</b><span>Fotos aus Open Food Facts, neue Produkte</span></a>
    <a class="tile" href="#/admin/aufgaben"><span class="ic">${IC.doc}</span><b>Alle Aufgaben</b><span>Auch erledigte und zurückgezogene</span></a>
    <a class="tile" href="#/admin/medikamente"><span class="ic">${IC.pill}</span><b>Medikamente</b><span>Uhrzeiten für Oma und Opa, heute genommen?</span></a>
    <a class="tile" href="#/termine"><span class="ic">${IC.cal}</span><b>Termine</b><span>Arzttermine eintragen, Fahrdienst</span></a>
    <a class="tile" href="#/admin/sicherheit"><span class="ic">${IC.defekt}</span><b>Sicherheit</b><span>Tipps, sichere Passwörter, Einwilligungen</span></a>
    <a class="tile" href="#/admin/funktionen"><span class="ic">${IC.toggle}</span><b>Weitere Funktionen</b><span>Alte Aufgaben, Zeit-Zeile, Stempelkarte, Anrufknöpfe, Danke-Bonus, Geschichten</span></a>
    </div>
    <details class="adv" id="aadv"><summary>Erweiterte Funktionen</summary><div class="tiles">
    <a class="tile" href="#/admin/push"><span class="ic">${IC.bell}</span><b>Benachrichtigungen</b><span>Einmalig einrichten</span></a>
    <a class="tile" href="#/admin/ha"><span class="ic">${IC.home}</span><b>Home Assistant</b><span>Anzeige im Smart Home</span></a>
    <a class="tile" href="#/admin/bilder"><span class="ic">${IC.image}</span><b>Bilder</b><span>Butler, Kacheln und Fotos der Personen austauschen</span></a>
    <a class="tile" href="#/admin/namen"><span class="ic">${IC.heart}</span><b>Anzeigenamen</b><span>Mama und Papa, Oma und Opa – je nach Gruppe</span></a>
    <a class="tile" href="#/admin/texte"><span class="ic">${IC.bell}</span><b>Mitteilungstexte</b><span>Was aufs Handy kommt, pro Kachel</span></a>
    <a class="tile" href="#/admin/alarm"><span class="ic">${IC.notfall}</span><b>Notfall-Alarm</b><span>Alexa-Durchsage, Licht, SMS oder Anruf</span></a>
    <a class="tile" href="#/admin/versionen"><span class="ic">${IC.toggle}</span><b>Geräte und Versionen</b><span>Welche App-Version auf welchem Gerät?</span></a>
    <a class="tile" href="#/admin/reset"><span class="ic">${IC.trash}</span><b>Zurücksetzen</b><span>Nach dem Testbetrieb: Daten löschen, vorher sichern</span></a>
  </div></details></main>` + tabs('admin');
  bindHeader();
  // Suchbegriffe, die nicht im Kachel-Text stehen (z. B. einzelne Schalter)
  const KW = { kacheln: 'radio regenradar wetter einladung einladen einkauf fahrt arzt notfallknopf termine abfall fotos check-in checkin eigene termine kalender', funktionen: 'was steht heute an heute-zeile stempel anruf rückruf danke geschichten fragen check-in zeit alte aufgaben sicherheit passwort kennwort notfall terminkalender termine helfer', sicherheit: 'passwort kennwort sicher datenschutz gesundheit einwilligung zustimmung tipps', versionen: 'ampel unterstützt version update aktualisieren bibliothek sicherheitsupdate geräte handy', spiel: 'punkte rangliste sammelkarten karten belohnung pfannkuchen enkel stempel abzeichen', benutzer: 'einladen einladung e-mail qr familien-id sprechmodus sprech-modus sprechen aufnahme mikrofon freigeben foto freigeben passwort führerschein gruppe familie person abzeichen sammelkarten stempel punkte ausblenden eingeschränkt fotofreigabe kalender regenradar radio diashow startseite kennwort', alarm: 'sms anruf alexa licht webhook notfall', texte: 'push mitteilung handy', namen: 'mama papa oma opa', medikamente: 'tabletten pille', push: 'mitteilung handy glocke' };
  const tiles = [...app().querySelectorAll('#amain .tile, #aadv .tile')];
  tiles.forEach(t => t.dataset.s = (t.textContent + ' ' + (KW[(t.getAttribute('href') || '').split('/').pop()] || '')).toLowerCase());
  $('#asq').oninput = e => {
    const v = e.target.value.trim().toLowerCase();
    let n = 0; tiles.forEach(t => { const ok = !v || t.dataset.s.includes(v); t.hidden = !ok; n += ok; });
    $('#asnone').hidden = !v || n > 0;
    if (v) $('#aadv').open = tiles.some(t => !t.hidden && t.closest('#aadv'));
  };
}

async function groups() {
  if (!cache.groups) cache.groups = await q(sb.from('groups').select('*').order('kind').order('name'));
  return cache.groups;
}
async function adminUsers() {
  const [gs, pg, settings] = await Promise.all([groups(), q(sb.from('profile_groups').select('*')), q(sb.from('settings').select('*'))]);
  cache.people = null; await people();
  const ppl = Object.values(cache.people).sort((a, b) => a.role.localeCompare(b.role) || a.display_name.localeCompare(b.display_name));
  const gOf = id => pg.filter(x => x.profile_id === id).map(x => gs.find(g => g.id === x.group_id)?.name).filter(Boolean);

  const ROLE = { eltern: 'Oma/Opa', helfer: 'Helfer', admin: 'Admin' };
  app().innerHTML = header('Benutzer', '#/admin') + `<main class="wrap" style="max-width:900px"><div class="stack">
    <h1>Benutzer</h1>
    <div class="card stack" id="invsec"><p class="muted">Wird geladen …</p></div>
    <div class="row between"><h2>In der Familie</h2><button class="btn sec" data-act="new">Ohne E-Mail anlegen</button></div>
    <p class="muted" style="margin-top:-6px">„Ohne E-Mail anlegen“ ist für Oma, Opa oder Kinder ohne eigene E-Mail: Du legst Benutzername und Passwort fest.</p>
    <div class="list">${ppl.map(p => `<button class="card req" data-edit="${p.id}" style="text-align:left;width:100%;${p.active ? '' : 'opacity:.5'}">
      <span class="ic">${p.role === 'eltern' ? IC.heart : IC.besuch}</span>
      <div class="grow"><h3>${esc(p.display_name)} <small class="muted">(${esc(p.username)})</small></h3>
      <div class="row" style="gap:6px;margin-top:4px"><span class="pill">${ROLE[p.role]}</span>${p.has_license ? '<span class="pill ok">Führerschein</span>' : ''}${gOf(p.id).map(g => `<span class="pill gold">${esc(g)}</span>`).join('')}${p.active ? '' : '<span class="pill red">gesperrt</span>'}</div></div></button>`).join('')}</div>
    <div class="card stack"><h2>Familien und Gruppen</h2>
      <p class="muted">Familien bekommen eine eigene Rangliste. Gruppen (Kinder, Enkelkinder, Partner) dienen zum Sortieren.</p>
      <div class="row">${gs.map(g => `<span class="pill ${g.kind === 'familie' ? 'gold' : ''}">${esc(g.name)}</span>`).join('')}</div>
      <form id="gf" class="row"><input class="in-f grow" id="gn" placeholder="Neuer Name" maxlength="40" required><select class="in-f" id="gk" style="width:auto"><option value="familie">Familie</option><option value="gruppe">Gruppe</option></select><button class="btn sec">Hinzufügen</button></form>
      <small class="muted">Was jemand bei „Punkte“ sieht, stellst du bei der Person ein (Person antippen).</small>
    </div></div></main>` + tabs('admin');
  bindHeader();
  inviteSection($('#invsec'), gs);

  $('#gf').onsubmit = async e => { e.preventDefault(); try { await q(sb.from('groups').insert({ name: $('#gn').value.trim(), kind: $('#gk').value })); cache.groups = null; route(true); } catch (err) { fail(err); } };
  app().onclick = e => {
    const b = e.target.closest('button'); if (!b || b.closest('#invsec')) return;
    if (b.dataset.act === 'new') userDialog(null, gs, []);
    if (b.dataset.edit) userDialog(cache.people[b.dataset.edit], gs, pg.filter(x => x.profile_id === b.dataset.edit).map(x => x.group_id));
  };
}
function userDialog(p, gs, mineG) {
  const isNew = !p;
  const d = dialog(`<form method="dialog" id="uf"><div class="db"><h2>${isNew ? 'Ohne E-Mail anlegen' : esc(p.display_name)}</h2>
    <label class="f" for="un">Anzeigename</label><input class="in-f" id="un" required maxlength="40" value="${esc(p?.display_name || '')}" placeholder="z. B. Lena">
    ${isNew ? `<label class="f" for="uu">Benutzername (zum Anmelden)</label><input class="in-f" id="uu" required pattern="[a-zA-Z0-9._\\-]{2,30}" autocapitalize="none" placeholder="z. B. lena">
    ${pwFields('up')}` : ''}
    <label class="f">Rolle</label><div class="chips" data-group="role">${[['helfer', 'Helfer'], ['eltern', 'Oma/Opa'], ['admin', 'Admin']].map(([k, l]) => `<button type="button" class="chip" data-v="${k}" aria-pressed="${(p?.role || 'helfer') === k}">${l}</button>`).join('')}</div>
    ${!isNew ? `<label class="f" for="uph">Telefon (für Notfälle, freiwillig)</label><input class="in-f" id="uph" type="tel" maxlength="30" value="${esc(p.phone || '')}" placeholder="z. B. 0171 1234567">` : ''}
    <label class="f" for="uby">Geburtsjahr (freiwillig, für Belohnungen „ab 18“)</label><input class="in-f" id="uby" type="number" inputmode="numeric" min="1900" max="${new Date().getFullYear()}" value="${p?.birth_year || ''}" placeholder="z. B. 2012" style="width:140px">
    <label class="check"><input type="checkbox" id="ul" ${p?.has_license ? 'checked' : ''}> Hat Führerschein (darf Fahrdienste übernehmen)</label>
    ${!isNew ? `<label class="check"><input type="checkbox" id="ua" ${p.active ? 'checked' : ''}> Aktiv (darf sich anmelden)</label>` : ''}
    ${!isNew && p.role !== 'eltern' ? `<label class="f">Was ${esc(p.display_name)} bei „Punkte“ sieht</label><p class="muted" style="margin:0 0 4px">Ausgeschaltet heißt nur unsichtbar. Gesammelt wird im Hintergrund weiter, nach dem Einschalten ist alles da.</p>
      ${GAME_PARTS.map(([k, l]) => `<label class="check"><input type="checkbox" name="gv" value="${k}" ${gameHidden(p.id).includes(k) ? '' : 'checked'}> ${l}</label>`).join('')}` : ''}
    ${!isNew ? userOptsHtml(p) : ''}
    <label class="f">Familien und Gruppen</label>${gs.map(g => `<label class="check"><input type="checkbox" name="g" value="${g.id}" ${mineG.includes(g.id) ? 'checked' : ''}> ${esc(g.name)} <small class="muted">${g.kind === 'familie' ? 'Familie' : 'Gruppe'}</small></label>`).join('')}
    ${!isNew ? `<hr style="border:0;border-top:1px solid var(--line);margin:18px 0"><div class="row"><button type="button" class="btn sec small" data-pw>Neues Passwort setzen</button>${p.id !== me.id ? `<button type="button" class="btn red small" data-del>Benutzer löschen</button>` : ''}</div>` : ''}
    </div><div class="df"><button class="btn ghost" value="0" formnovalidate>Abbrechen</button><button class="btn" value="1">Speichern</button></div></form>`, d => { bindChips(d); bindEyes(d); });
  d.addEventListener('click', async e => {
    if (e.target.closest('[data-pw]')) return newPasswordDialog(p);
    if (e.target.closest('[data-del]')) {
      if (!(await ask(p.display_name + ' löschen?', 'Das kann nicht rückgängig gemacht werden. Anfragen dieser Person werden mit gelöscht.', 'Endgültig löschen', 'Abbrechen', true))) return;
      try { await rpc('admin_delete_user', { p_id: p.id }); d.close(); toast('Gelöscht.'); cache.people = null; route(true); } catch (err) { fail(err); }
    }
  });
  d.querySelector('form').addEventListener('submit', async e => {
    if (e.submitter?.value !== '1') return;
    e.preventDefault();
    const gIds = [...d.querySelectorAll('input[name=g]:checked')].map(i => +i.value);
    const role = chipVal(d, 'role');
    try {
      const by = +d.querySelector('#uby').value || null;
      if (isNew) {
        const nid = await rpc('admin_create_user', { p_username: d.querySelector('#uu').value.trim(), p_password: pwRead(d, 'up'), p_display_name: d.querySelector('#un').value.trim(), p_role: role, p_has_license: d.querySelector('#ul').checked, p_groups: gIds });
        if (by && nid) await rpc('admin_set_birth_year', { p_id: nid, p_year: by });
      } else {
        if (by !== (p.birth_year || null)) await rpc('admin_set_birth_year', { p_id: p.id, p_year: by });
        await rpc('admin_update_user', { p_id: p.id, p_display_name: d.querySelector('#un').value.trim(), p_role: role, p_has_license: d.querySelector('#ul').checked, p_active: d.querySelector('#ua').checked, p_groups: gIds });
        const ph = d.querySelector('#uph').value.trim() || null;
        if (d.querySelector('input[name=gv]')) {
          const off = GAME_PARTS.map(x => x[0]).filter(k => !d.querySelector(`input[name=gv][value=${k}]`).checked);
          const all = { ...(cache.settings?.game_hidden || {}) };
          if (off.length) all[p.id] = off; else delete all[p.id];
          if (JSON.stringify(all) !== JSON.stringify(cache.settings?.game_hidden || {})) { await q(sb.from('settings').upsert({ key: 'game_hidden', value: all })); cache.settings = null; await settings(); }
        }
        if (ph !== (p.phone || null)) await q(sb.from('profiles').update({ phone: ph }).eq('id', p.id));
        await saveUserOpts(d, p);
      }
      d.close(); toast('Gespeichert.'); cache.people = cache.members = null; myGroupIds = null; route(true);
    } catch (err) { fail(err); }
  });
}

/* ---------- Version 9: Passwörter (Sternchen, zweimal, Auge) und Schalter pro Person ---------- */
IC.eye = I('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>');
const strongPw = () => setting('strong_pw', false) === true;
const pwRule = () => strongPw() ? 'mindestens 10 Zeichen, Groß- und Kleinbuchstaben und eine Zahl oder ein Sonderzeichen' : 'mindestens 8 Zeichen';
const pwOk = p => strongPw() ? p.length >= 10 && /[A-ZÄÖÜ]/.test(p) && /[a-zäöüß]/.test(p) && /[^A-Za-zÄÖÜäöüß]/.test(p) : p.length >= 8;
const eyeBtn = id => `<button type="button" class="eye" data-eye="${id}" aria-label="Passwort kurz anzeigen">${IC.eye}</button>`;
const pwFields = pre => `<label class="f" for="${pre}1">Passwort <small class="muted">(${pwRule()})</small></label>
  <div class="pwbox"><input class="in-f" id="${pre}1" type="password" autocomplete="new-password" required>${eyeBtn(pre + '1')}</div>
  <label class="f" for="${pre}2">Passwort wiederholen</label>
  <div class="pwbox"><input class="in-f" id="${pre}2" type="password" autocomplete="new-password" required>${eyeBtn(pre + '2')}</div>`;
function bindEyes(root) {
  root.addEventListener('click', e => {
    const b = e.target.closest('[data-eye]'); if (!b) return;
    e.preventDefault();
    const i = root.querySelector('#' + b.dataset.eye); if (!i) return;
    i.type = 'text'; b.classList.add('on');
    clearTimeout(i._eye); i._eye = setTimeout(() => { i.type = 'password'; b.classList.remove('on'); }, 3000);
  });
}
function pwRead(root, pre) {
  const a = root.querySelector('#' + pre + '1').value, b = root.querySelector('#' + pre + '2').value;
  if (a !== b) throw new Error('Die beiden Passwörter sind nicht gleich. Bitte nochmal eingeben.');
  if (!pwOk(a)) throw new Error('Das Passwort ist zu einfach. Nötig: ' + pwRule() + '.');
  return a;
}
function newPasswordDialog(p) {
  const d = dialog(`<form method="dialog"><div class="db"><h2>Neues Passwort für ${esc(p.display_name)}</h2>${pwFields('np')}</div>
    <div class="df"><button class="btn ghost" value="0" formnovalidate>Abbrechen</button><button class="btn" value="1">Passwort speichern</button></div></form>`, bindEyes);
  d.querySelector('form').addEventListener('submit', async e => {
    if (e.submitter?.value !== '1') return;
    e.preventDefault();
    try { await rpc('admin_set_password', { p_id: p.id, p_password: pwRead(d, 'np') }); d.close(); toast('Passwort geändert.'); } catch (err) { fail(err); }
  });
}
const HEUTE_POS = [['oben', 'Ganz oben'], ['notfall', 'Unter dem Notfall-Knopf'], ['unten', 'Unten, unter den Kacheln']];
function userOptsHtml(p) {
  const o = uopts(p.id);
  const ck = (k, l, sub, d = false) => `<label class="check"><input type="checkbox" name="uo" value="${k}" data-d="${d}" ${(o[k] ?? d) ? 'checked' : ''}> <span>${l}${sub ? `<br><small class="muted">${sub}</small>` : ''}</span></label>`;
  const rad = Array.isArray(o.start_radio) ? o.start_radio : [];
  return `<label class="f">Was ${esc(p.display_name)} darf und sieht</label>
    ${p.role !== 'admin' ? ck('eingeschraenkt', 'Eingeschränkter Benutzer', p.role === 'eltern' ? 'Kein Notfall-Knopf auf der Startseite.' : 'Kann nichts für Oma und Opa eintragen (kein „im Auftrag“) und hat keinen Notfall-Knopf.') : ''}
    ${p.role !== 'admin' ? ck('foto_freigeben', 'Darf Fotos freigeben', 'Sieht neue Fotos, die auf Freigabe warten (Hinweis an der Glocke), und kann sie freigeben. Der Admin darf das immer.') : ''}
    ${p.role === 'helfer' ? ck('fotofreigabe', 'Fotos erst nach Freigabe zeigen', 'Neue Fotos dieser Person erscheinen erst, wenn jemand mit dem Recht „Darf Fotos freigeben“ oder der Admin sie freigibt.') : ''}
    ${ck('kalender', '„In meinen Kalender“ anbieten', 'Ausgeschaltet: keine Kalender-Knöpfe und keine Frage nach dem Übernehmen.', true)}
    ${p.role === 'eltern' ? `${ck('sprechmodus', 'Sprech-Modus', 'Beim Öffnen der App startet sofort eine Sprachaufnahme, der Bildschirm pulsiert. Ein Tipp irgendwo schickt sie als Text und Ton an alle Helfer.')}
      ${ck('nur_sprechen', 'Nur Sprech-Modus (keine Startseite)', 'Es gibt dann nur den Butler, das Mikrofon und den Notfall-Knopf. Zur normalen Startseite: 5× schnell oben auf den Butler tippen. Beim nächsten Öffnen startet wieder der Sprech-Modus.')}
      ${ck('sprech_sos', 'Notfall-Knopf im Nur-Sprech-Modus', '', true)}
      <div class="forbox" style="margin:4px 0 10px">⚠️ <b>Nach der Einrichtung auf dem Gerät testen:</b> App öffnen, etwas sagen, tippen. Das Mikrofon muss erlaubt sein; das iPhone fragt eventuell noch einmal nach.</div>
      <label class="f">Startseite von ${esc(p.display_name)}</label>
      <label class="f" for="uhp" style="font-weight:500;margin-top:4px">„Was steht heute an?“ steht …</label>
      <select class="in-f" id="uhp">${HEUTE_POS.map(([k, l]) => `<option value="${k}" ${(o.heute_pos || 'oben') === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      ${setting('today_line', false) ? '' : '<small class="muted">Die Zeile ist gerade ganz ausgeschaltet (Verwalten → Weitere Funktionen).</small>'}
      ${ck('foto_diashow', 'Fotowand-Kachel als Diashow', 'Die Kachel zeigt die Fotos im sanften Wechsel (alle 10 Sekunden), neue Fotos einen Tag lang zuerst.')}
      ${ck('start_radar', 'Regenradar als Zeile auf der Startseite', '„Regnet es gleich?“ – Antippen öffnet die Karte. Nur wenn die Kachel Regenradar eingeschaltet ist.')}
      ${stations().length ? `<small class="muted" style="display:block;margin-top:8px">Radio-Knöpfe auf der Startseite:</small>${stations().map(st => `<label class="check"><input type="checkbox" name="urad" value="${esc(st.url)}" ${rad.includes(st.url) ? 'checked' : ''}> ${esc(st.name)}</label>`).join('')}` : ''}` : ''}`;
}
async function saveUserOpts(d, p) {
  const o = { ...uopts(p.id) };
  d.querySelectorAll('input[name=uo]').forEach(i => { if (i.checked === (i.dataset.d === 'true')) delete o[i.value]; else o[i.value] = i.checked; });
  const hp = d.querySelector('#uhp');
  if (hp) { if (hp.value === 'oben') delete o.heute_pos; else o.heute_pos = hp.value; }
  if (d.querySelector('input[name=urad]') || o.start_radio) {
    const r = [...d.querySelectorAll('input[name=urad]:checked')].map(i => i.value);
    if (r.length) o.start_radio = r; else delete o.start_radio;
  }
  const all = { ...(cache.settings?.user_opts || {}) };
  if (Object.keys(o).length) all[p.id] = o; else delete all[p.id];
  if (JSON.stringify(all) === JSON.stringify(cache.settings?.user_opts || {})) return;
  await q(sb.from('settings').upsert({ key: 'user_opts', value: all })); cache.settings = null; await settings();
}

let prodFilter = '';
async function adminProducts() {
  cache.products = null; await products();
  const term = prodFilter.toLowerCase();
  const list = Object.values(cache.products).filter(p => !term || p.name.toLowerCase().includes(term));
  app().innerHTML = header('Produkte', '#/admin') + `<main class="wrap"><div class="stack">
    <div class="row between"><h1>Produkte</h1><button class="btn" data-new>Neues Produkt</button></div>
    <p class="muted">Tippen Sie auf ein Produkt, um Namen oder Foto zu ändern. Fotos kommen aus der freien Datenbank Open Food Facts.</p>
    <input class="in-f" id="pf" type="search" placeholder="Produkt suchen" value="${esc(prodFilter)}">
    <div class="grid">${list.map(p => `<button class="prod" data-p="${esc(p.id)}" style="${p.active ? '' : 'opacity:.45'}">${art(p)}<b>${esc(p.name)}</b><small>${esc(p.size)} · ${esc((CATS.find(c => c[0] === p.category) || [, p.category])[1])}</small></button>`).join('')}</div>
  </div></main>` + tabs('admin');
  bindHeader();
  const pf = $('#pf');
  pf.oninput = () => { prodFilter = pf.value; clearTimeout(pf._t); pf._t = setTimeout(() => route(true).then(() => { const n = $('#pf'); n.focus(); }), 350); };
  app().onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.p) productDialog(cache.products[b.dataset.p]);
    if ('new' in b.dataset) productDialog(null);
  };
}
function productDialog(p) {
  const isNew = !p;
  p = p || { id: '', name: '', size: '', category: 'obst', shape: 'custom', color: '#8593A3', color2: '#8593A3', label: '', image_url: '', active: true, alcohol: false };
  const d = dialog(`<form method="dialog"><div class="db"><h2>${isNew ? 'Neues Produkt' : esc(p.name)}</h2>
    <div style="width:140px;margin:10px 0" id="prev">${art(p)}</div>
    <label class="f" for="pn">Name</label><input class="in-f" id="pn" required maxlength="80" value="${esc(p.name)}">
    <label class="f" for="ps">Größe</label><input class="in-f" id="ps" maxlength="40" value="${esc(p.size)}" placeholder="z. B. 500 g">
    <label class="f" for="pc">Abteilung</label><select class="in-f" id="pc">${CATS.map(([k, l]) => `<option value="${k}" ${k === p.category ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <label class="f" for="pi">Foto-Adresse</label><div class="row"><input class="in-f grow" id="pi" value="${esc(p.image_url || '')}" placeholder="leer = gezeichnetes Bild"><button type="button" class="btn ghost small" data-pistd>Standard</button></div>
    <div class="row" style="margin-top:10px"><input class="in-f grow" id="os" placeholder="Foto suchen, z. B. ${esc(p.name || 'Milch')}" value="${esc(p.name)}"><button type="button" class="btn sec" data-off>Suchen</button></div>
    <div id="offr" class="offgrid" style="margin-top:10px"></div>
    <label class="check"><input type="checkbox" id="pa" ${p.active ? 'checked' : ''}> Im Laden anzeigen</label>
    </div><div class="df"><button class="btn ghost" value="0" formnovalidate>Abbrechen</button><button class="btn" value="1">Speichern</button></div></form>`);
  const prev = () => { d.querySelector('#prev').innerHTML = art({ ...p, image_url: d.querySelector('#pi').value.trim() }); };
  d.querySelector('#pi').oninput = prev;
  d.addEventListener('click', async e => {
    const pick = e.target.closest('[data-img]');
    if (pick) { d.querySelector('#pi').value = pick.dataset.img; prev(); return; }
    if (e.target.closest('[data-pistd]')) { d.querySelector('#pi').value = ''; prev(); return; }
    if (!e.target.closest('[data-off]')) return;
    const box = d.querySelector('#offr');
    box.innerHTML = '<p class="muted">Suche läuft …</p>';
    try {
      const res = await offSearch(d.querySelector('#os').value);
      box.innerHTML = res.length ? res.map(r => `<button type="button" data-img="${esc(r.img)}"><img src="${esc(r.thumb)}" alt="" loading="lazy">${esc(r.name)}</button>`).join('') : '<p class="muted">Nichts gefunden. Anderes Wort versuchen.</p>';
    } catch (err) { box.innerHTML = '<p class="muted">Open Food Facts ist gerade nicht erreichbar.</p>'; }
  });
  d.querySelector('form').addEventListener('submit', async e => {
    if (e.submitter?.value !== '1') return;
    e.preventDefault();
    const row = {
      name: d.querySelector('#pn').value.trim(), size: d.querySelector('#ps').value.trim(), category: d.querySelector('#pc').value,
      image_url: d.querySelector('#pi').value.trim() || null, active: d.querySelector('#pa').checked
    };
    try {
      if (isNew) await q(sb.from('products').insert({ ...row, id: 'p' + Date.now().toString(36), label: row.name.slice(0, 10).toUpperCase(), shape: 'box', color: '#0B3B6F', color2: '#00A8C8', alcohol: row.category === 'alk' }));
      else await q(sb.from('products').update(row).eq('id', p.id));
      d.close(); toast('Gespeichert.'); cache.products = null; route(true);
    } catch (err) { fail(err); }
  });
}
async function offSearch(term) {
  const u = new URL('https://world.openfoodfacts.org/cgi/search.pl');
  u.search = new URLSearchParams({ search_terms: term, search_simple: 1, action: 'process', json: 1, page_size: 24, countries_tags_en: 'germany', fields: 'code,product_name,product_name_de,brands,image_front_small_url,image_front_url' });
  const r = await fetch(u);
  const j = await r.json();
  return (j.products || []).filter(p => p.image_front_url).map(p => ({
    name: [p.brands?.split(',')[0], p.product_name_de || p.product_name].filter(Boolean).join(' · '),
    thumb: p.image_front_small_url || p.image_front_url, img: p.image_front_url
  }));
}

async function adminRequests() {
  const rows = await q(sb.from('requests').select('*').neq('status', 'entwurf').order('created_at', { ascending: false }).limit(100));
  app().innerHTML = header('Alle Aufgaben', '#/admin') + `<main class="wrap" style="max-width:820px"><div class="list">
    ${rows.length ? rows.map(r => reqCard(r, { from: true })).join('') : '<div class="card empty">Noch keine Aufgaben.</div>'}</div></main>` + tabs('admin');
  bindHeader();
}

async function adminPush() {
  const [key, master] = await Promise.all([vapidKey(), rpc('am_master').catch(() => false)]);
  app().innerHTML = header('Benachrichtigungen', '#/admin') + `<main class="wrap" style="max-width:760px"><div class="stack">
    <div class="card stack"><h2>Benachrichtigungen</h2>
    <p>${key ? 'Benachrichtigungen sind für alle Familien eingerichtet. Jede Person schaltet sie auf ihrem Gerät unter „Ich“ bzw. „Einstellungen“ ein.' : 'Benachrichtigungen werden vom Betreiber des Butlers einmal für alle Familien eingerichtet.'}</p>
    ${master ? `<a class="btn sec" href="#/master">Im Master-Bereich verwalten</a>` : ''}</div></div></main>` + tabs('admin');
  bindHeader();
}

/* ---------- Notfall ---------- */
IC.cal = I('<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>');
IC.pill = I('<rect x="2.8" y="8.2" width="18.4" height="7.6" rx="3.8" transform="rotate(-35 12 12)"/><path d="M9.6 8.6l4.8 6.8"/>');
async function sosDialog() {
  const ok = await ask('Hilfe rufen?', 'Alle Helfer bekommen sofort eine Nachricht aufs Handy.', 'Ja, Hilfe rufen', 'Nein, aus Versehen', true);
  if (!ok) return;
  const r = await rpc('emergency', { p_note: '' });
  location.hash = '#/notfall/' + r.id;
}
async function renderEmergency(id) {
  const r = id ? await q(sb.from('requests').select('*').eq('id', id).maybeSingle()) : null;
  if (!r || r.type !== 'notfall') { location.hash = '#/'; return; }
  const active = ['offen', 'uebernommen'].includes(r.status);
  const comments = await q(sb.from('comments').select('*').eq('request_id', id).order('created_at'));
  app().innerHTML = header('Notfall', '#/') + `<main class="wrap" style="max-width:720px"><div class="stack">
    <div class="card sosbox ${r.assignee ? 'ok' : ''}">
      <span class="big-ic">${r.assignee ? IC.tick : IC.bell}</span>
      ${r.created_by !== me.id && active ? `<p style="font-size:1.15em"><b>${esc(name(r.created_by))} hat den Notfall-Knopf gedrückt.</b></p>` : ''}
      <h1>${r.status === 'erledigt' ? 'Erledigt' : r.status === 'storniert' ? 'Abgebrochen' : r.assignee ? esc(name(r.assignee)) + ' kümmert sich' : 'Ihre Familie ist alarmiert'}</h1>
      <p>${!active ? '' : r.assignee ? 'Bleiben Sie ruhig, es ist jemand unterwegs oder ruft Sie an.' : 'Alle Helfer haben eine Nachricht bekommen. Bis sich jemand meldet, erinnert der Butler alle fünf Minuten erneut.'}</p>
    </div>
    ${comments.length ? `<div class="card stack"><h2>Nachrichten</h2>${comments.map(c => `<div class="cm"><small>${esc(name(c.author))} · ${ago(c.created_at)}</small><div style="white-space:pre-wrap">${esc(c.body)}</div></div>`).join('')}</div>` : ''}
    <a class="btn red wide call112" href="tel:112">${IC.phone} Notruf 112 anrufen</a>
    <p class="muted" style="text-align:center">Bei Lebensgefahr, Sturz mit Verletzung oder starken Schmerzen bitte immer zuerst die 112 anrufen. Der Butler ersetzt keinen Hausnotruf.</p>
    ${active ? `<form id="sf" class="row"><input class="in-f grow" id="st" maxlength="500" placeholder="Was ist passiert? (freiwillig)" aria-label="Nachricht"><button class="btn">Senden</button></form>
      <button class="btn ghost wide" data-act="stop">Entwarnung: Ich brauche keine Hilfe mehr</button>` : `<a class="btn sec wide" href="#/">Zur Startseite</a>`}
  </div></main>`;
  bindHeader();
  const f = $('#sf');
  if (f) f.onsubmit = async e => {
    e.preventDefault();
    const v = $('#st').value.trim(); if (!v) return;
    try { await q(sb.from('comments').insert({ request_id: id, body: v })); route(true); } catch (err) { fail(err); }
  };
  app().onclick = async e => {
    const b = e.target.closest('[data-act=stop]'); if (!b) return;
    if (!(await ask('Entwarnung geben?', 'Ihre Helfer bekommen Bescheid, dass alles in Ordnung ist.', 'Ja, alles gut', 'Zurück'))) return;
    try {
      await q(sb.from('comments').insert({ request_id: id, body: 'Entwarnung: Alles in Ordnung.' }));
      if (r.status === 'offen' || r.created_by === me.id || isParent()) await rpc('cancel_request', { p_id: id });
      toast('Entwarnung gegeben.'); location.hash = '#/';
    } catch (err) { fail(err); }
  };
}

/* ---------- Medikamente ---------- */
async function todaysMeds(pid) {
  const meds = await q(sb.from('medications').select('*').eq('profile_id', pid).eq('active', true));
  if (!meds.length) return [];
  const log = await q(sb.from('med_log').select('*').in('medication_id', meds.map(m => m.id)).eq('day', todayKey()));
  const now = new Date().toLocaleTimeString('de-DE', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
  return meds.flatMap(m => m.times.map(t => {
    const l = log.find(x => x.medication_id === m.id && x.slot === t);
    return { ...m, slot: t, taken: !!l?.taken_at, takenBy: l?.taken_by, late: !l?.taken_at && t <= now };
  })).sort((a, b) => a.slot.localeCompare(b.slot) || a.name.localeCompare(b.name));
}
function medCard(all, opts = {}) {
  // Version 9: auf der Startseite nur noch, was offen ist – Abgehaktes verschwindet
  const meds = opts.openOnly ? all.filter(m => !m.taken) : all;
  if (!meds.length) return '';
  const done = all.filter(m => m.taken).length;
  return `<div class="card medcard ${opts.cls || ''}"><div class="row between"><h2>${IC.pill} ${opts.title || 'Ihre Medikamente heute'}</h2>${opts.noPill ? '' : `<span class="pill ${done === all.length ? 'ok' : ''}">${opts.openOnly ? meds.length + ' offen' : done + ' von ' + all.length}</span>`}</div>
    <div class="list" style="margin-top:10px">${meds.map(m => `<button class="med ${m.taken ? 'done' : m.late ? 'late' : ''}" data-med="${m.id}" data-slot="${esc(m.slot)}" data-taken="${m.taken}">
      <span class="t">${esc(m.slot)}</span><span class="grow"><b>${esc(m.name)}</b>${m.dose ? `<br><small>${esc(m.dose)}</small>` : ''}</span>
      <span class="st">${m.taken ? `${IC.tick} Genommen` : 'Genommen?'}</span></button>`).join('')}</div></div>`;
}
// Version 8: eigene Seite zum Abhaken (aus „Was steht heute an?“)
async function renderMedsPage() {
  const meds = await todaysMeds(me.id);
  const open = meds.filter(m => !m.taken), done = meds.filter(m => m.taken);
  app().innerHTML = header('Tabletten', '#/') + `<main class="wrap" style="max-width:760px">${!meds.length ? '<div class="card empty">Für heute sind keine Tabletten eingetragen.</div>'
    : (open.length ? medCard(meds, { openOnly: true }) : `<div class="card okline">${IC.tick} Alle Tabletten für heute sind genommen. Prima!</div>`)
      + (done.length ? `<div style="margin-top:16px">${medCard(done, { title: 'Schon genommen', noPill: true, cls: 'meddone' })}</div>` : '')}
    <a class="btn sec wide" href="#/" style="margin-top:16px">Zurück zur Startseite</a></main>`;
  bindHeader();
  app().onclick = e => { const b = e.target.closest('[data-med]'); if (b) toggleMed(b).catch(fail); };
}
async function toggleMed(b) {
  const taken = b.dataset.taken === 'true';
  if (taken && !(await ask('Doch nicht genommen?', 'Der Haken wird wieder entfernt.', 'Haken entfernen', 'Zurück'))) return;
  await rpc('take_med', { p_med: +b.dataset.med, p_slot: b.dataset.slot, p_taken: !taken });
  if (!taken) toast('Prima, ist notiert.');
  route(true);
}
async function adminMeds() {
  const parents = Object.values(cache.people).filter(p => p.role === 'eltern' && p.active);
  const all = await Promise.all(parents.map(p => todaysMeds(p.id)));
  const meds = await q(sb.from('medications').select('*').order('name'));
  app().innerHTML = header('Medikamente', '#/admin') + `<main class="wrap" style="max-width:820px"><div class="stack">
    <p class="muted">Zu jeder Uhrzeit kommt eine Erinnerung aufs Gerät. Ist nach einer Stunde nicht „Genommen“ getippt, bekommt der Admin Bescheid.</p>
    ${parents.length ? parents.map((p, i) => `<div class="card stack"><div class="row between"><h2>${esc(p.display_name)}</h2><button class="btn small" data-new="${p.id}">Medikament hinzufügen</button></div>
      ${meds.filter(m => m.profile_id === p.id).map(m => `<button class="card req" data-edit="${m.id}" style="text-align:left;width:100%;${m.active ? '' : 'opacity:.5'}">
        <span class="ic">${IC.pill}</span><div class="grow"><h3>${esc(m.name)}</h3><div class="meta">${esc(m.dose)}${m.dose ? ' · ' : ''}${m.times.map(esc).join(', ')} Uhr${m.active ? '' : ' · pausiert'}</div></div></button>`).join('') || '<p class="muted">Noch keine Medikamente.</p>'}
      ${all[i].length ? `<h3>Heute</h3><div class="row">${all[i].map(m => `<span class="pill ${m.taken ? 'ok' : m.late ? 'red' : ''}">${esc(m.slot)} ${esc(m.name)}: ${m.taken ? 'genommen' : m.late ? 'fehlt' : 'kommt noch'}</span>`).join('')}</div>` : ''}
    </div>`).join('') : '<div class="card empty">Noch keine Benutzer mit der Rolle Oma/Opa.</div>'}
  </div></main>` + tabs('admin');
  bindHeader();
  app().onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.new) medDialog({ profile_id: b.dataset.new, name: '', dose: '', times: ['08:00'], active: true }, true);
    if (b.dataset.edit) medDialog(meds.find(m => m.id === +b.dataset.edit), false);
  };
}
function medDialog(m, isNew) {
  const d = dialog(`<form method="dialog"><div class="db"><h2>${isNew ? 'Neues Medikament' : esc(m.name)}</h2>
    <p class="muted">Für ${esc(name(m.profile_id))}</p>
    <label class="f" for="mn">Name</label><input class="in-f" id="mn" required maxlength="80" value="${esc(m.name)}" placeholder="z. B. Ramipril">
    <label class="f" for="md">Menge (freiwillig)</label><input class="in-f" id="md" maxlength="80" value="${esc(m.dose)}" placeholder="z. B. 1 Tablette zum Frühstück">
    <label class="f">Uhrzeiten</label><div id="mt" class="stack">${m.times.map(t => `<div class="row"><input class="in-f grow" type="time" value="${esc(t)}" required><button type="button" class="btn ghost small" data-rm>Entfernen</button></div>`).join('')}</div>
    <button type="button" class="btn sec small" data-addt style="margin-top:10px">Weitere Uhrzeit</button>
    <label class="check"><input type="checkbox" id="ma" ${m.active ? 'checked' : ''}> Aktiv (Erinnerungen schicken)</label>
    ${isNew ? '' : `<button type="button" class="btn red small" data-del style="margin-top:12px">Löschen</button>`}
    </div><div class="df"><button class="btn ghost" value="0" formnovalidate>Abbrechen</button><button class="btn" value="1">Speichern</button></div></form>`);
  d.addEventListener('click', async e => {
    if (e.target.closest('[data-addt]')) {
      d.querySelector('#mt').insertAdjacentHTML('beforeend', `<div class="row"><input class="in-f grow" type="time" value="20:00" required><button type="button" class="btn ghost small" data-rm>Entfernen</button></div>`);
    }
    const rm = e.target.closest('[data-rm]');
    if (rm && d.querySelectorAll('#mt input').length > 1) rm.parentElement.remove();
    if (e.target.closest('[data-del]')) {
      if (!(await ask(m.name + ' löschen?', 'Die Erinnerungen hören dann auf.', 'Löschen', 'Abbrechen', true))) return;
      try { await q(sb.from('medications').delete().eq('id', m.id)); d.close(); toast('Gelöscht.'); route(true); } catch (err) { fail(err); }
    }
  });
  d.querySelector('form').addEventListener('submit', async e => {
    if (e.submitter?.value !== '1') return;
    e.preventDefault();
    const times = [...new Set([...d.querySelectorAll('#mt input')].map(i => i.value.slice(0, 5)).filter(v => /^\d\d:\d\d$/.test(v)))].sort();
    if (!times.length) return toast('Bitte mindestens eine Uhrzeit angeben.', true);
    const row = { name: d.querySelector('#mn').value.trim(), dose: d.querySelector('#md').value.trim(), times, active: d.querySelector('#ma').checked };
    try {
      if (isNew) await q(sb.from('medications').insert({ ...row, profile_id: m.profile_id }));
      else await q(sb.from('medications').update(row).eq('id', m.id));
      d.close(); toast('Gespeichert.'); route(true);
    } catch (err) { fail(err); }
  });
}

/* ---------- Termine ---------- */
async function upcomingAppointments(limit, days) {
  let qq = sb.from('appointments').select('*').is('canceled_at', null).gte('starts_at', new Date(Date.now() - 2 * 3600e3).toISOString()).order('starts_at').limit(limit || 100);
  if (days) qq = qq.lte('starts_at', new Date(Date.now() + days * 864e5).toISOString());
  const rows = await q(qq);
  const rIds = rows.map(a => a.request_id).filter(Boolean);
  const reqs = rIds.length ? await q(sb.from('requests').select('id,status,assignee').in('id', rIds)) : [];
  rows.forEach(a => a.ride = reqs.find(r => r.id === a.request_id));
  return rows;
}
function apptCard(a) {
  const ride = a.ride;
  const rideTxt = !a.request_id ? '' : !ride ? '' : ride.status === 'uebernommen' ? `<span class="pill ok">Fahrt: ${esc(name(ride.assignee))}</span>`
    : ride.status === 'offen' ? `<span class="pill warn">Fahrer gesucht</span>` : ride.status === 'storniert' ? '<span class="pill red">Fahrt abgesagt</span>' : '';
  return `<a class="card req" href="#/termine" style="color:inherit;text-decoration:none">
    <span class="ic">${IC.cal}</span><div class="grow"><h3>${esc(a.title)}</h3>
    <div class="meta">${esc(fmtDay(a.starts_at))}, ${fmtTime(a.starts_at)} Uhr${a.place ? ' · ' + esc(a.place) : ''}${!isParent() || a.person !== me.id ? ' · ' + esc(name(a.person)) : ''}</div>
    <div class="row" style="margin-top:6px;gap:8px">${a.depart_at ? `<span class="pill">Abfahrt ${fmtTime(a.depart_at)} Uhr</span>` : ''}${rideTxt}</div></div></a>`;
}
async function renderAppointments() {
  if (!apptsVisible()) {
    // Version 9: Terminkalender für Helfer ausgeblendet (Admin-Schalter)
    app().innerHTML = header('Termine', '#/') + `<main class="wrap" style="max-width:720px"><div class="card empty"><span class="fig">${BUTLER}</span>Der Terminkalender ist für Helfer ausgeblendet.${restricted() ? '' : `<br><br><a class="btn" href="#/termin">Neuen Termin eintragen</a>`}</div></main>` + tabs('offen');
    bindHeader(); return;
  }
  const rows = await upcomingAppointments();
  const byDay = {};
  rows.forEach(a => (byDay[dayKey(a.starts_at)] ||= []).push(a));
  const back = isParent() ? '#/' : isAdmin() ? '#/admin' : '#/';
  app().innerHTML = header('Termine', back) + `<main class="wrap" style="max-width:820px"><div class="stack">
    <div class="row between"><h1>Termine</h1><div class="row">${rows.length ? `<button class="btn ghost" data-print>${IC.print} Drucken</button>` : ''}<a class="btn" href="#/termin">Neuer Termin</a></div></div>
    ${rows.length ? Object.values(byDay).map(list => `<h2 style="margin-top:22px">${esc(fmtDay(list[0].starts_at))}</h2>
      ${list.map(a => `<div class="card stack">
        <div class="row between"><h3>${fmtTime(a.starts_at)} Uhr · ${esc(a.title)}</h3>${!isParent() || a.person !== me.id ? `<span class="pill">${esc(name(a.person))}</span>` : ''}</div>
        ${a.place ? `<p class="muted">${esc(a.place)}</p>` : ''}
        ${a.note ? `<p style="white-space:pre-wrap">${esc(a.note)}</p>` : ''}
        <div class="row">${a.depart_at ? `<span class="pill">Abfahrt ${fmtTime(a.depart_at)} Uhr</span>` : ''}
          ${a.ride ? (a.ride.status === 'uebernommen' ? `<span class="pill ok">Es fährt ${esc(name(a.ride.assignee))}</span>` : a.ride.status === 'offen' ? '<span class="pill warn">Fahrer wird gesucht</span>' : '') : ''}
          <span class="sp grow"></span>
          ${(!isParent() || parentsIcs()) && icsOk() ? `<button class="btn ghost small" data-ics="${a.id}">${IC.cal} In meinen Kalender</button>` : ''}
          ${a.request_id ? `<a class="btn sec small" href="#/aufgabe/${a.request_id}">Fahrt ansehen</a>` : ''}
          <button class="btn red small" data-cancel="${a.id}">Absagen</button></div>
      </div>`).join('')}`).join('') : `<div class="card empty"><span class="fig">${BUTLER}</span>Keine Termine eingetragen.</div>`}
  </div></main>` + (isParent() ? '' : tabs(isAdmin() ? 'admin' : 'offen'));
  bindHeader();
  app().onclick = async e => {
    if (e.target.closest('[data-print]')) return printDoc('Termine', Object.values(byDay).map(list => `<h2>${esc(fmtDay(list[0].starts_at))}</h2><table class="ptable"><tbody>${list.map(a => `<tr><td><b>${fmtTime(a.starts_at)} Uhr</b></td><td><b>${esc(a.title)}</b>${a.place ? '<br>' + esc(a.place) : ''}${a.note ? '<br><small>' + esc(a.note) + '</small>' : ''}</td><td>${esc(name(a.person))}${a.depart_at ? '<br>Abfahrt ' + fmtTime(a.depart_at) + ' Uhr' : ''}${a.ride?.assignee ? '<br>Es fährt ' + esc(name(a.ride.assignee)) : ''}</td></tr>`).join('')}</tbody></table>`).join(''));
    const ic = e.target.closest('[data-ics]');
    if (ic) { const a = rows.find(x => x.id === +ic.dataset.ics); return downloadIcs(icsFor(a.title + (a.person !== me.id ? ' (' + name(a.person) + ')' : ''), a.depart_at || a.starts_at, { uid: 'a' + a.id, place: a.place, note: [a.depart_at ? 'Abfahrt ' + fmtTime(a.depart_at) + ' Uhr, Termin ' + fmtTime(a.starts_at) + ' Uhr' : '', a.note].filter(Boolean).join('\n'), minutes: a.depart_at ? Math.max(30, (new Date(a.starts_at) - new Date(a.depart_at)) / 60e3 + 60) : 60, remind: 60 })); }
    const b = e.target.closest('[data-cancel]'); if (!b) return;
    const a = rows.find(x => x.id === +b.dataset.cancel);
    if (!(await ask('Termin absagen?', a.request_id ? 'Die Fahrt wird dann auch abgesagt.' : 'Der Termin wird entfernt.', 'Ja, absagen', 'Nein', true))) return;
    try { await rpc('cancel_appointment', { p_id: a.id }); toast('Abgesagt.'); route(true); } catch (err) { fail(err); }
  };
}
async function renderNewAppointment(forId) {
  const parents = Object.values(cache.people).filter(p => p.role === 'eltern' && p.active);
  const TF = tileOf('termine')?.fields || {};
  const who = isParent() ? me.id : parents.find(p => p.id === forId)?.id || parents[0]?.id || me.id;
  const choices = isParent() ? parents : [...parents, ...(parents.some(p => p.id === me.id) ? [] : [me])];
  app().innerHTML = header('Neuer Termin', forId ? '#/auftrag/' + forId : '#/termine') + `<main class="wrap" style="max-width:720px"><form class="card" id="af">
    <div class="row"><span class="tile" style="min-height:0;padding:0;border:0;box-shadow:none"><span class="ic">${IC.cal}</span></span><div><h1>Neuer Termin</h1><p class="muted">Arzt, Friseur oder anderes</p></div></div>
    ${choices.length > 1 ? `<label class="f">Für wen?</label><div class="chips" data-group="who">${choices.map(p => `<button type="button" class="chip" data-v="${p.id}" aria-pressed="${p.id === who}">${esc(name(p.id))}</button>`).join('')}</div>` : ''}
    <label class="f">Was für ein Termin?</label><div class="chips" data-group="kind">${APPT_KINDS.map(k => `<button type="button" class="chip" data-v="${esc(k)}" aria-pressed="false">${esc(k)}</button>`).join('')}</div>
    <label class="f" for="at">Genauer (freiwillig)</label><input class="in-f" id="at" maxlength="100" placeholder="z. B. Dr. Müller, Kontrolle">
    <label class="f" for="ap">Wo?</label><input class="in-f" id="ap" maxlength="140" placeholder="z. B. Hauptstraße 5">
    <label class="f" for="ad">Wann ist der Termin?</label><div class="row"><input class="in-f grow" type="date" id="ad" required min="${todayKey()}"><input class="in-f" style="width:140px" type="time" id="ah" required value="10:00"></div>
    ${TF.ride !== false ? `<label class="check" style="margin-top:16px"><input type="checkbox" id="ar"> Fahrdienst nötig (jemand soll fahren)</label>
    <div id="rideBox" style="display:none"><label class="f" for="adep">Abfahrt um</label><input class="in-f" style="width:140px" type="time" id="adep" value="09:30">${TF.target !== false ? targetField() : ''}</div>` : '<input type="checkbox" id="ar" hidden>'}
    <label class="f" for="an">Hinweise (freiwillig)</label><textarea class="in-f" id="an" maxlength="1000" placeholder="z. B. Versichertenkarte mitnehmen"></textarea>
    <button class="btn wide" style="margin-top:20px">Termin speichern</button></form></main>`;
  bindHeader();
  const f = $('#af'); bindChips(f);
  const ar = $('#ar'), ah = $('#ah'), adep = $('#adep');
  const suggest = () => { const [h, m] = ah.value.split(':').map(Number); if (isNaN(h)) return; const t = h * 60 + m - 30; adep.value = `${String(Math.floor((t + 1440) % 1440 / 60)).padStart(2, '0')}:${String((t + 1440) % 60).padStart(2, '0')}`; };
  ar.onchange = () => { $('#rideBox').style.display = ar.checked ? '' : 'none'; if (ar.checked) suggest(); };
  ah.onchange = () => { if (ar.checked) suggest(); };
  f.onsubmit = async e => {
    e.preventDefault();
    const kind = chipVal(f, 'kind'), extra = $('#at').value.trim();
    const title = [kind, extra].filter(Boolean).join(': ');
    if (!title) return toast('Bitte angeben, was für ein Termin es ist.', true);
    const start = new Date($('#ad').value + 'T' + ah.value);
    if (isNaN(start)) return toast('Bitte Datum und Uhrzeit wählen.', true);
    let depart = null;
    if (ar.checked) {
      depart = new Date($('#ad').value + 'T' + adep.value);
      if (isNaN(depart) || depart > start) return toast('Die Abfahrt muss vor dem Termin liegen.', true);
    }
    f.querySelector('button.btn').disabled = true;
    try {
      await rpc('create_appointment', { p_person: chipVal(f, 'who') || who, p_title: title.slice(0, 140), p_place: $('#ap').value.trim(), p_starts_at: start.toISOString(), p_depart_at: depart?.toISOString() || null, p_note: $('#an').value, p_needs_ride: ar.checked, ...(ar.checked ? targetArgs(f) : {}) });
      toast(ar.checked ? 'Gespeichert. Die Fahrer werden gefragt.' : 'Termin gespeichert.');
      location.hash = apptsVisible() ? '#/termine' : '#/';
    } catch (err) { fail(err); f.querySelector('button.btn').disabled = false; }
  };
}

/* =====================================================================
   Version 4
   ===================================================================== */

/* ---------- Dateien (Fotos, Dokumente, Sprachnachrichten) ---------- */
const urlCache = {};
async function signedUrl(path) {
  const c = urlCache[path];
  if (c && c.until > Date.now()) return c.url;
  const { data, error } = await sb.storage.from('butler').createSignedUrl(path, 3600);
  if (error) throw error;
  urlCache[path] = { url: data.signedUrl, until: Date.now() + 50 * 60e3 };
  return data.signedUrl;
}
async function signedUrls(paths) {
  const need = paths.filter(p => !(urlCache[p]?.until > Date.now()));
  if (need.length) {
    const { data, error } = await sb.storage.from('butler').createSignedUrls(need, 3600);
    if (error) throw error;
    (data || []).forEach(d => { if (d.signedUrl) urlCache[d.path] = { url: d.signedUrl, until: Date.now() + 50 * 60e3 }; });
  }
  return Object.fromEntries(paths.map(p => [p, urlCache[p]?.url || '']));
}
async function uploadFile(path, blob, type) {
  if (fam?.id && !path.startsWith(fam.id + '/')) path = fam.id + '/' + path;
  const { error } = await sb.storage.from('butler').upload(path, blob, { contentType: type || blob.type || 'application/octet-stream', upsert: false });
  if (error) throw error;
  return path;
}
const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
async function uploadVoice(blob) {
  const ext = /mp4|m4a|aac/.test(blob.type) ? 'm4a' : /ogg/.test(blob.type) ? 'ogg' : 'webm';
  return uploadFile(`voice/${me.id}/${rid()}.${ext}`, blob, blob.type || 'audio/mp4');
}
// Fotos vor dem Hochladen verkleinern (schneller und spart Speicher)
function shrinkImage(file, max = 1600, keepPng) {
  return new Promise((res, rej) => {
    const img = new Image(), u = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(u);
      const png = keepPng && /png|gif|webp|svg/.test(file.type);
      c.toBlob(b => b ? res(b) : rej(new Error('Bild konnte nicht gelesen werden')), png ? 'image/png' : 'image/jpeg', .85);
    };
    img.onerror = () => { URL.revokeObjectURL(u); rej(new Error('Dieses Bild kann der Browser nicht öffnen. Bitte ein JPG oder PNG wählen.')); };
    img.src = u;
  });
}

/* ---------- Sprachnachricht mit Abschrift ---------- */
const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
// Version 10.1: Bildschirm bleibt an, solange aufgenommen wird (sonst geht das Handy nach ca. 20 s in Stand-by und die Aufnahme bricht ab)
let wakeLock = null, wakeWant = false;
async function wakeOn() {
  wakeWant = true;
  try { if (!wakeLock && navigator.wakeLock?.request) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } }
  catch (e) { console.warn('Bildschirm anlassen', e); }
}
function wakeOff() { wakeWant = false; try { wakeLock?.release(); } catch { } wakeLock = null; }
// nach dem Zurückkehren in die App wieder anfordern, falls noch aufgenommen wird
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && wakeWant && !wakeLock) wakeOn(); });
function voiceBox() {
  if (!navigator.mediaDevices?.getUserMedia && !SpeechRec) return '';
  return `<div class="voice"><button type="button" class="btn sec" data-voice>${IC.mic} Sprechen statt tippen</button>
    <span class="muted" id="vst">${SpeechRec ? 'Ihre Worte werden mitgeschrieben.' : 'Ihre Nachricht wird aufgenommen.'}</span>
    <audio id="vau" controls hidden style="width:100%"></audio></div>`;
}
function bindVoice(root, target) {
  const b = root.querySelector('[data-voice]'); if (!b) return null;
  const st = { on: false, blob: null, mr: null, rec: null, stream: null, chunks: [] };
  const label = root.querySelector('#vst');
  st.stop = () => new Promise(res => {
    st.on = false;
    b.innerHTML = IC.mic + ' Noch einmal sprechen'; b.classList.remove('red');
    try { st.rec?.stop(); } catch { }
    if (st.mr && st.mr.state !== 'inactive') { st.mr.onstop = () => { finish(); res(); }; st.mr.stop(); } else { finish(); res(); }
  });
  function finish() {
    wakeOff();
    st.stream?.getTracks().forEach(t => t.stop());
    if (st.chunks.length) {
      st.blob = new Blob(st.chunks, { type: st.mr?.mimeType || 'audio/mp4' });
      const a = root.querySelector('#vau'); a.src = URL.createObjectURL(st.blob); a.hidden = false;
      label.textContent = 'Aufnahme fertig. Sie wird mitgeschickt.';
    } else label.textContent = target.value ? 'Fertig. Bitte kurz prüfen, ob alles stimmt.' : '';
  }
  b.onclick = async () => {
    if (st.on) return st.stop();
    st.on = true; st.chunks = []; st.blob = null;
    wakeOn();
    b.innerHTML = IC.mic + ' Fertig gesprochen'; b.classList.add('red');
    label.textContent = 'Ich höre zu …';
    try {
      st.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg'].find(t => window.MediaRecorder?.isTypeSupported?.(t));
      st.mr = new MediaRecorder(st.stream, type ? { mimeType: type } : undefined);
      st.mr.ondataavailable = e => { if (e.data.size) st.chunks.push(e.data); };
      st.mr.start(1000);
    } catch (e) { console.warn('Aufnahme', e); st.mr = null; }
    if (SpeechRec) {
      try {
        const r = st.rec = new SpeechRec();
        r.lang = 'de-DE'; r.continuous = true; r.interimResults = false;
        r.onresult = e => {
          const txt = [...e.results].slice(e.resultIndex).filter(x => x.isFinal).map(x => x[0].transcript).join(' ').trim();
          if (txt) target.value = (target.value.trim() ? target.value.trim() + ' ' : '') + txt;
        };
        r.onerror = ev => console.warn('Spracherkennung', ev.error);
        r.start();
      } catch (e) { st.rec = null; }
    }
    if (!st.mr && !st.rec) { st.on = false; wakeOff(); b.innerHTML = IC.mic + ' Sprechen statt tippen'; b.classList.remove('red'); toast('Das Mikrofon ist nicht erlaubt. Bitte in den Einstellungen des Geräts erlauben.', true); }
  };
  return st;
}

/* =====================================================================
   Version 10: Sprech-Modus für Oma/Opa (im Admin pro Person einschaltbar)
   App öffnen → Aufnahme startet sofort, der Hintergrund pulsiert.
   Ein Tipp irgendwo schickt Text und Ton an alle Helfer, das Pulsieren hört auf.
   Der nächste Tipp startet eine neue Aufnahme – beliebig oft.
   ===================================================================== */
let speakPending = true, speakEl = null, speakSt = null, speakHiddenAt = 0;
const speakOn = () => isParent() && !!uo('sprechmodus');
// Version 10.2: „Nur Sprech-Modus“ – keine Startseite, nur Butler, Mikrofon und (wahlweise) Notfall-Knopf
const speakOnly = () => speakOn() && !!uo('nur_sprechen');
const speakSos = () => speakOnly() && uo('sprech_sos', true) && !restricted() && (cache.tiles || []).some(t => t.kind === 'notfall' && tileVisible(t));
const speakTile = () => { const L = (cache.tiles || []).filter(t => t.kind === 'anfrage'); return L.find(t => t.key === 'sonst') || L.find(t => t.active) || L[0]; };
function maybeSpeak() {
  if (!speakPending || speakEl || !speakOn() || $('dialog[open]')) return;
  const h = location.hash.replace(/^#\/?/, '');
  if (speakOnly() ? h.startsWith('notfall') : h && h !== 'anfragen') return;     // sonst nur auf der Startseite; ein Notfall geht immer vor
  speakPending = false;
  openSpeak();
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    speakHiddenAt = Date.now();
    if (speakSt?.on) speakAbort(); else speakMicRelease();        // App weggelegt: nichts halb Aufgenommenes verschicken, Mikrofon frei
  } else if (speakHiddenAt && Date.now() - speakHiddenAt > 15000) {
    speakPending = true;
    if (speakEl) closeSpeak();
    setTimeout(maybeSpeak, 400);
  }
});
const SPEAK_WAIT = ['Tippen Sie, wenn Sie etwas sagen möchten', 'Dann höre ich zu.'];
function openSpeak(wait) {
  if (!speakTile()) return;
  speakEl = document.createElement('div');
  speakEl.className = 'speak';
  speakEl.setAttribute('role', 'button');
  const only = speakOnly();
  speakEl.innerHTML = `<div class="sbrand" data-brand><span class="fig">${BUTLER}</span><span><b>${esc(APPN)}</b><small>ist bereit</small></span></div>
    <div class="speak-in"><div class="speak-mic">${IC.mic}</div>
    <h1 id="spk-h"></h1><p class="speak-live" id="spk-t"></p><p class="speak-sub" id="spk-s"></p></div>
    ${only ? (speakSos() ? `<button type="button" class="ssos" data-sos>${IC.notfall} Notfall</button>` : '')
      : `<button type="button" class="btn sec speak-home" data-home>${IC.back} Zur Startseite</button>`}`;
  let taps = [];
  document.body.appendChild(speakEl);
  document.body.classList.add('speaking');
  speakEl.addEventListener('click', e => {
    if (e.target.closest('[data-home]')) { e.stopPropagation(); return closeSpeak(); }
    if (e.target.closest('[data-sos]')) {
      // Notfall: Aufnahme verwerfen, wie gewohnt nachfragen; „aus Versehen“ → zurück zum Mikrofon
      e.stopPropagation(); speakAbort();
      speakShow('idle', 'Notfall?', 'Tippen Sie auf den Bildschirm, um etwas zu sagen.');
      sosDialog().then(() => { if (location.hash.startsWith('#/notfall/')) closeSpeak(); }).catch(fail);
      return;
    }
    if (e.target.closest('[data-brand]')) {
      // 5× schnell auf den Butler tippen = zur normalen Startseite (für Thomas, nicht für Oma/Opa gedacht)
      // Version 1.2: ein einzelner Tipp auf den Butler zählt wie überall sonst (aufnehmen/abschicken)
      const t = Date.now(); taps = taps.filter(x => t - x < 3000).concat(t);
      if (taps.length >= 5) { e.stopPropagation(); closeSpeak(); location.hash = '#/'; return; }
      if (taps.length > 1) return;
    }
    if (!speakSt) return;
    if (speakSt.on) return speakSend();
    if (speakSt.state !== 'sending') speakStart();
  });
  speakSt = { on: false, state: 'idle' };
  // Version 10.4: Zurück aus der Startseite → erst warten, aufgenommen wird nach einem Tipp
  if (wait) speakShow('idle', ...SPEAK_WAIT); else speakStart();
}
function closeSpeak() {
  speakAbort();
  speakEl?.remove(); speakEl = null; speakSt = null;
  document.body.classList.remove('speaking');
}
function speakShow(state, h, sub, live = '') {
  if (!speakEl) return;
  if (speakSt) speakSt.state = state;
  speakEl.className = 'speak ' + state;
  $('.speak-mic', speakEl).innerHTML = state === 'done' ? IC.tick : IC.mic;
  $('#spk-h', speakEl).textContent = h;
  $('#spk-s', speakEl).textContent = sub;
  $('#spk-t', speakEl).textContent = live;
}
// Version 1.3.1: Mikrofon und Tonmessung für die ganze Sprech-Sitzung behalten.
// iPhone (vor allem als App auf dem Startbildschirm) liefert nach dem Abschalten und erneuten Anfordern
// des Mikrofons oft eine stumme Spur → zweite Aufnahme blieb leer („Ich habe nichts gehört“).
let speakMic = null, speakAC = null, speakMicTimer = 0;
async function speakMicGet() {
  clearTimeout(speakMicTimer);
  const live = speakMic?.getAudioTracks().some(t => t.readyState === 'live' && !t.muted);
  if (live) return speakMic;
  speakMicRelease();
  speakMic = await navigator.mediaDevices.getUserMedia({ audio: true });
  return speakMic;
}
function speakMicRelease() {
  clearTimeout(speakMicTimer);
  try { speakMic?.getTracks().forEach(t => t.stop()); } catch { }
  speakMic = null;
}
function speakMicLater() { clearTimeout(speakMicTimer); speakMicTimer = setTimeout(speakMicRelease, 3 * 60000); }   // nach 3 Minuten Ruhe Mikrofon freigeben
function speakStop(st) {
  st.on = false; wakeOff();
  clearInterval(st.meter); try { st.src?.disconnect(); } catch { }
  try { st.rec && (st.rec.onend = null, st.rec.stop()); } catch { }
  return new Promise(res => {
    const done = () => { if (st.stream) speakMicLater(); res(); };
    if (st.mr && st.mr.state !== 'inactive') { st.mr.onstop = done; try { st.mr.stop(); } catch { done(); } } else done();
  });
}
// Version 1.2: abgebrochen (App weggelegt) → Anzeige auf „Tippen“, nicht weiter „Ich höre zu“ (sonst startete erst der nächste Tipp die Aufnahme)
function speakAbort() { if (speakSt?.on) { speakStop(speakSt); speakShow('idle', ...SPEAK_WAIT); } speakMicRelease(); }
async function speakStart() {
  const st = speakSt = { on: true, state: 'rec', chunks: [], text: '', interim: '', started: Date.now(), mr: null, rec: null, stream: null };
  speakShow('rec', 'Ich höre zu …', 'Sprechen Sie einfach. Wenn Sie fertig sind, tippen Sie irgendwo auf den Bildschirm.');
  wakeOn();
  try {
    st.stream = await speakMicGet();
    if (!st.on) { speakMicLater(); return; }
    const type = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg'].find(t => window.MediaRecorder?.isTypeSupported?.(t));
    st.mr = new MediaRecorder(st.stream, type ? { mimeType: type } : undefined);
    st.mr.ondataavailable = e => { if (e.data.size) st.chunks.push(e.data); };
    st.mr.start(1000);
    // Version 10.4: hören, ob jemand spricht (Lautstärke am Mikrofon – klappt auch ohne Spracherkennung)
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!speakAC || speakAC.state === 'closed') speakAC = new AC();
      st.actx = speakAC; st.actx.resume?.().catch(() => { });
      const an = st.actx.createAnalyser(); an.fftSize = 1024;
      st.src = st.actx.createMediaStreamSource(st.stream); st.src.connect(an);
      const buf = new Float32Array(an.fftSize);
      st.levelOk = false;
      st.meter = setInterval(() => {
        an.getFloatTimeDomainData(buf);
        let sum = 0; for (let k = 0; k < buf.length; k++) sum += buf[k] * buf[k];
        const rms = Math.sqrt(sum / buf.length);
        if (rms > 0) st.levelOk = true;          // Messung funktioniert
        if (rms > 0.03) st.lastVoice = Date.now();
      }, 250);
    } catch (e) { console.warn('Sprech-Modus: Lautstärke', e); }
  } catch (e) { console.warn('Sprech-Modus: Aufnahme', e); st.mr = null; }
  if (SpeechRec && st.on) {
    const go = () => {
      try {
        const r = st.rec = new SpeechRec();
        r.lang = 'de-DE'; r.continuous = true; r.interimResults = true;
        r.onresult = e => {
          let fin = '', mid = '';
          for (let k = e.resultIndex; k < e.results.length; k++) (e.results[k].isFinal ? (fin += ' ' + e.results[k][0].transcript) : (mid += ' ' + e.results[k][0].transcript));
          if (fin.trim() || mid.trim()) st.lastVoice = Date.now();
          if (fin.trim()) st.text = (st.text + ' ' + fin.trim()).trim();
          st.interim = mid.trim();
          if (speakSt === st && st.on) $('#spk-t', speakEl).textContent = (st.text + ' ' + st.interim).trim();
        };
        r.onerror = ev => {
          console.warn('Sprech-Modus: Spracherkennung', ev.error);
          // Version 1.2: Mitschreiben nicht erlaubt (z. B. ohne Tipp beim Öffnen) → nicht so tun, als würde zugehört
          if (['not-allowed', 'service-not-allowed', 'audio-capture'].includes(ev.error)) {
            st.recDead = true; st.rec = null;
            if (!st.mr && st.on && speakSt === st) {
              st.on = false; wakeOff(); clearInterval(st.idleTimer);
              speakShow('idle', 'Bitte einmal tippen', 'Dann höre ich zu.');
            }
          }
        };
        // manche Geräte hören nach einer Pause auf – dann weiter zuhören, solange aufgenommen wird
        r.onend = () => { if (st.on && speakSt === st && !st.recDead) setTimeout(() => st.on && !st.recDead && go(), 250); };
        r.start();
      } catch (e) { st.rec = null; }
    };
    go();
  }
  // Version 10.4: 30 Sekunden weder Wort noch Stimme → von selbst aufhören, NICHTS verschicken
  st.idleTimer = setInterval(() => {
    if (!st.on || speakSt !== st) return clearInterval(st.idleTimer);
    if (!st.levelOk && !st.rec) return;   // ohne jede Messmöglichkeit nicht abbrechen
    if (Date.now() - (st.lastVoice || st.started) > 30000) {
      clearInterval(st.idleTimer);
      speakStop(st);
      speakShow('idle', ...SPEAK_WAIT);
    }
  }, 1000);
  if (!st.mr && !st.rec) {
    st.on = false; wakeOff();
    speakShow('idle', 'Bitte einmal tippen', 'Dann kann ich zuhören. Klappt es nicht, muss das Mikrofon in den Einstellungen des Geräts erlaubt werden.');
  }
}
async function speakSend() {
  const st = speakSt; if (!st?.on) return;
  speakShow('sending', 'Wird geschickt …', 'Einen Moment bitte.', (st.text + ' ' + st.interim).trim());
  await speakStop(st);
  const text = (st.text + ' ' + (st.interim || '')).replace(/\s+/g, ' ').trim();
  const blob = st.chunks.length ? new Blob(st.chunks, { type: st.mr?.mimeType || 'audio/mp4' }) : null;
  const dur = Date.now() - st.started;
  if (!text && (!blob || dur < 1500)) {
    if (dur >= 1500) speakMicRelease();   // lange aufgenommen, aber nichts angekommen → beim nächsten Mal Mikrofon frisch anfordern
    return speakShow('idle', 'Ich habe nichts gehört', 'Tippen Sie auf den Bildschirm und sprechen Sie noch einmal.');
  }
  const t = speakTile();
  let audio = null;
  try { if (blob) audio = await uploadVoice(blob); } catch (e) { console.warn('Sprech-Modus: Ton hochladen', e); }
  if (!text && !audio) return speakShow('error', 'Das hat leider nicht geklappt', 'Bitte tippen Sie und versuchen Sie es noch einmal.');
  const title = text ? (text.length > 80 ? text.slice(0, 78).replace(/\s+\S*$/, '') + ' …' : text) : 'Sprachnachricht';
  try {
    await rpc('create_request', { p_type: t.key, p_title: title.slice(0, 140), p_note: text.slice(0, 1000), p_due_kind: 'woche', p_due_date: null, p_depart_at: null,
      p_store: null, p_target_group: null, p_target_person: null, p_for: null, p_audio: audio });
  } catch (e) {
    console.warn('Sprech-Modus: senden', e);
    return speakShow('error', 'Das hat leider nicht geklappt', 'Bitte prüfen Sie das Internet und tippen Sie, um es noch einmal zu sagen.');
  }
  try { navigator.vibrate?.(120); } catch { }
  speakShow('done', 'Abgeschickt', 'Ihre Helfer sind benachrichtigt. Möchten Sie noch etwas sagen? Dann tippen Sie einfach noch einmal.', text);
  softRefresh();
}

/* ---------- Töne (nur solange die App offen ist) ---------- */
const SOUND_KEY = 'butler-sound';
const SOUNDS = {
  glocke: ['Glocke', [[880, 0, .5], [1320, .02, .5]]],
  gong: ['Gong', [[392, 0, 1.4], [523, .25, 1.4]]],
  pling: ['Pling', [[1568, 0, .18], [2093, .14, .3]]],
  melodie: ['Melodie', [[659, 0, .2], [784, .2, .2], [988, .4, .35]]],
  aus: ['Kein Ton', []]
};
const soundChoice = () => store.get(SOUND_KEY, 'glocke');
let audioCtx = null;
function playSound(kind, force) {
  const notes = SOUNDS[kind]?.[1] || [];
  if (!notes.length) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const t0 = audioCtx.currentTime + .02;
    notes.forEach(([f, at, dur]) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0, t0 + at); g.gain.linearRampToValueAtTime(.35, t0 + at + .02); g.gain.exponentialRampToValueAtTime(.001, t0 + at + dur);
      o.connect(g).connect(audioCtx.destination); o.start(t0 + at); o.stop(t0 + at + dur + .05);
    });
  } catch (e) { if (force) toast('Ton geht auf diesem Gerät nicht.', true); }
}
// iPhone/iPad: Ton erst nach dem ersten Tippen erlaubt
document.addEventListener('pointerdown', () => { if (!audioCtx) try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch { } }, { once: true });
function soundFor(ev) {
  if (!me || document.hidden) return;
  const n = ev.new || {}, o = ev.old || {};
  if (!n.id || n.status === o.status && ev.eventType !== 'INSERT') return;
  const kind = soundChoice();
  if (isParent()) {
    if (['uebernommen', 'gemeldet'].includes(n.status) && n.status !== o.status) playSound(kind);
  } else if (n.status === 'offen' && n.created_by !== me.id && n.entered_by !== me.id && (n.type === 'notfall' || isForMe(n))) {
    playSound(kind);
    if (n.type === 'notfall') { setTimeout(() => playSound(kind), 900); setTimeout(() => playSound(kind), 1800); }
  } else if (n.status === 'gemeldet' && (n.created_by === me.id || n.entered_by === me.id)) playSound(kind);
}

/* ---------- Wetter (Open-Meteo, ohne Schlüssel) ---------- */
const WX = [[0, '☀️', 'Sonnig'], [1, '🌤️', 'Meist sonnig'], [2, '⛅', 'Teils bewölkt'], [3, '☁️', 'Bewölkt'], [45, '🌫️', 'Nebel'], [48, '🌫️', 'Nebel mit Reif'],
  [51, '🌦️', 'Nieselregen'], [53, '🌦️', 'Nieselregen'], [55, '🌧️', 'Starker Niesel'], [56, '🌧️', 'Gefrierender Niesel'], [57, '🌧️', 'Gefrierender Niesel'],
  [61, '🌦️', 'Leichter Regen'], [63, '🌧️', 'Regen'], [65, '🌧️', 'Starker Regen'], [66, '🌧️', 'Eisregen – Vorsicht, glatt!'], [67, '🌧️', 'Eisregen – Vorsicht, glatt!'],
  [71, '🌨️', 'Leichter Schnee'], [73, '🌨️', 'Schnee'], [75, '❄️', 'Starker Schnee'], [77, '🌨️', 'Schneegriesel'], [80, '🌦️', 'Regenschauer'], [81, '🌧️', 'Regenschauer'],
  [82, '⛈️', 'Heftige Schauer'], [85, '🌨️', 'Schneeschauer'], [86, '❄️', 'Schneeschauer'], [95, '⛈️', 'Gewitter'], [96, '⛈️', 'Gewitter mit Hagel'], [99, '⛈️', 'Gewitter mit Hagel']];
const wxOf = c => WX.find(w => w[0] === c) || WX.findLast(w => w[0] <= c) || WX[0];
let wxCache = null;
async function loadWeather(el) {
  if (!el) return;
  const { lat, lon, place } = el.dataset;
  try {
    if (!wxCache || wxCache.key !== lat + lon || wxCache.until < Date.now()) {
      const u = `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(lat)}&longitude=${encodeURIComponent(lon)}&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=Europe%2FBerlin&forecast_days=3`;
      const j = await (await fetch(u)).json();
      wxCache = { key: lat + lon, until: Date.now() + 30 * 60e3, j };
    }
    const j = wxCache.j, c = j.current, d = j.daily;
    const [, emo, txt] = wxOf(c.weather_code);
    const days = d.time.map((t, i) => ({ t, code: d.weather_code[i], max: Math.round(d.temperature_2m_max[i]), min: Math.round(d.temperature_2m_min[i]), rain: d.precipitation_probability_max[i] }));
    const tip = c.temperature_2m <= 1 ? 'Draußen kann es glatt sein.' : days[0].rain >= 60 ? 'Heute an den Regenschirm denken.' : c.temperature_2m >= 28 ? 'Heute viel trinken!' : '';
    el.innerHTML = `<div class="wxnow"><span class="wxe" aria-hidden="true">${emo}</span><div><b class="wxt">${Math.round(c.temperature_2m)}°</b><div>${esc(txt)}${place ? ' in ' + esc(place) : ''}</div>
      <small class="muted">Heute ${days[0].min}° bis ${days[0].max}°, Regen ${days[0].rain ?? 0} %</small></div></div>
      ${tip ? `<p class="wxtip">${esc(tip)}</p>` : ''}
      <div class="wxdays">${days.slice(1).map(x => `<span>${esc(new Date(x.t + 'T12:00').toLocaleDateString('de-DE', { weekday: 'long' }))} ${wxOf(x.code)[1]} ${x.min}°/${x.max}°</span>`).join('')}</div>`;
  } catch (e) { el.innerHTML = '<span class="muted">Das Wetter ist gerade nicht abrufbar.</span>'; }
}

/* ---------- Abfallkalender ---------- */
async function nextWaste(days = 1, from = todayKey()) {
  const [bins, dates] = await Promise.all([q(sb.from('waste_bins').select('*').eq('active', true).order('sort')), q(sb.from('waste_dates').select('*').gte('day', from).order('day').limit(200))]);
  const byDay = {};
  dates.forEach(d => { const b = bins.find(x => x.id === d.bin_id); if (b) (byDay[d.day] ||= []).push(b); });
  return Object.entries(byDay).slice(0, days).map(([day, bs]) => ({ day, bins: bs }));
}
async function renderWaste() {
  const list = await nextWaste(12);
  const t = tileOf('abfall');
  app().innerHTML = header('Abfallkalender', isParent() ? '#/' : isAdmin() ? '#/admin' : '#/') + `<main class="wrap" style="max-width:720px"><div class="stack">
    <h1>Wann wird abgeholt?</h1>
    <p class="muted">Am Abend vorher${t?.fields?.remind ? ' um ' + esc(t.fields.remind) + ' Uhr' : ''} kommt eine Erinnerung.</p>
    ${list.length ? list.map((w, i) => `<div class="card wasteday ${i === 0 ? 'next' : ''}"><b>${esc(fmtDay(w.day + 'T12:00'))}</b><span class="muted">${esc(new Date(w.day + 'T12:00').toLocaleDateString('de-DE'))}</span>
      <div class="bins">${w.bins.map(b => `<span class="bin" style="--c:${esc(b.color)}">${esc(b.name)}</span>`).join('')}</div></div>`).join('')
      : `<div class="card empty">Noch keine Abholtermine eingetragen.${isAdmin() ? ' <a href="#/admin/abfall">Jetzt eintragen</a>' : ' Das macht der Admin.'}</div>`}
    ${isAdmin() ? `<a class="btn sec" href="#/admin/abfall">Termine bearbeiten</a>` : ''}
  </div></main>` + (isParent() ? '' : tabs(isAdmin() ? 'admin' : 'offen'));
  bindHeader();
}

/* ---------- Wichtige Nummern ---------- */
async function renderContacts() {
  const rows = await q(sb.from('contacts').select('*').order('sort').order('name'));
  const edit = isAdmin() || isParent();
  const fam = Object.values(cache.people).filter(p => p.active && p.phone && p.id !== me.id);
  app().innerHTML = header('Wichtige Nummern', isParent() ? '#/' : isAdmin() ? '#/admin' : '#/') + `<main class="wrap" style="max-width:720px"><div class="stack">
    <div class="row between"><h1>Wichtige Nummern</h1>${edit ? `<button class="btn" data-new>Neue Nummer</button>` : ''}</div>
    <div class="list">${rows.map(c => `<div class="card contact">
      <div class="grow"><b>${esc(c.name)}</b>${c.info ? `<br><small class="muted">${esc(c.info)}</small>` : ''}</div>
      ${c.phone ? `<a class="btn ok" href="tel:${esc(c.phone.replace(/[^0-9+]/g, ''))}">${IC.phone} ${esc(c.phone)}</a>` : ''}
      ${edit ? `<button class="iconbtn" data-edit="${c.id}" aria-label="Bearbeiten">${IC.gear}</button>` : ''}</div>`).join('') || '<div class="card empty">Noch keine Nummern.</div>'}</div>
    ${fam.length ? `<h2 style="margin-top:24px">Familie und Helfer</h2><div class="list">${fam.map(p => `<div class="card contact"><div class="grow"><b>${esc(p.display_name)}</b></div>
      <a class="btn sec" href="tel:${esc(p.phone.replace(/[^0-9+]/g, ''))}">${IC.phone} Anrufen</a></div>`).join('')}</div>` : ''}
  </div></main>` + (isParent() ? '' : tabs(isAdmin() ? 'admin' : 'offen'));
  bindHeader();
  app().onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if ('new' in b.dataset) contactDialog(null);
    if (b.dataset.edit) contactDialog(rows.find(c => c.id === +b.dataset.edit));
  };
}
function contactDialog(c) {
  const d = dialog(`<form method="dialog"><div class="db"><h2>${c ? 'Nummer ändern' : 'Neue Nummer'}</h2>
    <label class="f" for="cn">Name</label><input class="in-f" id="cn" required maxlength="80" value="${esc(c?.name || '')}" placeholder="z. B. Hausarzt Dr. Müller">
    <label class="f" for="ci">Hinweis (freiwillig)</label><input class="in-f" id="ci" maxlength="120" value="${esc(c?.info || '')}" placeholder="z. B. Sprechstunde Mo–Fr 8–12 Uhr">
    <label class="f" for="cp">Telefonnummer</label><input class="in-f" id="cp" type="tel" maxlength="40" value="${esc(c?.phone || '')}">
    <label class="f" for="cs">Reihenfolge (kleine Zahl = weiter oben)</label><input class="in-f" id="cs" type="number" value="${c?.sort ?? 100}">
    ${c ? `<button type="button" class="btn red small" data-del style="margin-top:14px">Löschen</button>` : ''}</div>
    <div class="df"><button class="btn ghost" value="0" formnovalidate>Abbrechen</button><button class="btn" value="1">Speichern</button></div></form>`);
  d.addEventListener('click', async e => {
    if (!e.target.closest('[data-del]')) return;
    if (!(await ask(c.name + ' löschen?', '', 'Löschen', 'Abbrechen', true))) return;
    try { await q(sb.from('contacts').delete().eq('id', c.id)); d.close(); route(true); } catch (err) { fail(err); }
  });
  d.querySelector('form').addEventListener('submit', async e => {
    if (e.submitter?.value !== '1') return;
    e.preventDefault();
    const row = { name: d.querySelector('#cn').value.trim(), info: d.querySelector('#ci').value.trim(), phone: d.querySelector('#cp').value.trim(), sort: +d.querySelector('#cs').value || 100 };
    try { if (c) await q(sb.from('contacts').update(row).eq('id', c.id)); else await q(sb.from('contacts').insert(row)); d.close(); toast('Gespeichert.'); route(true); } catch (err) { fail(err); }
  });
}

/* ---------- Dokumente ---------- */
async function renderDocs() {
  const rows = await q(sb.from('documents').select('*').order('created_at', { ascending: false }));
  app().innerHTML = header('Dokumente', isParent() ? '#/' : isAdmin() ? '#/admin' : '#/') + `<main class="wrap" style="max-width:760px"><div class="stack">
    <div class="row between"><h1>Dokumente</h1>${isAdmin() ? `<button class="btn" data-new>Hochladen</button>` : ''}</div>
    ${isAdmin() ? `<p class="muted">Oma, Opa und der Admin sehen alle Dokumente. Helfer sehen nur die, bei denen „Auch für Helfer“ angehakt ist.</p>` : ''}
    <div class="list">${rows.map(d => `<div class="card contact"><span class="ic docic">${IC.doc}</span><div class="grow"><b>${esc(d.title)}</b><br><small class="muted">${esc(fmtDate(d.created_at))}${d.size ? ' · ' + Math.max(1, Math.round(d.size / 1024)) + ' KB' : ''}${isAdmin() && d.for_helpers ? ' · auch für Helfer' : ''}</small></div>
      <button class="btn sec" data-open="${d.id}">Öffnen</button>${isAdmin() ? `<button class="iconbtn" data-del="${d.id}" aria-label="Löschen">${IC.trash}</button>` : ''}</div>`).join('') || '<div class="card empty">Noch keine Dokumente.</div>'}</div>
  </div></main>` + (isParent() ? '' : tabs(isAdmin() ? 'admin' : 'offen'));
  bindHeader();
  app().onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    try {
      if (b.dataset.open) { const d = rows.find(x => x.id === +b.dataset.open); const w = window.open('', '_blank'); const u = await signedUrl(d.path); if (w) w.location = u; else location.href = u; }
      if (b.dataset.del) {
        const d = rows.find(x => x.id === +b.dataset.del);
        if (!(await ask(d.title + ' löschen?', 'Das Dokument ist danach weg.', 'Löschen', 'Abbrechen', true))) return;
        await sb.storage.from('butler').remove([d.path]); await q(sb.from('documents').delete().eq('id', d.id)); route(true);
      }
      if ('new' in b.dataset) {
        const d = dialog(`<form method="dialog"><div class="db"><h2>Dokument hochladen</h2>
          <label class="f" for="df">Datei (PDF oder Foto, höchstens 15 MB)</label><input class="in-f" id="df" type="file" accept="application/pdf,image/*" required>
          <label class="f" for="dt">Titel</label><input class="in-f" id="dt" required maxlength="120" placeholder="z. B. Versichertenkarte Oma">
          <label class="check"><input type="checkbox" id="dh"> Auch für Helfer sichtbar</label></div>
          <div class="df"><button class="btn ghost" value="0" formnovalidate>Abbrechen</button><button class="btn" value="1">Hochladen</button></div></form>`);
        d.querySelector('#df').onchange = ev => { const f = ev.target.files[0]; if (f && !d.querySelector('#dt').value) d.querySelector('#dt').value = f.name.replace(/\.[^.]+$/, ''); };
        d.querySelector('form').addEventListener('submit', async ev => {
          if (ev.submitter?.value !== '1') return;
          ev.preventDefault();
          const f = d.querySelector('#df').files[0];
          if (!f) return;
          if (f.size > 15 * 1024 * 1024) return toast('Die Datei ist größer als 15 MB.', true);
          ev.submitter.disabled = true;
          try {
            const ext = (f.name.match(/\.([a-z0-9]{1,5})$/i)?.[1] || 'bin').toLowerCase();
            const path = await uploadFile(`docs/${rid()}.${ext}`, f, f.type);
            await q(sb.from('documents').insert({ title: d.querySelector('#dt').value.trim(), path, mime: f.type, size: f.size, for_helpers: d.querySelector('#dh').checked }));
            d.close(); toast('Hochgeladen.'); route(true);
          } catch (err) { fail(err); ev.submitter.disabled = false; }
        });
      }
    } catch (err) { fail(err); }
  };
}

/* ---------- Fotowand und Diashow ---------- */
async function latestPhoto() {
  const rows = (await q(sb.from('photos').select('*').order('created_at', { ascending: false }).limit(5))).filter(r => r.approved !== false);
  if (!rows.length) return null;
  try { return { ...rows[0], url: await signedUrl(rows[0].path) }; } catch { return null; }
}
async function renderPhotos() {
  const [all, mem] = await Promise.all([q(sb.from('photos').select('*').order('created_at', { ascending: false }).limit(120)),
    setting('stories_on') ? q(sb.from('stories').select('*').not('answered_at', 'is', null).order('answered_at', { ascending: false }).limit(40)) : []]);
  const canApprove = canApprovePhotos();
  // Version 9: Fotos mit Freigabe – erst sichtbar, wenn Oma/Opa oder der Admin sie freigeben
  const pending = all.filter(r => r.approved === false && (canApprove || r.created_by === me.id));
  const rows = all.filter(r => r.approved !== false);
  const urls = all.length ? await signedUrls(all.map(r => r.path)).catch(() => ({})) : {};
  const murls = await storyMedia(mem);
  const canDel = r => r.created_by === me.id || isAdmin() || isParent();
  const fig = (r, k, wait) => `<figure class="ph ${wait ? 'wait' : ''}"><div class="phbox" style="--phbg:url(&quot;${esc(urls[r.path] || '')}&quot;)"><img src="${esc(urls[r.path] || '')}" alt="${esc(r.caption)}" loading="lazy" ${wait ? '' : `data-big="${k}"`}></div>
      <figcaption>${wait ? `<span class="pill warn">Wartet auf Freigabe</span><br>` : ''}${r.caption ? esc(r.caption) + '<br>' : ''}<small class="muted">${esc(name(r.created_by))}, ${ago(r.created_at)}</small>${canDel(r) ? `<button class="iconbtn" data-del="${r.id}" aria-label="Foto löschen">${IC.trash}</button>` : ''}
      ${wait && canApprove ? `<div class="row" style="margin-top:8px"><button class="btn ok small" data-ok="${r.id}">${IC.tick} Freigeben</button></div>` : ''}</figcaption></figure>`;
  app().innerHTML = header('Fotowand', isParent() ? '#/' : isAdmin() ? '#/admin' : '#/') + `<main class="wrap"><div class="stack">
    <div class="row between"><h1>Fotowand</h1><div class="row">${rows.length ? `<a class="btn sec" href="#/diashow">${IC.play} Diashow</a>` : ''}<button class="btn" data-up>${IC.cam} Foto teilen</button></div></div>
    ${!isParent() ? `<p class="muted">Fotos hier sehen Oma und Opa auf ihrer Startseite und in der Diashow.${setting('stories_on') ? ` Unter <a href="#/geschichten">„Geschichten sammeln“</a> hältst du fest, was Oma und Opa erzählen. Das erscheint hier als Erinnerung.` : ''}</p>` : ''}
    ${pending.length ? `<h2>${canApprove ? 'Bitte freigeben' : 'Wartet auf Freigabe'}</h2><div class="photos">${pending.map(r => fig(r, 0, true)).join('')}</div><h2 style="margin-top:10px">Fotos</h2>` : ''}
    ${mem.length ? `<h2>${IC.book} Erinnerungen</h2><div class="memories">${mem.map(st => storyCard(st, murls, isAdmin())).join('')}</div><h2 style="margin-top:10px">Fotos</h2>` : ''}
    <div class="photos">${rows.map((r, k) => fig(r, k, false)).join('') || `<div class="card empty"><span class="fig">${BUTLER}</span>Noch keine Fotos. ${isParent() ? 'Die Familie kann hier Bilder teilen.' : 'Mach den Anfang!'}</div>`}</div>
  </div></main>` + (isParent() ? '' : tabs(isAdmin() ? 'admin' : 'offen'));
  bindHeader();
  app().onclick = async e => {
    const b = e.target.closest('button, [data-big]'); if (!b) return;
    try {
      if (b.dataset.big) return photoBig(rows, urls, +b.dataset.big);
      if (b.dataset.sdel) { if (!(await ask('Erinnerung löschen?', '', 'Löschen', 'Abbrechen', true))) return; await q(sb.from('stories').delete().eq('id', +b.dataset.sdel)); return route(true); }
      if (b.dataset.ok) { await rpc('approve_photo', { p_id: +b.dataset.ok }); toast('Freigegeben. Das Foto ist jetzt auf der Fotowand.'); return route(true); }
      if (b.dataset.del) {
        const r = all.find(x => x.id === +b.dataset.del);
        if (!(await ask('Foto wirklich löschen?', 'Das Foto verschwindet für alle von der Fotowand.', 'Ja, löschen', 'Abbrechen', true))) return;
        await q(sb.from('photos').delete().eq('id', r.id)); sb.storage.from('butler').remove([r.path]).catch(() => { }); toast('Gelöscht.'); route(true);
      }
      if ('up' in b.dataset) photoDialog();
    } catch (err) { fail(err); }
  };
}
// Version 9: Foto groß ansehen (ohne Browser-Vollbild), mit Weiterblättern
function photoBig(rows, urls, i) {
  const d = dialog(`<div class="phbig"><img alt=""><div class="cap"></div>
    <button class="sbtn prev" data-s="-1" aria-label="Vorheriges Foto">‹</button><button class="sbtn next" data-s="1" aria-label="Nächstes Foto">›</button>
    <button class="sbtn close" data-x aria-label="Schließen">×</button></div>`);
  d.classList.add('bigdlg');
  const show = () => { const r = rows[i]; d.querySelector('img').src = urls[r.path] || ''; d.querySelector('.cap').innerHTML = `${r.caption ? esc(r.caption) + ' · ' : ''}${esc(name(r.created_by))}, ${ago(r.created_at)}`; };
  show();
  if (rows.length < 2) d.querySelectorAll('[data-s]').forEach(x => x.remove());
  let sx = null;
  d.addEventListener('pointerdown', e => { sx = e.clientX; });
  d.addEventListener('pointerup', e => { if (sx !== null && Math.abs(e.clientX - sx) > 60 && rows.length > 1) { i = (i + (e.clientX < sx ? 1 : -1) + rows.length) % rows.length; show(); } sx = null; });
  d.addEventListener('click', e => {
    if (e.target.closest('[data-x]')) return d.close();
    const b = e.target.closest('[data-s]'); if (b) { i = (i + +b.dataset.s + rows.length) % rows.length; show(); }
  });
}
// Version 9: beim Hochladen den Ausschnitt wählen (ganzes Foto, Quadrat, Hochformat, Querformat), Rahmen verschiebbar
function photoDialog() {
  const d = dialog(`<form method="dialog"><div class="db"><h2>Foto teilen</h2>
    <label class="f" for="pf">Foto auswählen oder aufnehmen</label><input class="in-f" id="pf" type="file" accept="image/*" required>
    <div id="cropui" style="display:none">
      <label class="f">Ausschnitt</label><div class="chips" id="cropk">${[[0, 'Ganzes Foto'], [1, 'Quadrat'], [0.75, 'Hochformat'], [4 / 3, 'Querformat']].map(([v, l], k) => `<button type="button" class="chip" data-r="${v}" aria-pressed="${!k}">${l}</button>`).join('')}</div>
      <div class="cropwrap"><img id="pv" alt=""><div class="cropfr" id="cfr" hidden></div></div>
      <div id="czoom" hidden><label class="f" for="cz">Größe des Ausschnitts</label><input type="range" id="cz" min="40" max="100" value="100" style="width:100%"></div>
      <p class="muted" id="chint" hidden style="font-size:.85em">Den hellen Rahmen mit dem Finger oder der Maus verschieben.</p>
    </div>
    <label class="f" for="pc">Ein Satz dazu (freiwillig)</label><input class="in-f" id="pc" maxlength="200" placeholder="z. B. Mia beim Reiten"></div>
    <div class="df"><button class="btn ghost" value="0" formnovalidate>Abbrechen</button><button class="btn" value="1">Teilen</button></div></form>`);
  let blob = null, img = null, ratio = 0, scale = 1, pos = { x: .5, y: .5 };
  const pv = d.querySelector('#pv'), fr = d.querySelector('#cfr');
  const frame = () => { // Ausschnitt in Bildpunkten des Fotos
    const iw = img.naturalWidth, ih = img.naturalHeight;
    let fw = Math.min(iw, ih * ratio), fh = fw / ratio;
    fw *= scale; fh *= scale;
    return { x: (iw - fw) * pos.x, y: (ih - fh) * pos.y, w: fw, h: fh, iw, ih };
  };
  const draw = () => {
    const on = !!ratio && !!img;
    fr.hidden = d.querySelector('#czoom').hidden = d.querySelector('#chint').hidden = !on;
    if (!on) return;
    const f = frame();
    Object.assign(fr.style, { left: f.x / f.iw * 100 + '%', top: f.y / f.ih * 100 + '%', width: f.w / f.iw * 100 + '%', height: f.h / f.ih * 100 + '%' });
  };
  d.querySelector('#pf').onchange = async ev => {
    const f = ev.target.files[0]; if (!f) return;
    try {
      blob = await shrinkImage(f);
      pv.src = URL.createObjectURL(blob);
      await new Promise((res, rej) => { pv.onload = res; pv.onerror = rej; });
      img = pv; d.querySelector('#cropui').style.display = ''; draw();
    } catch (err) { fail(err); }
  };
  d.querySelector('#cropk').addEventListener('click', e => {
    const b = e.target.closest('[data-r]'); if (!b) return;
    d.querySelectorAll('#cropk .chip').forEach(c => c.setAttribute('aria-pressed', c === b));
    ratio = +b.dataset.r; draw();
  });
  d.querySelector('#cz').oninput = e => { scale = +e.target.value / 100; draw(); };
  let drag = null;
  fr.addEventListener('pointerdown', e => { e.preventDefault(); fr.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, p: { ...pos } }; });
  fr.addEventListener('pointermove', e => {
    if (!drag) return;
    const f = frame(), W = pv.clientWidth, H = pv.clientHeight;
    const freeX = W * (1 - f.w / f.iw), freeY = H * (1 - f.h / f.ih);
    pos.x = freeX > 1 ? Math.min(1, Math.max(0, drag.p.x + (e.clientX - drag.x) / freeX)) : .5;
    pos.y = freeY > 1 ? Math.min(1, Math.max(0, drag.p.y + (e.clientY - drag.y) / freeY)) : .5;
    draw();
  });
  const end = () => { drag = null; };
  fr.addEventListener('pointerup', end); fr.addEventListener('pointercancel', end);
  const cropped = () => new Promise((res, rej) => {
    if (!ratio) return res(blob);
    const f = frame(), c = document.createElement('canvas');
    c.width = Math.round(f.w); c.height = Math.round(f.h);
    c.getContext('2d').drawImage(img, f.x, f.y, f.w, f.h, 0, 0, c.width, c.height);
    c.toBlob(b => b ? res(b) : rej(new Error('Ausschnitt konnte nicht erstellt werden')), 'image/jpeg', .88);
  });
  d.querySelector('form').addEventListener('submit', async ev => {
    if (ev.submitter?.value !== '1') return;
    ev.preventDefault();
    if (!blob) return toast('Bitte erst ein Foto auswählen.', true);
    const btn = ev.submitter; btn.disabled = true;
    try {
      const up = await cropped();
      const path = await uploadFile(`fotos/${me.id}/${rid()}.jpg`, up, 'image/jpeg');
      const ph = await rpc('add_photo', { p_path: path, p_caption: d.querySelector('#pc').value.trim() });
      d.close(); confetti();
      toast(ph?.approved === false ? 'Danke! Das Foto erscheint, sobald es freigegeben ist.' : isParent() ? 'Geteilt.' : 'Geteilt! Oma und Opa freuen sich.'); route(true);
    } catch (err) { fail(err); btn.disabled = false; }
  });
}
let slideTimer = null;
async function renderSlideshow() {
  const start = +(location.hash.split('/')[2] || 0);
  const rows = (await q(sb.from('photos').select('*').order('created_at', { ascending: false }).limit(120))).filter(r => r.approved !== false);
  if (!rows.length) { location.hash = '#/fotos'; return; }
  const urls = await signedUrls(rows.map(r => r.path));
  let i = Math.min(Math.max(0, start), rows.length - 1);
  app().innerHTML = `<div class="slides" role="dialog" aria-label="Diashow"><img id="si" alt=""><div class="cap" id="sc"></div>
    <button class="sbtn prev" data-s="-1" aria-label="Vorheriges Foto">‹</button><button class="sbtn next" data-s="1" aria-label="Nächstes Foto">›</button>
    <a class="sbtn close" href="#/fotos" aria-label="Diashow beenden">×</a></div>`;
  const show = () => {
    const r = rows[i]; $('#si').src = urls[r.path];
    $('#sc').innerHTML = `${r.caption ? esc(r.caption) + ' · ' : ''}${esc(name(r.created_by))}`;
  };
  show();
  clearInterval(slideTimer);
  slideTimer = setInterval(() => { if (!$('.slides')) return clearInterval(slideTimer); i = (i + 1) % rows.length; show(); }, 8000);
  app().onclick = e => { const b = e.target.closest('[data-s]'); if (!b) return; i = (i + +b.dataset.s + rows.length) % rows.length; show(); };
  try { await (document.documentElement.requestFullscreen?.() || Promise.resolve()); } catch { }
  try { await navigator.wakeLock?.request('screen'); } catch { }
}

/* ---------- Danke sagen (Version 5) ---------- */
async function thanksDialog(r) {
  if (!r?.assignee || r.thanked_at) return;
  const bonus = +setting('thanks_bonus', 5) || 0;
  let gets = bonus > 0;

  const who = name(r.assignee);
  // Ein Tipp genügt: das Dankeschön geht sofort raus (ohne Text oder Sprachnachricht)
  const d = dialog(`<form method="dialog"><div class="db center-text thanks">
    ${avatar(r.assignee, 110)}
    <h2>${esc(who)} Danke sagen?</h2>
    <p class="muted">„${esc(r.title)}“ ist erledigt.${gets ? ` ${esc(who)} bekommt dafür ${bonus} Bonuspunkte.` : ''}</p></div>
    <div class="df"><button class="btn ghost" value="0" formnovalidate>Später</button><button class="btn ok big" value="1">${IC.heart} Danke sagen</button></div></form>`);
  d.querySelector('form').addEventListener('submit', async ev => {
    if (ev.submitter?.value !== '1') return;
    ev.preventDefault(); ev.submitter.disabled = true;
    try {
      await rpc('say_thanks', { p_id: r.id });
      d.close(); confetti(); toast(`${who} bekommt Ihr Dankeschön. ♥`);
      // Version 7: danach zurück zur Startseite
      if (location.hash.replace(/^#\/?/, '') === '') route(true); else location.hash = '#/';
    } catch (err) { fail(err); ev.submitter.disabled = false; }
  });
}

/* ---------- Geschichten-Fragen (Version 5) ---------- */
function storyQuestions() {
  const off = new Set(setting('story_off', []) || []);
  const extra = (setting('story_extra', []) || []).filter(x => typeof x === 'string' && x.trim()).map((text, j) => ({ cat: 'Eigene Fragen', text: text.trim(), i: 'x' + j }));
  return [...STORY_Q.filter(x => !off.has(x.i)), ...extra];
}
// Der Helfer hat Oma oder Opa persönlich gefragt und hält die Antwort fest
function recordStoryDialog(question, person) {
  if (!person) return toast('Es gibt noch keine Oma und keinen Opa in der App.', true);
  const d = dialog(`<form method="dialog"><div class="db"><small class="muted">Antwort von ${esc(name(person))} festhalten</small>
    <label class="f" for="sq">Die Frage</label><textarea class="in-f" id="sq" maxlength="300" rows="2" required>${esc(question || '')}</textarea>
    <p class="muted">Am besten direkt beim Erzählen aufnehmen (mit Erlaubnis). Oder kurz aufschreiben.</p>
    ${voiceBox()}
    <label class="f" for="sa">Aufschreiben</label><textarea class="in-f" id="sa" maxlength="5000" rows="4"></textarea>
    <label class="f" for="sp">Ein Foto dazu (freiwillig, z. B. ein altes Bild)</label><input class="in-f" id="sp" type="file" accept="image/*">
    <img id="spv" alt="" style="display:none;width:100%;border-radius:14px;margin-top:10px"></div>
    <div class="df"><button class="btn ghost" value="0" formnovalidate>Abbrechen</button><button class="btn" value="1">${IC.tick} Speichern</button></div></form>`);
  const voice = bindVoice(d, d.querySelector('#sa'));
  let photo = null;
  d.querySelector('#sp').onchange = async ev => {
    const f = ev.target.files[0]; if (!f) return;
    try { photo = await shrinkImage(f); const pv = d.querySelector('#spv'); pv.src = URL.createObjectURL(photo); pv.style.display = ''; } catch (err) { fail(err); }
  };
  d.querySelector('form').addEventListener('submit', async ev => {
    if (ev.submitter?.value !== '1') { if (voice?.on) voice.stop(); return; }
    ev.preventDefault();
    if (voice?.on) await voice.stop();
    const qtext = d.querySelector('#sq').value.trim(), text = d.querySelector('#sa').value.trim();
    if (qtext.length < 3) return toast('Bitte die Frage angeben.', true);
    if (!text && !voice?.blob && !photo) return toast('Bitte aufnehmen, aufschreiben oder ein Foto wählen.', true);
    ev.submitter.disabled = true;
    try {
      const audio = voice?.blob ? await uploadVoice(voice.blob) : null;
      const pic = photo ? await uploadFile(`story/${me.id}/${rid()}.jpg`, photo, 'image/jpeg') : null;
      await rpc('record_story', { p_person: person, p_question: qtext, p_text: text, p_audio: audio, p_photo: pic });
      d.close(); confetti(); toast('Gespeichert! Die Erinnerung ist jetzt auf der Fotowand.'); storyPick = null; route(true);
    } catch (err) { fail(err); ev.submitter.disabled = false; }
  });
}
async function storyMedia(rows) {
  const paths = rows.flatMap(r => [r.audio_path, r.photo_path]).filter(Boolean);
  return paths.length ? signedUrls(paths).catch(() => ({})) : {};
}
function storyCard(st, urls, del) {
  return `<div class="card memory"><div class="row between"><small class="muted">${esc(name(st.asked_by))} hat gefragt</small>${del ? `<button class="iconbtn" data-sdel="${st.id}" aria-label="Erinnerung löschen">${IC.trash}</button>` : ''}</div>
    <h3>${esc(st.question)}</h3>
    ${st.photo_path && urls[st.photo_path] ? `<img src="${esc(urls[st.photo_path])}" alt="" loading="lazy">` : ''}
    ${st.answer ? `<p style="white-space:pre-wrap">${esc(st.answer)}</p>` : ''}
    ${st.audio_path && urls[st.audio_path] ? `<audio controls preload="none" src="${esc(urls[st.audio_path])}" style="width:100%"></audio>` : ''}
    <small class="muted">${esc(name(st.person))} erzählt · ${esc(fmtDate(st.answered_at))}</small></div>`;
}
let storyFor = null, storyPick = null;
async function renderStories() {
  if (!setting('stories_on') && !isAdmin()) { location.hash = '#/'; return; }
  const rows = await q(sb.from('stories').select('*').not('answered_at', 'is', null).order('answered_at', { ascending: false }).limit(200));
  const back = isParent() ? '#/' : isAdmin() ? '#/admin' : '#/';
  if (isParent()) {
    // Oma und Opa sehen keine Fragen, nur die festgehaltenen Erinnerungen
    const done = rows.slice(0, 40);
    const urls = await storyMedia(done);
    app().innerHTML = header('Erinnerungen', back) + `<main class="wrap" style="max-width:760px"><div class="stack">
      <h1>Ihre Geschichten</h1>
      ${done.length ? done.map(st => storyCard(st, urls)).join('') : `<div class="card empty">Noch keine Erinnerungen. Wenn Ihnen jemand eine Geschichte entlockt, erscheint sie hier.</div>`}
    </div></main>`;
    bindHeader();
    return;
  }
  const ps = parentsList();
  if (!ps.some(p => p.id === storyFor)) storyFor = ps[0]?.id || null;
  const L = storyQuestions();
  if (!storyPick || !L.some(x => x.i === storyPick.i)) storyPick = L[Math.floor(Math.random() * L.length)] || null;
  const mine = rows.filter(r => r.asked_by === me.id).slice(0, 30);
  const cats = [...new Set(L.map(x => x.cat))];
  app().innerHTML = header('Geschichten sammeln', back) + `<main class="wrap" style="max-width:820px"><div class="stack">
    <h1>Geschichten sammeln</h1>
    ${!setting('stories_on') ? `<div class="card forbox">Geschichten sind ausgeschaltet. Einschalten unter Verwalten → Weitere Funktionen.</div>` : ''}
    <p class="muted">Frag Oma oder Opa beim nächsten Besuch oder am Telefon. Die Ideen unten helfen beim Erzählen. Danach hältst du die Antwort hier fest: als Aufnahme, Text oder Foto. Sie erscheint als Erinnerung auf der Fotowand.</p>
    ${ps.length > 1 ? `<div class="chips">${ps.map(p => `<button class="chip" data-for="${p.id}" aria-pressed="${p.id === storyFor}">${esc(name(p.id))} erzählt</button>`).join('')}</div>` : ''}
    ${storyPick ? `<div class="card storyask"><small class="muted">Gesprächsidee · ${esc(storyPick.cat)}</small><h3>${esc(storyPick.text)}</h3>
      <div class="row"><button class="btn" data-rec="${esc(storyPick.i)}">${IC.mic} Antwort festhalten</button><button class="btn ghost" data-shuffle>${IC.repeat} Andere Idee</button></div></div>` : ''}
    <button class="btn sec" data-rec="" style="align-self:flex-start">${IC.book} Eigene Frage festhalten</button>
    <details class="card"><summary><b>Alle Gesprächsideen (${L.length})</b></summary>
      ${cats.map(c => `<h3 style="margin-top:14px">${esc(c)}</h3><div class="qlist">${L.filter(x => x.cat === c).map(x => `<button class="qbtn" data-rec="${esc(x.i)}">${esc(x.text)}</button>`).join('')}</div>`).join('')}</details>
    ${mine.length ? `<h2 style="margin-top:10px">Von dir festgehalten</h2><div class="list">${mine.map(st => `<div class="card contact"><div class="grow"><b>${esc(st.question)}</b><br><small class="muted">${esc(name(st.person))} · ${esc(fmtDate(st.answered_at))}</small></div>
      <a class="btn sec small" href="#/fotos">Ansehen</a></div>`).join('')}</div>` : ''}
  </div></main>` + tabs(isAdmin() ? 'admin' : 'offen');
  bindHeader();
  app().onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    try {
      if (b.dataset.for) { storyFor = b.dataset.for; return route(true); }
      if ('shuffle' in b.dataset) { const o = L.filter(x => x.i !== storyPick?.i); storyPick = o[Math.floor(Math.random() * o.length)] || storyPick; return route(true); }
      if ('rec' in b.dataset) { const x = L.find(y => String(y.i) === b.dataset.rec); return recordStoryDialog(x?.text || '', storyFor); }
    } catch (err) { fail(err); }
  };
}

/* ---------- Belohnungen (Oma/Opa und Admin) ---------- */
async function renderRewards() {
  if (!(isParent() || isAdmin())) { location.hash = '#/rangliste'; return; }
  const [rows, gs, claims] = await Promise.all([q(sb.from('rewards').select('*').order('sort').order('points')), groups(), q(sb.from('reward_claims').select('*').order('created_at', { ascending: false }).limit(30))]);
  app().innerHTML = header('Belohnungen', isParent() ? '#/profil' : '#/admin/spiel') + `<main class="wrap" style="max-width:720px"><div class="stack">
    <div class="row between"><h1>Belohnungen</h1><button class="btn" data-new>Neue Belohnung</button></div>
    ${!setting('rewards_on') ? `<div class="card forbox">Belohnungen sind im Moment ausgeschaltet${isAdmin() ? ' (unter „Punkte und Belohnungen“)' : ''}.</div>` : ''}
    <p class="muted">Für gesammelte Punkte können sich die Enkel etwas aussuchen. Zum Vergleich: ein Einkauf bringt ${tileOf('einkauf')?.points ?? 30} Punkte, eine Fahrt ${tileOf('fahrt')?.points ?? 40} Punkte.</p>
    <div class="list">${rows.map(w => `<button class="card reward" data-edit="${w.id}" style="text-align:left;width:100%;${w.active ? '' : 'opacity:.5'}"><span class="ic">${IC.gift}</span>
      <div class="grow"><b>${esc(w.title)}</b><br><small class="muted">${w.points} Punkte${w.adult_only ? ' · ab 18' : ''}${(w.target_groups || []).length ? ' · nur ' + esc(w.target_groups.map(id => gs.find(g => g.id === id)?.name).filter(Boolean).join(', ')) : ''}${w.active ? '' : ' · ausgeschaltet'}</small></div></button>`).join('') || '<div class="card empty">Noch keine Belohnungen.</div>'}</div>
    ${claims.length ? `<h2 style="margin-top:20px">Eingelöst</h2><div class="list">${claims.map(c => `<div class="card contact"><div class="grow"><b>${esc(name(c.profile_id))}: ${esc(c.title)}</b><br><small class="muted">${ago(c.created_at)} · ${c.status === 'angefragt' ? 'wartet' : c.status === 'eingeloest' ? 'eingelöst' : 'abgelehnt'}</small></div>
      ${c.status === 'angefragt' ? `<button class="btn ok small" data-claim="${c.id}" data-ok="1">Eingelöst</button><button class="btn ghost small" data-claim="${c.id}" data-ok="0">Ablehnen</button>` : ''}</div>`).join('')}</div>` : ''}
  </div></main>` + (isParent() ? '' : tabs('admin'));
  bindHeader();
  app().onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    try {
      if (b.dataset.claim) { await rpc('settle_claim', { p_id: +b.dataset.claim, p_ok: b.dataset.ok === '1' }); return route(true); }
      const w = b.dataset.edit ? rows.find(x => x.id === +b.dataset.edit) : 'new' in b.dataset ? { title: '', points: 300, active: true, sort: 100 } : null;
      if (!w) return;
      const d = dialog(`<form method="dialog"><div class="db"><h2>${w.id ? 'Belohnung ändern' : 'Neue Belohnung'}</h2>
        <label class="f" for="wt">Was gibt es?</label><input class="in-f" id="wt" required maxlength="80" value="${esc(w.title)}" placeholder="z. B. Pfannkuchen-Abend bei Oma">
        <label class="f" for="wp">Wie viele Punkte?</label><input class="in-f" id="wp" type="number" min="10" max="100000" step="10" required value="${w.points}">
        <label class="f">Für wen?</label>
        <p class="muted" style="margin:0 0 6px">Nichts angekreuzt = für alle Helfer.</p>
        ${gs.map(g => `<label class="check"><input type="checkbox" name="wg" value="${g.id}" ${(w.target_groups || []).includes(g.id) ? 'checked' : ''}> ${g.kind === 'familie' ? 'Familie ' : ''}${esc(g.name)}</label>`).join('')}
        <label class="check"><input type="checkbox" id="w18" ${w.adult_only ? 'checked' : ''}> Erst ab 18 Jahren (z. B. ein Bier)</label>
        <label class="check"><input type="checkbox" id="wa" ${w.active ? 'checked' : ''}> Eingeschaltet</label>
        ${w.id ? `<button type="button" class="btn red small" data-del style="margin-top:12px">Löschen</button>` : ''}</div>
        <div class="df"><button class="btn ghost" value="0" formnovalidate>Abbrechen</button><button class="btn" value="1">Speichern</button></div></form>`);
      d.addEventListener('click', async ev => {
        if (!ev.target.closest('[data-del]')) return;
        if (!(await ask(w.title + ' löschen?', '', 'Löschen', 'Abbrechen', true))) return;
        try { await q(sb.from('rewards').delete().eq('id', w.id)); d.close(); route(true); } catch (err) { fail(err); }
      });
      d.querySelector('form').addEventListener('submit', async ev => {
        if (ev.submitter?.value !== '1') return;
        ev.preventDefault();
        const row = { title: d.querySelector('#wt').value.trim(), points: Math.max(10, +d.querySelector('#wp').value || 10), active: d.querySelector('#wa').checked,
          target_groups: [...d.querySelectorAll('input[name=wg]:checked')].map(i => +i.value), adult_only: d.querySelector('#w18').checked };
        try { if (w.id) await q(sb.from('rewards').update(row).eq('id', w.id)); else await q(sb.from('rewards').insert(row)); d.close(); toast('Gespeichert.'); route(true); } catch (err) { fail(err); }
      });
    } catch (err) { fail(err); }
  };
}

/* ---------- Admin: Kacheln und Felder ---------- */
const KINDS = { anfrage: 'Anfrage', einkauf: 'Einkaufen', termine: 'Termine', notfall: 'Notfallknopf', medikamente: 'Medikamente', abfall: 'Abfallkalender', nummern: 'Wichtige Nummern', dokumente: 'Dokumente', fotos: 'Fotowand', wetter: 'Wetter', checkin: 'Täglicher Check-in',
  einladung: 'Einladungen', meinetermine: 'Eigene Termine (Oma/Opa)', radio: 'Radio', regenradar: 'Regenradar' };
const ICON_CHOICES = ['einkauf', 'fahrt', 'arzt', 'technik', 'defekt', 'besuch', 'sonst', 'cal', 'pill', 'trash', 'phone', 'doc', 'cam', 'sun', 'heart', 'gift', 'plant', 'dog', 'key', 'home', 'print', 'mic', 'star'];
async function adminTiles() {
  cache.tiles = null; await tiles();
  const T = cache.tiles, P = parentsList();
  app().innerHTML = header('Kacheln', '#/admin') + `<main class="wrap" style="max-width:900px"><div class="stack">
    <div class="row between"><h1>Kacheln und Felder</h1><button class="btn" data-new>Neue Kachel</button></div>
    <p class="muted">Hier stellst du ein, was Oma und Opa auf ihrer Startseite sehen, welche Felder eine Anfrage hat, wie viele Punkte es gibt und ob ein Führerschein nötig ist. Mit den Pfeilen änderst du die Reihenfolge.</p>
    <div class="list">${T.map((t, i) => `<div class="card tilerow" style="${t.active ? '' : 'opacity:.55'}">
      <span class="ic">${IC[t.icon] || IC.sonst}</span>
      <div class="grow"><b>${esc(t.title)}</b> <small class="muted">${esc(KINDS[t.kind] || t.kind)}</small><br>
        <small class="muted">${t.active ? (P.filter(p => !(t.hidden_for || []).includes(p.id)).map(p => esc(p.display_name)).join(', ') || 'für niemanden') : 'ausgeschaltet'}${['anfrage', 'einkauf', 'termine'].includes(t.kind) ? ` · ${t.points} Punkte` : ''}${t.needs_license ? ' · Führerschein' : ''}</small></div>
      <button class="iconbtn" data-mv="${i}" data-d="-1" aria-label="Nach oben" ${i ? '' : 'disabled'}>${IC.up}</button>
      <button class="iconbtn" data-mv="${i}" data-d="1" aria-label="Nach unten" ${i < T.length - 1 ? '' : 'disabled'}>${IC.down}</button>
      <button class="btn sec small" data-edit="${esc(t.key)}">Ändern</button></div>`).join('')}</div>
  </div></main>` + tabs('admin');
  bindHeader();
  app().onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    try {
      if (b.dataset.mv) {
        const i = +b.dataset.mv, j = i + +b.dataset.d, list = [...T];
        [list[i], list[j]] = [list[j], list[i]];
        await Promise.all(list.map((t, k) => t.sort === (k + 1) * 10 ? null : q(sb.from('tiles').update({ sort: (k + 1) * 10 }).eq('key', t.key))));
        return route(true);
      }
      if (b.dataset.edit) return tileDialog(T.find(t => t.key === b.dataset.edit));
      if ('new' in b.dataset) return tileDialog(null);
    } catch (err) { fail(err); }
  };
}
function tileDialog(t) {
  const isNew = !t;
  t = t || { key: '', kind: 'anfrage', title: '', subtitle: '', icon: 'sonst', active: true, hidden_for: [], needs_license: false, points: 15, fields: { text: true, note: true, due: true, target: true, voice: true }, sort: 500 };
  const F = t.fields || {};
  const P = parentsList();
  const isReq = t.kind === 'anfrage';
  const box = (id, on, label) => `<label class="check"><input type="checkbox" id="${id}" ${on ? 'checked' : ''}> ${label}</label>`;
  const d = dialog(`<form method="dialog"><div class="db"><h2>${isNew ? 'Neue Kachel' : esc(t.title)}</h2>
    <p class="muted">Art: ${esc(KINDS[t.kind])}</p>
    <label class="f" for="tt">Titel</label><input class="in-f" id="tt" required maxlength="60" value="${esc(t.title)}" placeholder="z. B. Garten">
    <label class="f" for="ts">Untertitel</label><input class="in-f" id="ts" maxlength="80" value="${esc(t.subtitle)}" placeholder="z. B. Rasen, Hecke, Laub">
    <label class="f">Symbol</label><div class="chips iconpick" data-group="icon">${ICON_CHOICES.map(k => `<button type="button" class="chip" data-v="${k}" aria-pressed="${k === t.icon}" aria-label="${k}">${IC[k]}</button>`).join('')}</div>
    ${box('ta', t.active, 'Eingeschaltet')}
    ${P.length ? `<label class="f">Sichtbar für</label>${P.map(p => box('tv_' + p.id, !(t.hidden_for || []).includes(p.id), esc(p.display_name))).join('')}` : ''}
    ${['anfrage', 'einkauf', 'termine'].includes(t.kind) ? `<label class="f" for="tp">Punkte fürs Erledigen</label><input class="in-f" id="tp" type="number" min="0" max="500" value="${t.points}">
      ${box('tl', t.needs_license, t.kind === 'termine' ? 'Führerschein nötig (für den Fahrdienst zum Termin)' : 'Führerschein nötig (nur Helfer mit Führerschein können übernehmen)')}` : ''}
    ${isReq ? `<h3 style="margin-top:18px">Felder im Formular</h3>
      ${box('f_sub', (F.sub || []).length, 'Auswahl-Knöpfe „Worum geht es?“')}
      <textarea class="in-f" id="f_subl" placeholder="Ein Knopf pro Zeile" style="min-height:90px">${esc((F.sub || []).join('\n'))}</textarea>
      ${box('f_text', F.text !== false, 'Kurzbeschreibung')}
      <input class="in-f" id="f_tl" maxlength="60" value="${esc(F.text_label || '')}" placeholder="Überschrift, z. B. Wohin soll es gehen?">
      <input class="in-f" id="f_tp" maxlength="80" value="${esc(F.text_placeholder || '')}" placeholder="Beispieltext im Feld" style="margin-top:8px">
      ${box('f_voice', F.voice, 'Sprachnachricht (sprechen statt tippen)')}
      ${box('f_note', F.note !== false, 'Weitere Hinweise')}
      ${box('f_due', F.due !== false && !F.depart, '„Bis wann?“ (Heute, Diese Woche, …)')}
      ${box('f_depart', F.depart, 'Abfahrtszeit mit Datum (statt „Bis wann?“)')}
      ${box('f_target', F.target !== false, '„An wen?“ (Familie, Gruppe, Person)')}` : ''}
    ${t.kind === 'einkauf' ? `<h3 style="margin-top:18px">Beim Abschicken fragen</h3>${box('f_due', F.due !== false, 'Bis wann?')}${box('f_store', F.store !== false, 'Welcher Laden?')}${box('f_target', F.target !== false, 'An wen?')}${box('f_note', F.note !== false, 'Noch etwas dazu?')}` : ''}
    ${t.kind === 'termine' ? `<h3 style="margin-top:18px">Felder</h3>${box('f_ride', F.ride !== false, 'Fahrdienst anfragen')}${box('f_target', F.target !== false, 'An wen? (für den Fahrdienst)')}` : ''}
    ${t.kind === 'wetter' ? `<label class="f">Darstellung</label><div class="chips" data-group="wxstyle">${[['klassisch', 'Klassisch (klein)'], ['gross', 'Groß mit Uhr und 5 Tagen']].map(([k, l]) => `<button type="button" class="chip" data-v="${k}" aria-pressed="${(F.style || 'klassisch') === k}">${l}</button>`).join('')}</div>
      ${geoFields('w', F)}` : ''}
    ${t.kind === 'regenradar' ? geoFields('r', F) : ''}
    ${t.kind === 'meinetermine' ? `<p class="muted">Oma und Opa sehen hier ihre eigenen Termine (und Einladungen) übersichtlich groß.</p>${box('m_ics', F.ics !== false, 'Oma und Opa dürfen Termine in ihren Handy-Kalender übernehmen („In meinen Kalender“)')}` : ''}
    ${t.kind === 'radio' ? `<h3 style="margin-top:18px">Sender</h3><p class="muted">Name, Bild (freiwillig) und die Adresse des Web-Streams. Sie muss mit https:// beginnen. Die Adresse findest du meist auf der Internetseite des Senders oder auf radio-browser.info.</p>
      <div id="stl" class="stack">${(F.stations || []).map((st, k) => stationRow(st, k)).join('')}</div>
      <button type="button" class="btn sec small" data-addst style="margin-top:10px">Sender hinzufügen</button>` : ''}
    ${['anfrage', 'einkauf', 'termine', 'einladung'].includes(t.kind) ? `<label class="f" for="t_push">Mitteilungstext aufs Handy</label><input class="in-f" id="t_push" maxlength="120" value="${esc(F.push || (t.key ? pushDefault(t) : '{Name} hat eine Anfrage: {Titel}'))}">
      <small class="muted">{Name} = wer etwas braucht, {Titel} = worum es geht.</small>` : ''}
    ${t.kind === 'einladung' ? `<p class="muted" style="margin-top:12px">Wie viele Punkte es für eine Zusage gibt, stellst du unter „Weitere Funktionen“ ein.</p>` : ''}
    ${t.kind === 'checkin' ? `<label class="f" for="c_until">Bis wann soll sich Oma/Opa melden?</label><input class="in-f" id="c_until" type="time" value="${esc(F.until || '10:00')}" style="width:160px">
      <small class="muted">Eine Stunde vorher kommt eine sanfte Erinnerung. Fehlt der Check-in danach, bekommt der Admin Bescheid.</small>` : ''}
    ${t.kind === 'abfall' ? `<label class="f" for="a_rem">Erinnerung am Vortag um</label><input class="in-f" id="a_rem" type="time" value="${esc(F.remind || '17:00')}" style="width:160px">` : ''}
    ${t.kind === 'fotos' ? box('p_show', F.slideshow !== false, 'Diashow anbieten') : ''}
    ${isReq && !isNew ? `<button type="button" class="btn red small" data-del style="margin-top:16px">Kachel löschen</button>` : ''}
    </div><div class="df"><button class="btn ghost" value="0" formnovalidate>Abbrechen</button><button class="btn" value="1">Speichern</button></div></form>`, bindChips);
  const val = id => d.querySelector('#' + id);
  if (t.kind === 'wetter') bindGeo(d, 'w');
  if (t.kind === 'regenradar') bindGeo(d, 'r');
  if (t.kind === 'radio') bindStations(d);
  d.addEventListener('click', async e => {
    if (!e.target.closest('[data-del]')) return;
    if (!(await ask(t.title + ' löschen?', 'Alte Anfragen bleiben erhalten. Statt zu löschen kannst du die Kachel auch ausschalten.', 'Löschen', 'Abbrechen', true))) return;
    try { await q(sb.from('tiles').delete().eq('key', t.key)); d.close(); cache.tiles = null; route(true); } catch (err) { fail(err); }
  });
  d.querySelector('form').addEventListener('submit', async e => {
    if (e.submitter?.value !== '1') return;
    e.preventDefault();
    const ch = id => !!val(id)?.checked;
    const fields = { ...F };
    if (isReq) {
      Object.assign(fields, { sub: ch('f_sub') ? val('f_subl').value.split('\n').map(x => x.trim()).filter(Boolean).slice(0, 20) : [],
        text: ch('f_text'), text_label: val('f_tl').value.trim(), text_placeholder: val('f_tp').value.trim(), voice: ch('f_voice'),
        note: ch('f_note'), depart: ch('f_depart'), due: ch('f_due') && !ch('f_depart'), target: ch('f_target') });
    }
    if (t.kind === 'einkauf') Object.assign(fields, { due: ch('f_due'), store: ch('f_store'), target: ch('f_target'), note: ch('f_note') });
    if (t.kind === 'termine') Object.assign(fields, { ride: ch('f_ride'), target: ch('f_target') });
    if (t.kind === 'wetter') Object.assign(fields, { style: chipVal(d, 'wxstyle') || 'klassisch', place: val('w_place').value.trim(), lat: +val('w_lat').value.replace(',', '.') || 52.1253, lon: +val('w_lon').value.replace(',', '.') || 7.3936 });
    if (t.kind === 'regenradar') Object.assign(fields, { place: val('r_place').value.trim(), lat: +val('r_lat').value.replace(',', '.') || 52.1253, lon: +val('r_lon').value.replace(',', '.') || 7.3936 });
    if (t.kind === 'meinetermine') fields.ics = ch('m_ics');
    if (val('t_push')) fields.push = val('t_push').value.trim() || pushDefault(t);
    if (t.kind === 'radio') {
      fields.stations = [...d.querySelectorAll('.strow')].map(r => ({ name: r.querySelector('[data-sn]').value.trim(), url: r.querySelector('[data-su]').value.trim(), ...(r.dataset.img ? { img: r.dataset.img } : {}) })).filter(x => x.name && x.url);
      if (fields.stations.some(x => !/^https:\/\//.test(x.url))) return toast('Die Stream-Adressen müssen mit https:// beginnen.', true);
    }
    if (t.kind === 'checkin') fields.until = val('c_until').value || '10:00';
    if (t.kind === 'abfall') fields.remind = val('a_rem').value || '17:00';
    if (t.kind === 'fotos') fields.slideshow = ch('p_show');
    const row = { title: val('tt').value.trim(), subtitle: val('ts').value.trim(), icon: chipVal(d, 'icon') || t.icon, active: ch('ta'),
      hidden_for: parentsList().filter(p => !ch('tv_' + p.id)).map(p => p.id), fields };
    if (val('tp')) row.points = Math.max(0, Math.min(500, +val('tp').value || 0));
    if (val('tl')) row.needs_license = ch('tl');
    try {
      if (isNew) await q(sb.from('tiles').insert({ ...row, key: 'k' + rid().slice(0, 10), kind: 'anfrage', sort: (cache.tiles.length + 1) * 10 }));
      else await q(sb.from('tiles').update(row).eq('key', t.key));
      d.close(); toast('Gespeichert.'); cache.tiles = null; route(true);
    } catch (err) { fail(err); }
  });
}

/* ---------- Admin: Statistik ---------- */
let statMonth = null;
async function adminStats() {
  statMonth = statMonth || monthKey(Date.now());
  const s = await rpc('admin_stats', { p_month: statMonth });
  const tile = k => tileOf(k)?.title || TYPES[k]?.[0] || k;
  const num = (n, l, sub) => `<div class="card stat"><b>${n ?? 0}</b><span>${l}</span>${sub ? `<small class="muted">${sub}</small>` : ''}</div>`;
  const med = s.medikamente || {};
  app().innerHTML = header('Statistik', '#/admin') + `<main class="wrap" style="max-width:900px"><div class="stack">
    <h1>Statistik</h1>
    <div class="chips">${lastMonths(12).map(m => `<button class="chip" data-month="${m}" aria-pressed="${m === statMonth}">${esc(monthName(m))}</button>`).join('')}</div>
    <div class="stats">${num(s.gestellt, 'Anfragen gestellt')}${num(s.erledigt, 'erledigt')}${num(s.zurueckgezogen, 'zurückgezogen')}
      ${num(s.minuten_bis_uebernommen == null ? '–' : s.minuten_bis_uebernommen < 120 ? s.minuten_bis_uebernommen + ' Min.' : Math.round(s.minuten_bis_uebernommen / 60) + ' Std.', 'bis jemand übernimmt', 'im Durchschnitt')}
      ${num(s.offen_jetzt, 'gerade offen')}${num(s.warten_auf_haken, 'warten auf Haken')}${num(s.notfaelle, 'Notfälle')}
      ${num(med.faellig ? Math.round(med.genommen / med.faellig * 100) + ' %' : '–', 'Medikamente bestätigt', med.faellig ? `${med.genommen} von ${med.faellig}` : '')}
      ${num(s.checkins, 'Check-ins')}${num(s.fotos, 'Fotos geteilt')}${num(s.belohnungen, 'Belohnungen eingelöst')}</div>
    <div class="card table-wrap"><h2>Helfer</h2><table class="t"><thead><tr><th>Name</th><th>Familie</th><th>Übern.</th><th>Erledigt</th><th>Abgeg.</th><th>Punkte</th></tr></thead><tbody>
      ${(s.personen || []).map(p => `<tr><td><b>${esc(p.name)}</b></td><td>${esc(p.familie || '')}</td><td>${p.uebernommen}</td><td>${p.erledigt}</td><td>${p.abgegeben}</td><td>${p.punkte}</td></tr>`).join('')}</tbody></table></div>
    <div class="card"><h2>Nach Kacheln</h2>${(s.kacheln || []).length ? `<div class="bars">${s.kacheln.map(k => `<div class="barrow"><span>${esc(tile(k.typ))}</span><i style="width:${Math.round(k.anzahl / Math.max(...s.kacheln.map(x => x.anzahl)) * 100)}%"></i><b>${k.anzahl}</b></div>`).join('')}</div>` : '<p class="muted">In diesem Monat keine Anfragen.</p>'}</div>
  </div></main>` + tabs('admin');
  bindHeader();
  app().onclick = e => { const b = e.target.closest('[data-month]'); if (b) { statMonth = b.dataset.month; route(true); } };
}

/* ---------- Admin: Punkte, Rangliste, Belohnungen ---------- */
async function adminGame() {
  cache.settings = null; await settings();
  const sw = (k, l, sub) => `<label class="check"><input type="checkbox" data-set="${k}" ${setting(k) ? 'checked' : ''}> <span>${l}${sub ? `<br><small class="muted">${sub}</small>` : ''}</span></label>`;
  app().innerHTML = header('Punkte und Belohnungen', '#/admin') + `<main class="wrap" style="max-width:760px"><div class="stack">
    <h1>Punkte und Belohnungen</h1>
    <div class="card stack">
      <p class="muted">Punkte bekommen alle Helfer. Was jemand davon sieht (Punktestand, Rangliste, Belohnungen, Sammelalbum …), stellst du unter „Benutzer“ bei der Person ein. Ausgeblendetes wird im Hintergrund weiter gesammelt.</p>
      ${sw('ranking_history', 'Frühere Monate in der Rangliste zeigen', 'Die Rangliste beginnt jeden Monat neu. Ist das aus, sehen Helfer nur den aktuellen Monat. Du als Admin siehst immer alles.')}
      ${sw('rewards_on', 'Belohnungen einschalten', 'Oma und Opa legen sie fest, Helfer lösen Punkte dafür ein.')}
      ${sw('cards_on', 'Sammelkarten verteilen', 'Jede abgehakte Aufgabe mit Punkten bringt eine Karte.')}
    </div>
    <a class="btn sec" href="#/belohnungen">${IC.gift} Belohnungen bearbeiten</a>
    <a class="btn ghost" href="#/rangliste">${IC.star} Rangliste ansehen</a>
  </div></main>` + tabs('admin');
  bindHeader();
  app().onchange = async e => {
    const c = e.target.closest('[data-set]'); if (!c) return;
    try { await q(sb.from('settings').upsert({ key: c.dataset.set, value: c.checked })); cache.settings = null; toast('Gespeichert.'); } catch (err) { fail(err); }
  };
}

/* ---------- Admin: Abfallkalender ---------- */
async function adminWaste() {
  const [bins, dates] = await Promise.all([q(sb.from('waste_bins').select('*').order('sort')), q(sb.from('waste_dates').select('*').gte('day', todayKey()).order('day').limit(400))]);
  const t = tileOf('abfall');
  app().innerHTML = header('Abfallkalender', '#/admin') + `<main class="wrap" style="max-width:820px"><div class="stack">
    <h1>Abfallkalender</h1>
    <p class="muted">Oma und Opa bekommen am Vortag${t?.fields?.remind ? ' um ' + esc(t.fields.remind) + ' Uhr' : ''} eine Erinnerung (Uhrzeit unter Kacheln → Abfallkalender). Ist bei einer Tonne „Helfer stellt raus“ an, wird am Vortag automatisch eine Aufgabe für die Helfer angelegt.</p>
    <div class="list">${bins.map(b => `<div class="card stack">
      <div class="row"><span class="bin" style="--c:${esc(b.color)}">${esc(b.name)}</span><span class="grow"></span><button class="btn ghost small" data-bin="${b.id}">Ändern</button></div>
      <small class="muted">${dates.filter(x => x.bin_id === b.id).slice(0, 6).map(x => esc(new Date(x.day + 'T12:00').toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' }))).join(' · ') || 'noch keine Termine'}${dates.filter(x => x.bin_id === b.id).length > 6 ? ' …' : ''}${b.active ? '' : ' · ausgeschaltet'}${b.helper_task ? ' · Helfer stellt raus' : ''}</small>
      <div class="row"><button class="btn sec small" data-gen="${b.id}">Termine erzeugen</button><button class="btn ghost small" data-clear="${b.id}">Künftige Termine löschen</button></div></div>`).join('')}</div>
    <div class="row"><button class="btn sec" data-newbin>Neue Tonne</button></div>
    <div class="card stack"><h2>Aus Kalenderdatei übernehmen</h2>
      <p class="muted">Viele Entsorger bieten den Abfuhrkalender als Datei (.ics) zum Herunterladen an. Die Datei hier auswählen: Termine werden den Tonnen über den Namen zugeordnet (z. B. „Rest“, „Bio“, „Gelb“, „Papier“).</p>
      <input class="in-f" type="file" id="ics" accept=".ics,text/calendar"></div>
  </div></main>` + tabs('admin');
  bindHeader();
  $('#ics').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const txt = (await f.text()).replace(/\r?\n[ \t]/g, '');
      const evs = txt.split('BEGIN:VEVENT').slice(1).map(v => ({ sum: (v.match(/\nSUMMARY[^:]*:(.*)/) || [])[1] || '', day: ((v.match(/\nDTSTART[^:]*:(\d{8})/) || [])[1] || '') }))
        .filter(x => x.day).map(x => ({ ...x, day: `${x.day.slice(0, 4)}-${x.day.slice(4, 6)}-${x.day.slice(6, 8)}` }));
      const key = b => b.name.toLowerCase().replace(/müll|tonne|abfall/g, '').trim().slice(0, 4);
      const rows = [];
      evs.forEach(ev => { const b = bins.find(b => ev.sum.toLowerCase().includes(key(b)) || (key(b) === 'gelb' && /wertstoff|verpack|gelb/i.test(ev.sum)) || (key(b) === 'papi' && /papier|pappe|blau/i.test(ev.sum))); if (b && ev.day >= todayKey()) rows.push({ bin_id: b.id, day: ev.day }); });
      const uniq = [...new Map(rows.map(r => [r.bin_id + r.day, r])).values()];
      if (!uniq.length) return toast('In der Datei wurden keine passenden Termine gefunden.', true);
      await q(sb.from('waste_dates').upsert(uniq, { onConflict: 'bin_id,day', ignoreDuplicates: true }));
      toast(uniq.length + ' Termine übernommen.'); route(true);
    } catch (err) { fail(err); }
  };
  app().onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    try {
      if (b.dataset.clear) {
        if (!(await ask('Künftige Termine löschen?', 'Alle kommenden Abholtermine dieser Tonne werden entfernt.', 'Löschen', 'Abbrechen', true))) return;
        await q(sb.from('waste_dates').delete().eq('bin_id', +b.dataset.clear).gte('day', todayKey())); return route(true);
      }
      if (b.dataset.gen) {
        const bin = bins.find(x => x.id === +b.dataset.gen);
        const next = new Date(); next.setDate(next.getDate() + ((8 - next.getDay()) % 7 || 7));
        const d = dialog(`<form method="dialog"><div class="db"><h2>${esc(bin.name)}: Termine erzeugen</h2>
          <label class="f" for="gs">Nächste Abholung</label><input class="in-f" type="date" id="gs" required value="${dayKey(next)}" min="${todayKey()}">
          <label class="f">Wie oft?</label><div class="chips" data-group="ev">${[[1, 'Jede Woche'], [2, 'Alle 2 Wochen'], [4, 'Alle 4 Wochen']].map(([v, l]) => `<button type="button" class="chip" data-v="${v}" aria-pressed="${v === 2}">${l}</button>`).join('')}</div>
          <label class="f" for="gu">Bis</label><input class="in-f" type="date" id="gu" required value="${new Date().getFullYear() + 1}-12-31"></div>
          <div class="df"><button class="btn ghost" value="0" formnovalidate>Abbrechen</button><button class="btn" value="1">Erzeugen</button></div></form>`, bindChips);
        d.addEventListener('close', async () => {
          if (d.returnValue !== '1') return;
          const step = +chipVal(d, 'ev') || 2, rows = [];
          for (let x = new Date(d.querySelector('#gs').value + 'T12:00'), end = new Date(d.querySelector('#gu').value + 'T12:00'); x <= end && rows.length < 400; x.setDate(x.getDate() + 7 * step)) rows.push({ bin_id: bin.id, day: dayKey(x) });
          try { await q(sb.from('waste_dates').upsert(rows, { onConflict: 'bin_id,day', ignoreDuplicates: true })); toast(rows.length + ' Termine eingetragen.'); route(true); } catch (err) { fail(err); }
        });
        return;
      }
      if (b.dataset.bin || 'newbin' in b.dataset) {
        const bin = bins.find(x => x.id === +b.dataset.bin) || { name: '', color: '#4a5160', active: true, helper_task: false, sort: 100 };
        const d = dialog(`<form method="dialog"><div class="db"><h2>${bin.id ? esc(bin.name) : 'Neue Tonne'}</h2>
          <label class="f" for="bn">Name</label><input class="in-f" id="bn" required maxlength="40" value="${esc(bin.name)}" placeholder="z. B. Grünschnitt">
          <label class="f" for="bc">Farbe</label><input class="in-f" id="bc" type="color" value="${esc(bin.color)}" style="width:100px;padding:4px">
          <label class="check"><input type="checkbox" id="ba" ${bin.active ? 'checked' : ''}> Eingeschaltet</label>
          <label class="check"><input type="checkbox" id="bh" ${bin.helper_task ? 'checked' : ''}> Helfer stellt raus (Aufgabe am Vortag)</label>
          ${bin.id ? `<button type="button" class="btn red small" data-delbin style="margin-top:12px">Tonne löschen</button>` : ''}</div>
          <div class="df"><button class="btn ghost" value="0" formnovalidate>Abbrechen</button><button class="btn" value="1">Speichern</button></div></form>`);
        d.addEventListener('click', async ev => {
          if (!ev.target.closest('[data-delbin]')) return;
          if (!(await ask(bin.name + ' löschen?', 'Alle Termine dieser Tonne werden mit gelöscht.', 'Löschen', 'Abbrechen', true))) return;
          try { await q(sb.from('waste_bins').delete().eq('id', bin.id)); d.close(); route(true); } catch (err) { fail(err); }
        });
        d.querySelector('form').addEventListener('submit', async ev => {
          if (ev.submitter?.value !== '1') return;
          ev.preventDefault();
          const row = { name: d.querySelector('#bn').value.trim(), color: d.querySelector('#bc').value, active: d.querySelector('#ba').checked, helper_task: d.querySelector('#bh').checked };
          try { if (bin.id) await q(sb.from('waste_bins').update(row).eq('id', bin.id)); else await q(sb.from('waste_bins').insert(row)); d.close(); route(true); } catch (err) { fail(err); }
        });
      }
    } catch (err) { fail(err); }
  };
}

/* ---------- Admin: Wiederkehrende Aufgaben ---------- */
const RHYTHM = { woechentlich: 'Jede Woche', '2wochen': 'Alle 2 Wochen', '4wochen': 'Alle 4 Wochen', monatlich: 'Jeden Monat', vierteljaehrlich: 'Alle 3 Monate', jaehrlich: 'Jedes Jahr' };
const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
async function adminRecurring() {
  const rows = await q(sb.from('recurring').select('*').order('next_on'));
  app().innerHTML = header('Wiederkehrende Aufgaben', '#/admin') + `<main class="wrap" style="max-width:820px"><div class="stack">
    <div class="row between"><h1>Wiederkehrende Aufgaben</h1><button class="btn" data-new>Neue Aufgabe</button></div>
    <p class="muted">Der Butler legt diese Aufgaben am fälligen Tag um 7 Uhr automatisch an, so als hätte Oma oder Opa sie geschickt. Die Mülltonnen laufen über den Abfallkalender.</p>
    <div class="list">${rows.map(r => `<button class="card req" data-edit="${r.id}" style="text-align:left;width:100%;${r.active ? '' : 'opacity:.5'}"><span class="ic">${typeIcon(r.type)}</span>
      <div class="grow"><h3>${esc(r.title)}</h3><div class="meta">${esc(RHYTHM[r.rhythm])} · nächstes Mal ${esc(fmtDay(r.next_on + 'T12:00'))}${r.month_from !== 1 || r.month_to !== 12 ? ` · nur ${MONTHS[r.month_from - 1]} bis ${MONTHS[r.month_to - 1]}` : ''}${r.for_person ? ' · für ' + esc(name(r.for_person)) : ''}${r.active ? '' : ' · pausiert'}</div></div></button>`).join('') || '<div class="card empty">Noch keine wiederkehrenden Aufgaben. Beispiele: Rasen mähen, Rezept holen, Rauchmelder prüfen.</div>'}</div>
  </div></main>` + tabs('admin');
  bindHeader();
  app().onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if ('new' in b.dataset) recurringDialog(null);
    if (b.dataset.edit) recurringDialog(rows.find(r => r.id === +b.dataset.edit));
  };
}
function recurringDialog(r) {
  const isNew = !r;
  r = r || { type: 'sonst', title: '', note: '', rhythm: '2wochen', next_on: todayKey(), month_from: 1, month_to: 12, due_kind: 'woche', active: true, for_person: parentsList()[0]?.id || null };
  const reqTiles = cache.tiles.filter(t => t.kind === 'anfrage');
  const d = dialog(`<form method="dialog"><div class="db"><h2>${isNew ? 'Neue wiederkehrende Aufgabe' : esc(r.title)}</h2>
    <label class="f" for="rt">Was ist zu tun?</label><input class="in-f" id="rt" required maxlength="140" value="${esc(r.title)}" placeholder="z. B. Rasen mähen">
    <label class="f" for="rk">Kachel (bestimmt Symbol, Punkte, Führerschein)</label><select class="in-f" id="rk">${reqTiles.map(t => `<option value="${esc(t.key)}" ${t.key === r.type ? 'selected' : ''}>${esc(t.title)}</option>`).join('')}</select>
    <label class="f">Wie oft?</label><div class="chips" data-group="rh">${Object.entries(RHYTHM).map(([k, l]) => `<button type="button" class="chip" data-v="${k}" aria-pressed="${k === r.rhythm}">${l}</button>`).join('')}</div>
    <label class="f" for="rn">Nächstes Mal am</label><input class="in-f" id="rn" type="date" required value="${esc(r.next_on)}">
    <label class="f">Nur in diesen Monaten</label><div class="row"><select class="in-f grow" id="rf">${MONTHS.map((m, i) => `<option value="${i + 1}" ${i + 1 === r.month_from ? 'selected' : ''}>${m}</option>`).join('')}</select> bis
      <select class="in-f grow" id="ru">${MONTHS.map((m, i) => `<option value="${i + 1}" ${i + 1 === r.month_to ? 'selected' : ''}>${m}</option>`).join('')}</select></div>
    <label class="f">Erledigen bis</label><div class="chips" data-group="rd">${[['heute', 'Am selben Tag'], ['woche', 'In der Woche'], ['irgendwann', 'Irgendwann']].map(([k, l]) => `<button type="button" class="chip" data-v="${k}" aria-pressed="${k === r.due_kind}">${l}</button>`).join('')}</div>
    ${parentsList().length > 1 ? `<label class="f">Im Namen von</label><div class="chips" data-group="rp">${parentsList().map(p => `<button type="button" class="chip" data-v="${p.id}" aria-pressed="${p.id === r.for_person}">${esc(p.display_name)}</button>`).join('')}</div>` : ''}
    ${targetField(r, true)}
    <label class="f" for="rno">Hinweis (freiwillig)</label><textarea class="in-f" id="rno" maxlength="500">${esc(r.note)}</textarea>
    <label class="check"><input type="checkbox" id="ra" ${r.active ? 'checked' : ''}> Aktiv</label>
    ${isNew ? '' : `<button type="button" class="btn red small" data-del style="margin-top:12px">Löschen</button>`}</div>
    <div class="df"><button class="btn ghost" value="0" formnovalidate>Abbrechen</button><button class="btn" value="1">Speichern</button></div></form>`, bindChips);
  d.addEventListener('click', async e => {
    if (!e.target.closest('[data-del]')) return;
    if (!(await ask(r.title + ' löschen?', '', 'Löschen', 'Abbrechen', true))) return;
    try { await q(sb.from('recurring').delete().eq('id', r.id)); d.close(); route(true); } catch (err) { fail(err); }
  });
  d.querySelector('form').addEventListener('submit', async e => {
    if (e.submitter?.value !== '1') return;
    e.preventDefault();
    const ta = targetArgs(d);
    const row = { title: d.querySelector('#rt').value.trim(), type: d.querySelector('#rk').value, rhythm: chipVal(d, 'rh') || '2wochen', next_on: d.querySelector('#rn').value,
      month_from: +d.querySelector('#rf').value, month_to: +d.querySelector('#ru').value, due_kind: chipVal(d, 'rd') || 'woche',
      for_person: chipVal(d, 'rp') || parentsList()[0]?.id || null, target_group: ta.p_target_group, target_person: ta.p_target_person,
      note: d.querySelector('#rno').value.trim(), active: d.querySelector('#ra').checked };
    try { if (isNew) await q(sb.from('recurring').insert(row)); else await q(sb.from('recurring').update(row).eq('id', r.id)); d.close(); toast('Gespeichert.'); route(true); } catch (err) { fail(err); }
  });
}

/* ---------- Admin: Home Assistant ---------- */
async function adminHA() {
  const token = await rpc('admin_ha_token', { p_new: false });
  const url = (CFG.url || '').replace(/\/$/, '') + '/rest/v1/rpc/ha_status';
  const yaml = `rest:
  - resource: ${url}
    method: POST
    scan_interval: 120
    headers:
      apikey: ${CFG.anonKey}
      Content-Type: application/json
    payload: '{"p_token": "${token}"}'
    sensor:
      - name: Butler offene Anfragen
        value_template: "{{ value_json.offen }}"
      - name: Butler nächste Fahrt
        value_template: "{{ value_json.naechste_fahrt or 'keine' }}"
      - name: Butler nächster Termin
        value_template: "{{ value_json.naechster_termin or 'keiner' }}"
      - name: Butler Medikamente offen
        value_template: "{{ value_json.medikamente_offen }}"
      - name: Butler Abfall morgen
        value_template: "{{ value_json.abfall_morgen or 'nichts' }}"
      - name: Butler Einkaufsliste
        value_template: "{{ value_json.einkaufsliste | length }}"
        json_attributes:
          - einkaufsliste
    binary_sensor:
      - name: Butler Notfall
        value_template: "{{ value_json.notfall }}"`;
  app().innerHTML = header('Home Assistant', '#/admin') + `<main class="wrap" style="max-width:820px"><div class="stack">
    <h1>Home Assistant</h1>
    <p>Home Assistant kann den Stand des Butlers alle zwei Minuten abfragen und z. B. auf einem Wand-Tablet oder dem Echo Show anzeigen: offene Anfragen, nächste Fahrt, Termine, Medikamente, Abfall morgen, Notfall und die Einkaufsliste.</p>
    <div class="card stack"><h2>So geht's</h2>
      <ol><li>In Home Assistant die Datei <b>configuration.yaml</b> öffnen (z. B. mit dem Add-on „File editor“).</li>
      <li>Den Text unten ans Ende kopieren und speichern.</li>
      <li>Home Assistant neu starten. Danach gibt es Sensoren, die mit „Butler“ beginnen.</li></ol>
      <div class="code" style="white-space:pre;overflow-x:auto;word-break:normal">${esc(yaml)}</div>
      <div class="row"><button class="btn sec" data-copy>Kopieren</button><button class="btn ghost" data-new>Neuen Schlüssel erzeugen</button></div>
      <p class="muted">Der Schlüssel im Text erlaubt nur das Lesen dieser Übersicht, sonst nichts. Wenn er in falsche Hände gerät: neuen Schlüssel erzeugen und den Text in Home Assistant ersetzen.</p></div>
    <div class="card stack"><h2>Cookidoo (Thermomix)</h2>
      <p>Mit der Cookidoo-Integration von Home Assistant kann eine Automation die Butler-Einkaufsliste (Sensor „Butler Einkaufsliste“, Attribut <i>einkaufsliste</i>) in die Cookidoo-Einkaufsliste übernehmen. Ein Beispiel steht in der Anleitung.</p></div>
  </div></main>` + tabs('admin');
  bindHeader();
  app().onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    try {
      if ('copy' in b.dataset) { await navigator.clipboard.writeText(yaml); toast('Kopiert.'); }
      if ('new' in b.dataset) {
        if (!(await ask('Neuen Schlüssel erzeugen?', 'Der alte funktioniert dann nicht mehr. Der Text in Home Assistant muss ersetzt werden.', 'Neu erzeugen', 'Abbrechen', true))) return;
        await rpc('admin_ha_token', { p_new: true }); route(true);
      }
    } catch (err) { fail(err); }
  };
}

/* ---------- Admin: Bilder austauschen (Version 5) ---------- */
async function adminImages() {
  cache.settings = null; cache.tiles = null; cache.people = null;
  await Promise.all([settings(), tiles(), people()]); applyButlerImg();
  const custom = typeof cache.settings.butler_img === 'string';
  const up = (attr, label = 'Neues Bild') => `<label class="btn sec small filebtn">${IC.cam} ${label}<input type="file" accept="image/*" ${attr} hidden></label>`;
  const ppl = Object.values(cache.people).filter(p => p.active).sort((a, b) => a.display_name.localeCompare(b.display_name, 'de'));
  app().innerHTML = header('Bilder', '#/admin') + `<main class="wrap" style="max-width:820px"><div class="stack">
    <h1>Bilder austauschen</h1>
    <p class="muted">Am besten quadratische Bilder. Sie werden automatisch verkleinert. PNG mit durchsichtigem Hintergrund bleibt durchsichtig.</p>
    <div class="card stack"><h2>Der Butler</h2><p class="muted">Erscheint auf dem Startbildschirm, oben links und auf den Startseiten.</p>
      <div class="row"><span class="fig" style="width:96px;height:96px;display:block">${BUTLER}</span><span class="grow"></span>${up('data-butler')}${custom ? `<button class="btn ghost small" data-butler-reset>Standard</button>` : ''}</div></div>
    <div class="card stack"><h2>Kacheln</h2><p class="muted">Statt des Symbols ein eigenes Bild, z. B. ein Foto vom Hausarzt oder vom Auto.</p>
      ${cache.tiles.map(t => `<div class="row imgrow"><span class="tileic">${tileImg(t) || IC[t.icon] || IC.sonst}</span><b class="grow">${esc(t.title)}</b>${up(`data-tile="${esc(t.key)}"`)}${tileImg(t) ? `<button class="btn ghost small" data-tile-reset="${esc(t.key)}">Standard</button>` : ''}</div>`).join('')}</div>
    <div class="card stack"><h2>Personen</h2><p class="muted">Das Foto erscheint z. B. beim Danke sagen. Jeder kann sein Foto auch selbst unter „Ich“ ändern.</p>
      ${ppl.map(p => `<div class="row imgrow">${avatar(p.id, 44)}<b class="grow">${esc(p.display_name)}</b>${up(`data-person="${p.id}"`, 'Foto')}${p.avatar ? `<button class="btn ghost small" data-person-reset="${p.id}">Entfernen</button>` : ''}</div>`).join('')}</div>
    <a class="btn sec" href="#/admin/produkte">${IC.einkauf} Produktfotos ändern</a>
  </div></main>` + tabs('admin');
  bindHeader();
  app().onchange = async e => {
    const inp = e.target.closest('input[type=file]'); const f = inp?.files[0]; if (!f) return;
    try {
      if ('butler' in inp.dataset) {
        const url = await blobToDataURL(await shrinkImage(f, 360, true));
        await q(sb.from('settings').upsert({ key: 'butler_img', value: url }));
      } else if (inp.dataset.tile) {
        const t = cache.tiles.find(x => x.key === inp.dataset.tile);
        const url = await blobToDataURL(await shrinkImage(f, 200, true));
        await q(sb.from('tiles').update({ fields: { ...(t.fields || {}), img: url } }).eq('key', t.key));
      } else if (inp.dataset.person) {
        const url = await blobToDataURL(await shrinkImage(f, 240));
        await q(sb.from('profiles').update({ avatar: url }).eq('id', inp.dataset.person));
      }
      toast('Bild gespeichert.'); route(true);
    } catch (err) { fail(err); }
  };
  app().onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    try {
      if ('butlerReset' in b.dataset) await q(sb.from('settings').delete().eq('key', 'butler_img'));
      else if (b.dataset.tileReset) { const t = cache.tiles.find(x => x.key === b.dataset.tileReset); const { img, ...rest } = t.fields || {}; await q(sb.from('tiles').update({ fields: rest }).eq('key', t.key)); }
      else if (b.dataset.personReset) await q(sb.from('profiles').update({ avatar: null }).eq('id', b.dataset.personReset));
      else return;
      toast('Zurückgesetzt.'); route(true);
    } catch (err) { fail(err); }
  };
}

/* ---------- Admin: Weitere Funktionen (Version 5) ---------- */
async function adminFeatures() {
  cache.settings = null; await settings();
  const sw = (k, l, sub, d = true) => `<label class="check"><input type="checkbox" data-set="${k}" ${setting(k, d) ? 'checked' : ''}> <span>${l}${sub ? `<br><small class="muted">${sub}</small>` : ''}</span></label>`;
  const num = (k, l, d, min, max, unit, sub) => `<label class="f" for="n-${k}">${l}</label>
      <div class="row"><input class="in-f" id="n-${k}" type="number" min="${min}" max="${max}" step="1" value="${+setting(k, d) || d}" style="width:110px"><span>${unit}</span><button class="btn sec small" data-num="${k}" data-min="${min}" data-max="${max}">Speichern</button></div>
      ${sub ? `<small class="muted">${sub}</small>` : ''}`;
  const off = new Set(setting('story_off', []) || []);
  const extra = (setting('story_extra', []) || []).join('\n');
  app().innerHTML = header('Weitere Funktionen', '#/admin') + `<main class="wrap" style="max-width:820px"><div class="stack">
    <h1>Weitere Funktionen</h1>
    <div class="card stack">
      ${sw('call_buttons', 'Anrufknöpfe an jeder Anfrage', 'Helfer können Oma und Opa direkt anrufen, Oma und Opa ihren Helfer (wenn eine Nummer hinterlegt ist).')}
      <label class="f" for="tb">Bonuspunkte fürs Danke sagen</label>
      <div class="row"><input class="in-f" id="tb" type="number" min="0" max="100" step="1" value="${+setting('thanks_bonus', 5) || 0}" style="width:110px"><button class="btn sec small" data-bonus>Speichern</button></div>
      <small class="muted">Einmal pro Aufgabe. 0 schaltet den Bonus aus.</small>
    </div>
    <div class="card stack"><h2>Startseite von Oma und Opa</h2>
      ${sw('today_line', '„Was steht heute an?“ anzeigen', 'Eine Zeile mit dem nächsten Termin (auch eigene Termine), wer heute kommt und welche Tabletten noch offen sind. Wo sie steht (oben, unter dem Notfall-Knopf oder unten), stellst du pro Person unter „Benutzer“ ein. Dort auch: Regenradar-Zeile, Radio-Knöpfe und Fotowand als Diashow.', false)}
    </div>
    <div class="card stack"><h2>Sicherheit und Notfall</h2>
      ${sw('sos_to_seniors', 'Notfall auch an Oma bzw. Opa melden', 'Drückt einer den Notfall-Knopf, bekommt der andere ebenfalls eine Nachricht aufs Gerät.')}
      ${sw('appts_helpers', 'Helfer sehen den Terminkalender von Oma und Opa', 'Ausgeschaltet sehen nur Oma, Opa und der Admin die Termine. Helfer können trotzdem neue Termine eintragen und Fahrten übernehmen.')}
      ${sw('strong_pw', 'Sichere Passwörter verlangen', 'Für neue Passwörter: mindestens 10 Zeichen, Groß- und Kleinbuchstaben und eine Zahl oder ein Sonderzeichen. Bestehende Passwörter bleiben gültig.', false)}
    </div>
    <div class="card stack"><h2>Einladungen</h2>
      ${num('invite_points', 'Punkte für eine Zusage', 5, 0, 50, 'Punkte', 'Einmal pro Einladung. Wer wieder absagt, verliert sie. Einladungen schaltest du unter „Kacheln und Felder“ ein (Kachel „Einladen“).')}
    </div>
    <div class="card stack"><h2>Alte Aufgaben automatisch beenden</h2>
      ${num('expire_days', 'Tage nach der Fälligkeit', 3, 1, 60, 'Tage', 'Bei „Heute“, „Morgen“ und Datum zählt der Tag selbst, bei „Diese Woche“ der Sonntag (ab Freitag eingestellt: der Sonntag der Woche danach). Danach läuft eine Aufgabe ohne Punkte ab, der Auftraggeber bekommt Bescheid. Wer übernommen und nicht fertig gemeldet hat, wird vorher einmal erinnert.')}
      ${num('expire_someday_days', 'Frist für „Irgendwann“', 30, 7, 365, 'Tage', 'Gezählt ab dem Einstellen. Eine Woche vorher bekommt der Auftraggeber eine Erinnerung.')}
      ${sw('auto_confirm', 'Fertig gemeldet, aber nicht abgehakt: automatisch abhaken (mit Punkten)', 'Nach Ablauf der Frist, frühestens einen Tag nach der Fertig-Meldung. Ausgeschaltet bleibt die Aufgabe offen, bis jemand abhakt.')}
      <small class="muted">Abgelaufene Aufgaben bleiben unter „Alle Anfragen“ sichtbar.</small>
    </div>
    <div class="card stack"><h2>Zeit-Zeile an den Aufgaben</h2>
      <small class="muted">Die kleine graue Zeile „Eingestellt … von … · übernommen … von …“.</small>
      ${sw('stamp_helpers', 'Bei den Helfern zeigen')}
      ${sw('stamp_parents', 'Bei Oma und Opa zeigen')}
    </div>
    <div class="card stack"><h2>Stempelkarte</h2>
      ${num('monthly_goal', 'Monatsziel für den Stempel', 3, 1, 50, 'erledigte Aufgaben', 'Wer im Monat so viele Aufgaben erledigt, bekommt einen Stempel auf seiner Jahres-Stempelkarte (12 Felder).')}
    </div>
    <div class="card stack">
      ${sw('stories_on', 'Geschichten sammeln', 'Helfer und Enkel fragen Oma und Opa persönlich (beim Besuch oder am Telefon). Der Katalog liefert Ideen für Gesprächsthemen. Die Antwort hält der Helfer als Sprachaufnahme, Text oder Foto fest, sie erscheint als Erinnerung auf der Fotowand. Oma und Opa sehen in der App keine Fragen.')}
      <a class="btn ghost small" href="#/geschichten" style="align-self:flex-start">${IC.chat} Ansehen</a>
      <h3 style="margin-top:8px">Fragenkatalog (${STORY_Q.length - off.size} von ${STORY_Q.length} eingeschaltet)</h3>
      ${STORY_CATS.map(([c]) => { const qs = STORY_Q.filter(x => x.cat === c); return `<details><summary><b>${esc(c)}</b> <small class="muted">${qs.filter(x => !off.has(x.i)).length} von ${qs.length}</small></summary>
        ${qs.map(x => `<label class="check"><input type="checkbox" data-q="${x.i}" ${off.has(x.i) ? '' : 'checked'}> <span>${esc(x.text)}</span></label>`).join('')}</details>`; }).join('')}
      <label class="f" for="sx">Eigene Fragen (eine pro Zeile)</label>
      <textarea class="in-f" id="sx" rows="4" placeholder="z. B. Wie war das mit dem Hund Bello?">${esc(extra)}</textarea>
      <button class="btn sec" data-extra style="align-self:flex-start">Eigene Fragen speichern</button>
    </div>
  </div></main>` + tabs('admin');
  bindHeader();
  const save = async (key, value) => { await q(sb.from('settings').upsert({ key, value })); cache.settings = null; await settings(); };
  app().onchange = async e => {
    const c = e.target.closest('[data-set]'), qq = e.target.closest('[data-q]');
    try {
      if (c) { await save(c.dataset.set, c.checked); toast('Gespeichert.'); }
      if (qq) {
        const now = [...app().querySelectorAll('[data-q]')].filter(x => !x.checked).map(x => +x.dataset.q);
        await save('story_off', now); toast('Gespeichert.');
      }
    } catch (err) { fail(err); }
  };
  app().onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    try {
      if (b.dataset.num) { const v = Math.max(+b.dataset.min, Math.min(+b.dataset.max, Math.round(+$('#n-' + b.dataset.num).value || 0))); $('#n-' + b.dataset.num).value = v; await save(b.dataset.num, v); toast('Gespeichert.'); }
      if ('bonus' in b.dataset) { await save('thanks_bonus', Math.max(0, Math.min(100, Math.round(+$('#tb').value || 0)))); toast('Gespeichert.'); }
      if ('extra' in b.dataset) { await save('story_extra', $('#sx').value.split('\n').map(x => x.trim()).filter(x => x.length >= 3).slice(0, 200)); toast('Gespeichert.'); }
    } catch (err) { fail(err); }
  };
}

/* ---------- Version 9: Geräte und Versionen ----------
   Pro Gerät: welche App-Version läuft dort, und ist das die neueste? Dazu die Bausteine (Bibliotheken):
   eingebaut vs. aktuell erhältlich (Abfrage beim öffentlichen npm-Verzeichnis). */
const LIBS = [
  ['@supabase/supabase-js', 'Supabase-Verbindung (App)', () => VENDOR['@supabase/supabase-js']],
  ['jspdf', 'PDF zum Drucken (iPhone/iPad)', () => VENDOR.jspdf],
  ['qrcode-generator', 'QR-Codes (Einladungen)', () => VENDOR['qrcode-generator']],
  ['web-push', 'Push-Funktion bei Supabase', () => PUSH_LIBS['web-push']],
  ['@supabase/supabase-js', 'Supabase-Verbindung (Push-Funktion)', () => PUSH_LIBS['@supabase/supabase-js']]
];
const PUSH_LIBS = { 'web-push': '4.0.0', '@supabase/supabase-js': '2.120.1' }; // so steht es in push/index.ts
// Version 1.1: Bibliotheken liegen im Ordner vendor (geholt vom GitHub-Ablauf "Bibliotheken holen")
const VENDOR = { '@supabase/supabase-js': '2.120.1', jspdf: '4.2.1', 'qrcode-generator': '2.0.4' };
const vParts = v => String(v || '').split('.').map(n => parseInt(n, 10) || 0);
const vNewer = (a, b) => { const x = vParts(a), y = vParts(b); for (let k = 0; k < 3; k++) { if ((x[k] || 0) !== (y[k] || 0)) return (x[k] || 0) > (y[k] || 0); } return false; };
async function latestApp() {
  try { const j = await (await fetch('version.json?' + Date.now(), { cache: 'no-store' })).json(); return String(j.version || APP_VERSION); } catch { return APP_VERSION; }
}
async function adminVersions() {
  app().innerHTML = header('Geräte und Versionen', '#/admin') + `<main class="wrap" style="max-width:860px"><div class="card empty">Wird geladen …</div></main>` + tabs('admin');
  bindHeader();
  const [newest, rows, master] = await Promise.all([latestApp(), q(sb.from('app_devices').select('*').order('seen_at', { ascending: false })).catch(() => null), rpc('am_master').catch(() => false)]);
  // Version 1.2: Bausteine (Bibliotheken) sieht nur der Master-Admin
  const libs = !master ? [] : await Promise.all(LIBS.map(async ([pkg, label, cur]) => {
    let latest = null, dep = false; const c = cur();
    const reg = v => fetch('https://registry.npmjs.org/' + pkg.replace('/', '%2F') + '/' + v, { cache: 'no-store' }).then(r => r.ok ? r.json() : null);
    try { const [l, mine] = await Promise.all([reg('latest'), c ? reg(c).catch(() => null) : null]); latest = l?.version || null; dep = !!mine?.deprecated; } catch { }
    return { pkg, label, cur: c, latest, dep };
  }));
  // Version 10: Ampel – grün aktuell, gelb älter aber noch unterstützt (gleiche Hauptversion), rot nicht mehr unterstützt
  const amp = l => !l.cur ? ['', 'unbekannt', ''] : !l.latest ? ['', 'nicht abrufbar', ''] : l.dep || vParts(l.cur)[0] < vParts(l.latest)[0] ? ['bad', 'nicht mehr unterstützt', 'r']
    : vNewer(l.latest, l.cur) ? ['warn', 'unterstützt, Update da', 'y'] : ['ok', 'aktuell', 'g'];
  const old = d => Date.now() - new Date(d) > 30 * 864e5;
  app().innerHTML = header('Geräte und Versionen', '#/admin') + `<main class="wrap" style="max-width:860px"><div class="stack">
    <h1>Geräte und Versionen</h1>
    <div class="card stack"><h2>App auf den Geräten</h2>
      <p class="muted">Neueste Version: <b>${esc(newest)}</b>${newest !== APP_VERSION ? ` · dieses Gerät hat noch ${esc(APP_VERSION)} – bitte die App einmal schließen und neu öffnen` : ''}. Ein Gerät aktualisiert sich, sobald die App dort geöffnet wird.</p>
      ${rows === null ? '<p class="muted">Die Übersicht braucht das Datenbank-Update von Version 9.</p>' : !rows.length ? '<p class="muted">Noch keine Geräte gemeldet. Jedes Gerät meldet sich beim nächsten Öffnen der App.</p>' :
      `<div class="vtable">${rows.map(r => { const ok = !vNewer(newest, r.version); return `<div class="vrow ${old(r.seen_at) ? 'faded' : ''}">${avatar(r.profile_id, 34)}<span class="grow"><b>${esc(name(r.profile_id))}</b><br><small class="muted">${esc(r.label || 'Gerät')} · zuletzt ${esc(ago(r.seen_at))}</small></span>
        <span class="pill ${ok ? 'ok' : 'warn'}">${ok ? '✓ ' : ''}Version ${esc(r.version || '?')}</span></div>`; }).join('')}</div>`}
    </div>
    ${master ? `<div class="card stack"><h2>Bausteine (Sicherheitsupdates) <small class="muted">nur für dich als Master sichtbar</small></h2>
      <p class="muted">Supabase hält seine Server selbst aktuell. Diese Bausteine stecken in der App bzw. in der Push-Funktion und werden mit jeder neuen Butler-Version geprüft.</p>
      <div class="vtable">${libs.map(l => { const a = amp(l); return `<div class="vrow"><span class="grow"><b>${esc(l.label)}</b><br><small class="muted">${esc(l.pkg)}</small></span>
        <span class="vnums"><small class="muted">eingebaut</small> <b>${esc(l.cur || '?')}</b><br><small class="muted">aktuell</small> <b>${esc(l.latest || '–')}</b></span>
        <span class="amp ${a[2]}" aria-hidden="true"><i></i><i></i><i></i></span><span class="pill ${a[0]}">${a[1]}</span></div>`; }).join('')}</div>
      <div class="amplegend"><span><span class="amp g"><i></i><i></i><i></i></span> aktuell</span><span><span class="amp y"><i></i><i></i><i></i></span> nicht die neueste, bekommt aber noch Sicherheitsupdates (sicher)</span><span><span class="amp r"><i></i><i></i><i></i></span> nicht mehr unterstützt – bitte bei der nächsten Version erneuern</span></div>
      <small class="muted">Gelb heißt nicht, dass etwas kaputt ist. Bei jeder neuen Version wird geprüft, ob ein Update nötig und sicher ist.</small>
    </div>` : ''}</div></main>` + tabs('admin');
  bindHeader();
}

/* ---------- Admin: Zurücksetzen (z. B. nach dem Testbetrieb) ---------- */
const RESET_PARTS = [
  ['aufgaben', 'Aufgaben, Einkäufe, Einladungen und Nachrichten', 'inkl. Sprachnachrichten und Kassenbons'],
  ['punkte', 'Punkte, Sammelkarten und eingelöste Belohnungen', 'Rangliste, Abzeichen und Stempel beginnen neu'],
  ['fotos', 'Fotos und Erinnerungen', 'Fotowand und festgehaltene Geschichten'],
  ['checkins', 'Check-ins und Medikamenten-Haken', '']
];
let resetBackupDone = false;
async function adminReset() {
  const months = lastMonths(12).map(m => m.slice(0, 7));
  app().innerHTML = header('Zurücksetzen', '#/admin') + `<main class="wrap" style="max-width:760px"><div class="stack">
    <h1>Zurücksetzen</h1>
    <p class="muted">Zum Beispiel, wenn der Testbetrieb vorbei ist. Benutzer, Familien und Gruppen, Produkte, Kacheln, Einstellungen, Telefonnummern, Dokumente und der Abfallkalender bleiben immer erhalten.</p>
    <div class="card stack"><h2>1. Sicherung herunterladen</h2>
      <p class="muted">Eine Datei mit allen Daten, die gelöscht werden könnten (ohne Bilder und Tonaufnahmen). Bitte gut aufheben.</p>
      <button class="btn sec" data-backup style="align-self:flex-start">${IC.doc} Sicherung herunterladen</button>
      ${resetBackupDone ? `<span class="pill ok" style="align-self:flex-start">${IC.tick} Sicherung erstellt</span>` : ''}</div>
    <div class="card stack"><h2>2. Was soll gelöscht werden?</h2>
      ${RESET_PARTS.map(([k, l, sub]) => `<label class="check"><input type="checkbox" name="part" value="${k}"> <span>${l}${sub ? `<br><small class="muted">${sub}</small>` : ''}</span></label>`).join('')}
      <label class="f">Zeitraum</label>
      <div class="chips" data-group="span"><button type="button" class="chip" data-v="all" aria-pressed="true">Alles</button><button type="button" class="chip" data-v="months" aria-pressed="false">Nur bestimmte Monate</button></div>
      <div id="rmonths" style="display:none">${months.map(m => `<label class="check"><input type="checkbox" name="month" value="${m}"> ${esc(monthName(m + '-01'))}</label>`).join('')}</div></div>
    <div class="card stack"><h2>3. Bestätigen</h2>
      <p>Das kann <b>nicht rückgängig</b> gemacht werden. Bitte zur Sicherheit <b>LÖSCHEN</b> eintippen.</p>
      <input class="in-f" id="rconf" autocomplete="off" autocapitalize="characters" placeholder="LÖSCHEN" style="max-width:240px">
      <button class="btn red" data-reset style="align-self:flex-start" ${resetBackupDone ? '' : 'disabled'}>${IC.trash} Jetzt löschen</button>
      ${resetBackupDone ? '' : '<small class="muted">Der Knopf wird aktiv, sobald die Sicherung heruntergeladen ist.</small>'}</div>
  </div></main>` + tabs('admin');
  bindHeader();
  bindChips(app());
  const spanVal = () => chipVal(app(), 'span') || 'all';
  app().querySelector('[data-group=span]').addEventListener('click', () => setTimeout(() => { $('#rmonths').style.display = spanVal() === 'months' ? '' : 'none'; }));
  app().onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    try {
      if ('backup' in b.dataset) {
        b.disabled = true;
        const T = ['requests', 'shopping_items', 'comments', 'points_log', 'card_drops', 'reward_claims', 'photos', 'stories', 'checkins', 'med_log', 'profiles', 'groups', 'profile_groups', 'rewards', 'appointments', 'invitations', 'invitation_replies', 'senior_names'];
        const data = { erstellt: new Date().toISOString(), version: 7 };
        for (const t of T) data[t] = await q(sb.from(t).select('*').limit(10000));
        const file = new File([JSON.stringify(data, null, 1)], `butler-sicherung-${todayKey()}.json`, { type: 'application/json' });
        if (isIOS() && navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: 'Butler-Sicherung' }).catch(err => { if (err?.name !== 'AbortError') throw err; });
        else { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); }
        resetBackupDone = true; toast('Sicherung erstellt.'); return route(true);
      }
      if ('reset' in b.dataset) {
        const parts = [...app().querySelectorAll('input[name=part]:checked')].map(i => i.value);
        const ms = spanVal() === 'months' ? [...app().querySelectorAll('input[name=month]:checked')].map(i => i.value) : [];
        if (!parts.length) return toast('Bitte auswählen, was gelöscht werden soll.', true);
        if (spanVal() === 'months' && !ms.length) return toast('Bitte mindestens einen Monat auswählen.', true);
        if ($('#rconf').value.trim().toUpperCase() !== 'LÖSCHEN') return toast('Bitte LÖSCHEN eintippen.', true);
        if (!(await ask('Wirklich löschen?', `${parts.map(p => RESET_PARTS.find(x => x[0] === p)[1]).join(', ')} – ${ms.length ? ms.map(m => monthName(m + '-01')).join(', ') : 'alles'}. Das kann nicht rückgängig gemacht werden.`, 'Endgültig löschen', 'Abbrechen', true))) return;
        b.disabled = true;
        // Dateien (Fotos, Tonaufnahmen, Kassenbons) merken, damit sie danach auch aus dem Speicher verschwinden
        const inSpan = d => !ms.length || ms.includes(dayKey(d).slice(0, 7));
        const files = [];
        if (parts.includes('aufgaben')) {
          const rs = (await q(sb.from('requests').select('id,created_at,audio_path,receipt_path').limit(10000))).filter(r => inSpan(r.created_at));
          files.push(...rs.flatMap(r => [r.audio_path, r.receipt_path]));
          const ids = new Set(rs.map(r => r.id));
          files.push(...(await q(sb.from('comments').select('request_id,audio_path').not('audio_path', 'is', null).limit(10000))).filter(c => ids.has(c.request_id)).map(c => c.audio_path));
        }
        if (parts.includes('fotos')) {
          files.push(...(await q(sb.from('photos').select('path,created_at').limit(10000))).filter(r => inSpan(r.created_at)).map(r => r.path));
          files.push(...(await q(sb.from('stories').select('audio_path,photo_path,created_at').limit(10000))).filter(r => inSpan(r.created_at)).flatMap(r => [r.audio_path, r.photo_path]));
        }
        const res = await rpc('admin_reset', { p_months: ms, p_parts: parts });
        const paths = files.filter(Boolean);
        for (let i = 0; i < paths.length; i += 100) await sb.storage.from('butler').remove(paths.slice(i, i + 100)).catch(() => { });
        resetBackupDone = false;
        toast(`Gelöscht: ${Object.entries(res || {}).map(([k, n]) => `${n} ${{ aufgaben: 'Aufgaben', punkte: 'Punkte-Einträge', fotos: 'Fotos', checkins: 'Check-ins' }[k] || k}`).join(', ') || 'nichts'}.`);
        location.hash = '#/admin';
      }
    } catch (err) { fail(err); b.disabled = false; }
  };
}

/* =====================================================================
   Version 7: Einladungen, Meine Termine, „Was steht heute an?“, Radio,
   Regenradar, große Wetterkarte, Anzeigenamen, Mitteilungstexte, Notfall-Alarm
   ===================================================================== */
IC.radio = I('<rect x="3" y="8" width="18" height="12" rx="2.5"/><circle cx="15.5" cy="14" r="3"/><path d="M6.5 12h4M6.5 15h4M6.5 18h4M7 8l10-4.5"/>');
IC.umbrella = I('<path d="M3 12a9 9 0 0118 0z"/><path d="M12 12v6.5a2 2 0 01-4 0M12 3v1"/>');
IC.mail = I('<rect x="3" y="5.5" width="18" height="13" rx="2.5"/><path d="M3.5 7l8.5 6.5L20.5 7"/>');
IC.stop = I('<rect x="6" y="6" width="12" height="12" rx="2"/>');
IC.today = I('<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/><circle cx="12" cy="15" r="2" fill="currentColor"/>');
ICON_CHOICES.push('radio', 'umbrella', 'mail');

const parentsIcs = () => tileOf('meinetermine')?.fields?.ics !== false;
const hm = d => new Date(d).toLocaleTimeString('de-DE', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });

/* ---------- Einladungen ---------- */
const THEMES = {
  kaffee: ['Kaffeetrinken', '☕', 'Kaffee und Kuchen'],
  kuchen: ['Kuchen essen', '🍰', 'Es gibt Kuchen'],
  geburtstag: ['Geburtstag', '🎂', 'Wir feiern Geburtstag'],
  feier: ['Familienfeier', '🎉', 'Familienfeier'],
  grillen: ['Grillen', '🌭', 'Grillabend'],
  essen: ['Gemeinsam essen', '🍽️', 'Gemeinsames Essen'],
  treffen: ['Treffen', '🤝', 'Familientreffen']
};
const themeOf = k => THEMES[k] || THEMES.kaffee;
async function upcomingInvites() {
  const rows = await q(sb.from('invitations').select('*').is('canceled_at', null).gte('starts_at', new Date(Date.now() - 6 * 3600e3).toISOString()).order('starts_at').limit(50));
  const ids = rows.map(i => i.id);
  const reps = ids.length ? await q(sb.from('invitation_replies').select('*').in('invitation_id', ids)) : [];
  rows.forEach(i => i.replies = reps.filter(r => r.invitation_id === i.id));
  return rows;
}
// Ist die Einladung an mich gerichtet? (wie in der Datenbank: ohne Ziel = alle Helfer)
const inviteForMe = i => !isParent() && i.host !== me.id && (!i.target_group && !i.target_person || i.target_person === me.id || (myGroupIds || []).includes(i.target_group));
// Wer ist eingeladen? (für die Übersicht bei Oma/Opa)
function invitees(i) {
  return Object.values(cache.people).filter(p => p.active && ['helfer', 'admin'].includes(p.role) && p.id !== i.host
    && (!i.target_group && !i.target_person || i.target_person === p.id || (cache.members || []).some(m => m.group_id === i.target_group && m.profile_id === p.id)));
}
// Version 9: Gastgeber – Oma und Opa gemeinsam („Es freuen sich Mama und Papa“)
const hostNames = i => [i.host, ...(i.cohosts || [])].map(id => name(id)).join(' und ');
const fmtWhen = d => `${fmtDay(d)}, ${hm(d)} Uhr`;
function inviteCard(i, big) {
  const [lbl, emo] = themeOf(i.theme);
  const plain = i.theme === 'treffen';
  return `<div class="invcard th-${esc(i.theme)} ${big ? 'big' : ''} ${plain ? 'plain' : ''}">
    <div class="invhead"><span class="invemo" aria-hidden="true">${emo}</span><small>${plain ? 'Einladung' : 'Herzliche Einladung'}</small></div>
    <h2>${esc(i.title)}</h2>
    <p class="invwhen"><b>${esc(fmtDay(i.starts_at))}</b> um <b>${hm(i.starts_at)} Uhr</b>${i.place ? `<br>${esc(i.place)}` : ''}</p>
    ${i.note && big ? `<p class="invnote">${esc(i.note)}</p>` : ''}
    <p class="invfrom">${plain ? 'Von' : i.cohosts?.length ? 'Es freuen sich' : 'Es freut sich'} ${esc(hostNames(i))}${i.created_by !== i.host && !(i.cohosts || []).includes(i.created_by) && big ? ` <small>(eingetragen von ${esc(name(i.created_by))})</small>` : ''}</p>
  </div>`;
}
function replySummary(i) {
  const yes = i.replies.filter(r => r.answer === 'ja'), no = i.replies.filter(r => r.answer === 'nein');
  return `<div class="invsum"><span class="pill ok">${yes.length} ${yes.length === 1 ? 'kommt' : 'kommen'}</span>${no.length ? `<span class="pill">${no.length} verhindert</span>` : ''}
    <span class="avas">${yes.slice(0, 8).map(r => avatar(r.profile_id, 30)).join('')}</span></div>`;
}
function myInviteBox(i) {
  const mine = i.replies.find(r => r.profile_id === me.id);
  return `<div class="invreply">${mine ? `<span class="pill ${mine.answer === 'ja' ? 'ok' : ''}">${mine.answer === 'ja' ? '🎉 Du hast zugesagt' : 'Du hast abgesagt'}</span>` : '<b>Kommst du?</b>'}
    <div class="row"><button class="btn ok ${mine?.answer === 'ja' ? 'ghost' : ''}" data-inv="${i.id}" data-ans="ja" ${mine?.answer === 'ja' ? 'disabled' : ''}>🎉 Ich komme</button>
    <button class="btn ${mine?.answer === 'nein' ? 'ghost' : 'sec'}" data-inv="${i.id}" data-ans="nein" ${mine?.answer === 'nein' ? 'disabled' : ''}>Leider verhindert</button></div></div>`;
}
function inviteIcs(i) {
  return icsFor(themeOf(i.theme)[1] + ' ' + i.title + ' (' + hostNames(i) + ')', i.starts_at, { uid: 'i' + i.id, place: i.place, note: i.note, minutes: 120, remind: 120 });
}
async function answerInvite(i, ans) {
  let note = '';
  if (ans === 'nein') {
    const d = dialog(`<form method="dialog"><div class="db"><h2>Schade!</h2><p class="muted">${esc(hostNames(i))} ${i.cohosts?.length ? 'bekommen' : 'bekommt'} Bescheid.</p>
      <label class="f" for="inn">Ein paar Worte dazu? (freiwillig)</label><input class="in-f" id="inn" maxlength="200" placeholder="z. B. Bin im Urlaub, nächstes Mal gern!"></div>
      <div class="df"><button class="btn ghost" value="0" formnovalidate>Zurück</button><button class="btn" value="1">Absagen</button></div></form>`);
    const ok = await new Promise(res => d.addEventListener('close', () => res(d.returnValue === '1')));
    if (!ok) return;
    note = d.querySelector('#inn').value.trim();
  }
  const rep = await rpc('reply_invitation', { p_id: i.id, p_answer: ans, p_note: note });
  if (ans === 'ja' && !icsOk()) { confetti(); toast('Schön, dass du kommst! ' + hostNames(i) + (i.cohosts?.length ? ' freuen' : ' freut') + ' sich.'); }
  else if (ans === 'ja') {
    confetti();
    const d = dialog(`<form method="dialog"><div class="db center-text"><h2>🎉 Schön, dass du kommst!</h2>
      <p>${esc(hostNames(i))} ${i.cohosts?.length ? 'freuen' : 'freut'} sich.${rep?.points ? ` Dafür gibt es ${rep.points} Punkte.` : ''}</p><p class="muted">Soll der Termin in deinen Handy-Kalender?</p></div>
      <div class="df"><button class="btn ghost" value="0">Nein, danke</button><button class="btn" value="1">${IC.cal} In meinen Kalender</button></div></form>`);
    d.addEventListener('close', () => { if (d.returnValue === '1') downloadIcs(inviteIcs(i)); });
  } else if (ans === 'nein') toast('Abgesagt. ' + hostNames(i) + (i.cohosts?.length ? ' bekommen' : ' bekommt') + ' Bescheid.');
  route(true);
}
async function renderInviteNew(forId) {
  const t = tileOf('einladung');
  if (!t?.active || (isParent() && !tileVisible(t))) { location.hash = '#/'; return; }
  const forP = forId ? parentsList().find(p => p.id === forId) : null;
  if (!isParent() && !forP) { location.hash = '#/auftrag'; return; }
  const PS = parentsList().sort((a, b) => (b.id === (forP?.id || me.id)) - (a.id === (forP?.id || me.id)));
  let hosts = PS.length > 1 ? PS.map(p => p.id) : [forP?.id || me.id];
  const hostOf = () => hosts.includes(forP?.id || me.id) ? (forP?.id || me.id) : hosts[0];
  let theme = 'kaffee';
  const tomorrow = dayKey(Date.now() + 864e5);
  app().innerHTML = header('Einladen', forId ? '#/auftrag/' + forId : '#/') + `<main class="wrap" style="max-width:760px"><form class="card stack" id="if">
    <h1>${forP ? esc(name(forP.id)) + ' lädt ein' : 'Familie einladen'}</h1>
    <p class="muted">Die Eingeladenen bekommen eine hübsche Karte aufs Handy und antworten mit „Ich komme“ oder „Leider verhindert“.</p>
    <label class="f">Wozu?</label><div class="chips themes" data-group="theme">${Object.entries(THEMES).map(([k, [l, e]]) => `<button type="button" class="chip" data-v="${k}" aria-pressed="${k === theme}"><span aria-hidden="true">${e}</span> ${esc(l)}</button>`).join('')}</div>
    <label class="f" for="it">Überschrift</label><input class="in-f" id="it" maxlength="100" required value="${esc(themeOf(theme)[2])}">
    <label class="f" for="idt">Wann?</label><div class="row"><input class="in-f grow" type="date" id="idt" required min="${todayKey()}" value="${tomorrow}"><input class="in-f" style="width:140px" type="time" id="itm" required value="15:00"></div>
    <label class="f" for="ipl">Wo?</label><input class="in-f" id="ipl" maxlength="140" placeholder="z. B. Bei uns zu Hause">
    <label class="f" for="ino">Noch etwas dazu? (freiwillig)</label><textarea class="in-f" id="ino" maxlength="600" placeholder="z. B. Bringt gute Laune mit!"></textarea>
    ${PS.length > 1 ? `<label class="f">Wer lädt ein?</label><p class="muted" style="margin:0 0 6px">Wenn jemand nicht da ist, einfach abwählen.</p>
      <div class="chips" id="ihosts">${PS.map(p => `<button type="button" class="chip" data-host="${p.id}" aria-pressed="true">${esc(isParent() && p.id === me.id ? 'Ich (' + p.display_name + ')' : name(p.id))}</button>`).join('')}</div>` : ''}
    ${targetField()}
    <h3 style="margin-top:18px">So sieht die Karte aus</h3><div id="iprev"></div>
    <button class="btn wide" style="margin-top:12px">${IC.mail} Einladung verschicken</button></form></main>`;
  bindHeader();
  const f = $('#if'); bindChips(f);
  const it = $('#it');
  const prev = () => {
    const d = new Date($('#idt').value + 'T' + ($('#itm').value || '15:00'));
    const host = hostOf();
    $('#iprev').innerHTML = inviteCard({ theme, title: it.value || themeOf(theme)[2], starts_at: isNaN(d) ? new Date() : d, place: $('#ipl').value, note: $('#ino').value, host, cohosts: hosts.filter(h => h !== host), created_by: host }, true);
  };
  const hb = $('#ihosts');
  if (hb) hb.addEventListener('click', e => {
    const b = e.target.closest('[data-host]'); if (!b) return;
    const on = b.getAttribute('aria-pressed') !== 'true';
    if (!on && hosts.length === 1) return toast('Mindestens eine Person lädt ein.', true);
    b.setAttribute('aria-pressed', on);
    hosts = PS.map(p => p.id).filter(id => hb.querySelector(`[data-host="${id}"]`).getAttribute('aria-pressed') === 'true');
    prev();
  });
  f.querySelector('[data-group=theme]').addEventListener('click', e => {
    const b = e.target.closest('.chip'); if (!b) return;
    if (!it.value || Object.values(THEMES).some(x => x[2] === it.value)) it.value = THEMES[b.dataset.v][2];
    theme = b.dataset.v; prev();
  });
  f.addEventListener('input', prev); prev();
  f.onsubmit = async e => {
    e.preventDefault();
    const at = new Date($('#idt').value + 'T' + $('#itm').value);
    if (isNaN(at)) return toast('Bitte Datum und Uhrzeit wählen.', true);
    const btn = f.querySelector('button.btn.wide'); btn.disabled = true;
    try {
      const host = hostOf(), co = hosts.filter(h => h !== host);
      const args = { p_theme: theme, p_title: it.value.trim().slice(0, 140), p_starts_at: at.toISOString(), p_place: $('#ipl').value.trim(), p_note: $('#ino').value.trim(), ...targetArgs(f), p_for: host === me.id ? null : host };
      if (co.length) args.p_cohosts = co;
      const i = await rpc('create_invitation', args);
      confetti(); toast('Die Einladung ist verschickt!');
      location.hash = '#/einladung/' + i.id;
    } catch (err) { fail(err); btn.disabled = false; }
  };
}
async function renderInvite(id) {
  const i = await q(sb.from('invitations').select('*').eq('id', id).maybeSingle());
  if (!i) { app().innerHTML = header('Einladung', '#/') + `<main class="wrap"><div class="card empty">Diese Einladung gibt es nicht mehr.</div></main>`; return; }
  i.replies = await q(sb.from('invitation_replies').select('*').eq('invitation_id', id).order('at'));
  const past = new Date(i.starts_at) < Date.now() - 6 * 3600e3;
  const canCancel = !i.canceled_at && !past && (isAdmin() || [i.host, i.created_by].includes(me.id) || (isParent() && parentsList().some(p => p.id === i.host)));
  const invited = inviteForMe(i) || (isAdmin() && i.host !== me.id);
  const yes = i.replies.filter(r => r.answer === 'ja'), no = i.replies.filter(r => r.answer === 'nein');
  const open = invitees(i).filter(p => !i.replies.some(r => r.profile_id === p.id));
  // Version 9: „Noch einmal erinnern“ – nur an alle ohne Antwort, höchstens einmal am Tag
  const canNudge = !i.canceled_at && new Date(i.starts_at) > Date.now() && (isAdmin() || [i.host, i.created_by, ...(i.cohosts || [])].includes(me.id) || (isParent() && parentsList().some(p => p.id === i.host)));
  const nudgedToday = i.reminded_at && dayKey(i.reminded_at) === todayKey();
  const person = r => `<div class="invp">${avatar(r.profile_id || r.id, 40)}<span class="grow"><b>${esc(name(r.profile_id || r.id))}</b>${r.note ? `<br><small class="muted">„${esc(r.note)}“</small>` : ''}</span></div>`;
  app().innerHTML = header('Einladung', isParent() ? '#/' : '#/') + `<main class="wrap" style="max-width:720px"><div class="stack">
    ${i.canceled_at ? '<div class="card forbox">Diese Einladung wurde abgesagt.</div>' : ''}
    ${inviteCard(i, true)}
    ${invited && !i.canceled_at && !past ? `<div class="card">${myInviteBox(i)}</div>` : ''}
    <div class="card stack"><h2>${yes.length ? `${yes.length} ${yes.length === 1 ? 'kommt' : 'kommen'} 🎉` : 'Noch keine Zusage'}</h2>
      ${yes.map(person).join('')}
      ${no.length ? `<h3 style="margin-top:14px">Leider verhindert</h3>${no.map(person).join('')}` : ''}
      ${open.length && (isParent() || isAdmin() || i.created_by === me.id) ? `<h3 style="margin-top:14px">Noch keine Antwort</h3><p class="muted">${open.map(p => esc(name(p.id))).join(', ')}</p>
        ${canNudge ? (nudgedToday ? `<span class="pill ok" style="align-self:flex-start">${IC.bell} Heute erinnert</span>` : `<button class="btn sec" data-nudge style="align-self:flex-start">${IC.bell} Noch einmal erinnern</button>`) : ''}` : ''}</div>
    <div class="row">${!i.canceled_at && (!isParent() || parentsIcs()) && icsOk() ? `<button class="btn sec" data-ics>${IC.cal} In meinen Kalender</button>` : ''}
      ${canCancel ? `<button class="btn red" data-cancel>Einladung absagen</button>` : ''}</div>
  </div></main>`;
  bindHeader();
  app().onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    try {
      if (b.dataset.inv) return answerInvite(i, b.dataset.ans);
      if ('ics' in b.dataset) return downloadIcs(inviteIcs(i));
      if ('nudge' in b.dataset) { const n = await rpc('remind_invitation', { p_id: i.id }); toast(n ? (n === 1 ? 'Eine Person wird erinnert.' : n + ' Personen werden erinnert.') : 'Alle haben schon geantwortet.'); return route(true); }
      if ('cancel' in b.dataset) {
        if (!(await ask('Einladung absagen?', 'Alle, die zugesagt haben, bekommen Bescheid.', 'Ja, absagen', 'Nein', true))) return;
        await rpc('cancel_invitation', { p_id: i.id }); toast('Abgesagt.'); goBack();
      }
    } catch (err) { fail(err); }
  };
}
// Einladungen auf der Startseite der Helfer
function helperInvLine(i) {
  const mine = i.replies.find(r => r.profile_id === me.id), y = i.replies.filter(r => r.answer === 'ja').length;
  const cnt = `${y} ${y === 1 ? 'kommt' : 'kommen'}`;
  const sub = mine ? (mine.answer === 'ja' ? '🎉 Du hast zugesagt · ' : 'Du hast abgesagt · ') + cnt : `Von ${esc(hostNames(i))} · Kommst du?`;
  const extra = !mine ? `<a class="pill warn" href="#/einladung/${i.id}">Antworten</a>` : mine.answer === 'nein' ? `<button class="btn ghost small" data-hideinv="${i.id}">Ausblenden</button>` : '';
  return invLine(i, sub, extra);
}
// oben: unbeantwortet oder heute; beantwortet wandert nach unten („Demnächst“)
const invTop = i => !i.replies.some(r => r.profile_id === me.id) || isToday(i.starts_at);
function helperInvites(list) {
  const L = list.filter(i => invTop(i) && !hiddenInv().includes(i.id));
  return L.length ? `<div class="list" style="margin-bottom:12px;gap:8px">${L.map(helperInvLine).join('')}</div>` : '';
}
function helperInvitesLater(list) {
  const L = list.filter(i => !invTop(i) && !hiddenInv().includes(i.id));
  return L.length ? `<h2 style="margin:24px 0 12px">Demnächst</h2><div class="list" style="gap:8px">${L.map(helperInvLine).join('')}</div>` : '';
}
function bindInviteButtons(list) {
  app().onclick = async e => {
    const ht = e.target.closest('[data-hidethanks]');
    if (ht) { store.set('butler-thanks-hidden', +ht.dataset.hidethanks); toast('Ausgeblendet. Beim nächsten Dankeschön ist die Zeile wieder da.'); return route(true, true); }
    const h = e.target.closest('[data-hideinv]');
    if (h) { localStorage.setItem('butler_hidden_inv', JSON.stringify([...hiddenInv(), +h.dataset.hideinv].slice(-50))); toast('Ausgeblendet.'); return route(true, true); }
    const b = e.target.closest('[data-inv]'); if (!b) return;
    const i = list.find(x => x.id === +b.dataset.inv);
    if (i) try { await answerInvite(i, b.dataset.ans); } catch (err) { fail(err); }
  };
}
// Einladungen auf der Startseite von Oma/Opa
function parentInvites(list) {
  if (!list.length) return '';
  return `<div class="list" style="margin-bottom:16px;gap:8px">${list.map(i => {
    const y = i.replies.filter(r => r.answer === 'ja').length, n = i.replies.filter(r => r.answer === 'nein').length;
    return invLine(i, `Ihre Einladung · ${y} ${y === 1 ? 'kommt' : 'kommen'}${n ? ` · ${n} verhindert` : ''}`); }).join('')}</div>`;
}
// Version 8: schmale Einladungszeile, die große Karte kommt erst beim Antippen
const isToday = d => dayKey(d) === todayKey();
function invLine(i, sub, extra = '') {
  return `<div class="invline ${isToday(i.starts_at) ? 'today' : ''}"><a href="#/einladung/${i.id}"><span class="e" aria-hidden="true">${themeOf(i.theme)[1]}</span>
    <span class="t"><b>${esc(i.title)}</b> · ${isToday(i.starts_at) ? '<b>heute</b>' : esc(new Date(i.starts_at).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' }))}, ${hm(i.starts_at)} Uhr<small>${sub}</small></span><span class="go">›</span></a>${extra}</div>`;
}
const hiddenInv = () => { try { return JSON.parse(localStorage.getItem('butler_hidden_inv') || '[]'); } catch { return []; } };

/* ---------- Meine Termine (für Oma und Opa) ---------- */
async function renderMyAppointments() {
  const t = tileOf('meinetermine');
  if (!isParent()) { location.hash = '#/termine'; return; }
  if (!tileVisible(t)) { location.hash = '#/'; return; }
  const [rows, invs] = await Promise.all([upcomingAppointments(), tileOf('einladung')?.active ? upcomingInvites() : []]);
  const items = [...rows.filter(a => a.person === me.id).map(a => ({ k: 'a', at: a.starts_at, a })),
    ...invs.filter(i => i.host === me.id || i.replies.some(r => r.profile_id === me.id && r.answer === 'ja')).map(i => ({ k: 'i', at: i.starts_at, i }))]
    .sort((x, y) => new Date(x.at) - new Date(y.at));
  const byDay = {};
  items.forEach(x => (byDay[dayKey(x.at)] ||= []).push(x));
  const ics = parentsIcs() && icsOk();
  const canAdd = tileVisible(tileOf('termine'));
  app().innerHTML = header('Meine Termine', '#/') + `<main class="wrap" style="max-width:760px"><div class="stack">
    <div class="row between"><h1>Meine Termine</h1>${canAdd ? `<a class="btn" href="#/termin">Neuer Termin</a>` : ''}</div>
    ${items.length ? Object.values(byDay).map(list => `<h2 style="margin-top:20px">${esc(fmtDay(list[0].at))}</h2>${list.map(x => x.k === 'a' ? `<div class="card stack mytermin">
      <div class="row"><span class="tbig">${hm(x.a.starts_at)}</span><div class="grow"><h3>${esc(x.a.title)}</h3>${x.a.place ? `<p class="muted">${esc(x.a.place)}</p>` : ''}</div></div>
      ${x.a.note ? `<p style="white-space:pre-wrap">${esc(x.a.note)}</p>` : ''}
      <div class="row">${x.a.depart_at ? `<span class="pill">Abfahrt ${hm(x.a.depart_at)} Uhr</span>` : ''}
        ${x.a.ride ? (x.a.ride.status === 'uebernommen' ? `<span class="pill ok">Es fährt ${esc(name(x.a.ride.assignee))}</span>` : x.a.ride.status === 'offen' ? '<span class="pill warn">Fahrer wird gesucht</span>' : '') : ''}
        <span class="grow"></span>${ics ? `<button class="btn sec small" data-ics="${x.a.id}">${IC.cal} In meinen Kalender</button>` : ''}</div></div>`
      : `<a class="card invrow" href="#/einladung/${x.i.id}"><span class="invemo">${themeOf(x.i.theme)[1]}</span><div class="grow"><h3>${hm(x.i.starts_at)} Uhr · ${esc(x.i.title)}</h3><div class="meta">${x.i.host === me.id ? 'Ihre Einladung' : 'Einladung von ' + esc(name(x.i.host))}</div>${x.i.host === me.id ? replySummary(x.i) : ''}</div></a>`).join('')}`).join('')
      : `<div class="card empty"><span class="fig">${BUTLER}</span>Keine Termine eingetragen.</div>`}
  </div></main>`;
  bindHeader();
  app().onclick = e => {
    const b = e.target.closest('[data-ics]'); if (!b) return;
    const a = rows.find(x => x.id === +b.dataset.ics);
    downloadIcs(icsFor(a.title, a.depart_at || a.starts_at, { uid: 'a' + a.id, place: a.place, note: [a.depart_at ? 'Abfahrt ' + hm(a.depart_at) + ' Uhr, Termin ' + hm(a.starts_at) + ' Uhr' : '', a.note].filter(Boolean).join('\n'), minutes: 60, remind: 60 }));
  };
}

/* ---------- „Was steht heute an?“ (Startseite Oma/Opa) ---------- */
async function todayLine(meds, invs) {
  const today = todayKey();
  const pIds = parentsList().map(p => p.id);
  const [appts, reqs] = await Promise.all([upcomingAppointments(20, 14),
    q(sb.from('requests').select('id,type,title,status,assignee,depart_at,due_kind,due_date,created_by,cal_at').in('status', ['uebernommen', 'gemeldet']).not('assignee', 'is', null))]);
  const lines = [];
  const mineA = appts.filter(a => a.person === me.id || pIds.includes(a.person));
  const todayA = mineA.filter(a => dayKey(a.starts_at) === today && new Date(a.starts_at) > Date.now() - 3600e3);
  if (todayA.length) todayA.forEach(a => lines.push([IC.cal, `<b>${hm(a.starts_at)} Uhr</b> ${esc(a.title)}${a.person !== me.id ? ' (' + esc(name(a.person)) + ')' : ''}${a.ride?.assignee && a.ride.status === 'uebernommen' ? ` · ${esc(name(a.ride.assignee))} fährt um ${hm(a.depart_at)} Uhr` : ''}`]));
  else if (mineA.length) { const a = mineA[0]; lines.push([IC.cal, `Nächster Termin: <b>${esc(fmtDay(a.starts_at))}, ${hm(a.starts_at)} Uhr</b> ${esc(a.title)}`]); }
  // Wer kommt heute?
  const comes = new Map();
  reqs.filter(r => pIds.includes(r.created_by) && r.assignee && ((r.depart_at && dayKey(r.depart_at) === today) || (r.cal_at && dayKey(r.cal_at) === today) || (!r.cal_at && r.due_kind === 'heute') || (!r.cal_at && r.due_kind === 'datum' && r.due_date === today)))
    .forEach(r => comes.set(r.assignee, (comes.get(r.assignee) || []).concat(r.depart_at ? 'fährt um ' + hm(r.depart_at) + ' Uhr' : r.cal_at ? 'um ' + hm(r.cal_at) + ' Uhr: ' + r.title : r.title)));
  invs.filter(i => dayKey(i.starts_at) === today && pIds.includes(i.host)).forEach(i => i.replies.filter(r => r.answer === 'ja')
    .forEach(r => comes.set(r.profile_id, (comes.get(r.profile_id) || []).concat(hm(i.starts_at) + ' Uhr ' + themeOf(i.theme)[1]))));
  if (comes.size) lines.push([IC.besuch, `Heute kommt ${[...comes.entries()].map(([pid, w]) => `<b>${esc(name(pid))}</b> <small>(${esc(w.slice(0, 2).join(', '))})</small>`).join(', ')}`]);
  const openMeds = meds.filter(m => !m.taken);
  if (openMeds.length) {
    // Version 9: nur noch, was offen ist (abgehakte Tabletten verschwinden)
    const nx = openMeds[0];
    lines.push([IC.pill, `Tabletten: <b>${openMeds.length === 1 ? esc(nx.name) + ' um ' + esc(nx.slot) + ' Uhr' : openMeds.length + ' noch offen'}</b>${openMeds.some(m => m.late) ? ' – bitte nachsehen' : ''}`]);
  }
  invs.filter(i => dayKey(i.starts_at) === today && pIds.includes(i.host)).forEach(i => { const y = i.replies.filter(r => r.answer === 'ja').length;
    lines.unshift([`<span class="emo" aria-hidden="true">${themeOf(i.theme)[1]}</span>`, `<b>${hm(i.starts_at)} Uhr</b> ${esc(i.title)} · ${y} ${y === 1 ? 'kommt' : 'kommen'}`]); });
  // Version 10: an ruhigen Tagen nur eine schmale Zeile
  if (!lines.length) return `<div class="card todayline slim"><span class="emo" aria-hidden="true">☀️</span><span><b>Heute nichts Besonderes.</b> Einen schönen Tag!</span></div>`;
  const body = `<h2>${IC.today} Was steht heute an?</h2><ul>${lines.map(([ic, t]) => `<li>${ic}<span>${t}</span></li>`).join('')}</ul>`;
  return openMeds.length ? `<a class="card todayline tap" href="#/tabletten">${body}<span class="taphint">${IC.pill} Tabletten abhaken ›</span></a>` : `<div class="card todayline">${body}</div>`;
}

/* ---------- Radio ---------- */
let radioAudio = null, radioNow = null;
function radioBar() {
  let bar = $('#radiobar');
  if (!radioNow) { bar?.remove(); return; }
  if (!bar) { bar = document.createElement('div'); bar.id = 'radiobar'; document.body.append(bar); bar.onclick = e => { if (e.target.closest('[data-rstop]')) radioStop(); }; }
  bar.innerHTML = `<span class="eq" aria-hidden="true"><i></i><i></i><i></i></span><b>${esc(radioNow.name)}</b><span class="grow"></span><button class="btn red small" data-rstop>${IC.stop} Aus</button>`;
}
function radioPlay(st) {
  if (!radioAudio) { radioAudio = new Audio(); radioAudio.preload = 'none'; radioAudio.addEventListener('error', () => { if (radioNow) { toast('Der Sender ist gerade nicht erreichbar.', true); radioStop(); } }); }
  radioAudio.src = st.url; radioNow = st;
  radioAudio.play().catch(err => { if (err?.name !== 'AbortError') { toast('Radio konnte nicht starten.', true); radioStop(); } });
  radioBar();
  if ('mediaSession' in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: st.name, artist: 'Butler-Radio' });
}
function radioStop() { if (radioAudio) { radioAudio.pause(); radioAudio.removeAttribute('src'); radioAudio.load(); } radioNow = null; radioBar(); if ($('.radiogrid')) route(true); }
const stations = () => (tileOf('radio')?.fields?.stations || []).filter(s => s && s.name && /^https:\/\//.test(s.url || ''));
async function renderRadio() {
  const t = tileOf('radio');
  if (!t?.active || (isParent() && !tileVisible(t))) { location.hash = '#/'; return; }
  const S = stations();
  app().innerHTML = header(t.title || 'Radio', '#/') + `<main class="wrap" style="max-width:820px"><div class="stack">
    <h1>${IC.radio} Radio hören</h1><p class="muted">Auf einen Sender tippen. Nochmal tippen oder „Aus“ hält das Radio an.</p>
    <div class="radiogrid">${S.length ? S.map((s, k) => `<button class="station ${radioNow?.url === s.url ? 'on' : ''}" data-st="${k}">
      <span class="sic">${typeof s.img === 'string' && /^data:image\//.test(s.img) ? `<img src="${esc(s.img)}" alt="">` : IC.radio}</span><b>${esc(s.name)}</b>
      <small>${radioNow?.url === s.url ? '<span class="eq"><i></i><i></i><i></i></span> läuft' : 'Antippen zum Hören'}</small></button>`).join('')
      : `<div class="card empty">Noch keine Sender eingetragen.${isAdmin() ? ' Unter Verwalten → Kacheln → Radio.' : ''}</div>`}</div>
    ${radioNow ? `<button class="btn red wide" data-off>${IC.stop} Radio aus</button>` : ''}
  </div></main>`;
  bindHeader();
  app().onclick = e => {
    if (e.target.closest('[data-off]')) return radioStop();
    const b = e.target.closest('[data-st]'); if (!b) return;
    const s = S[+b.dataset.st];
    if (radioNow?.url === s.url) return radioStop();
    radioPlay(s); route(true);
  };
}

/* ---------- Regenradar (RainViewer + Karte von OpenStreetMap, ohne Schlüssel – Version 9: CARTO verlangte einen Schlüssel) ---------- */
let radarTimer = null;
function lonLatToPx(lon, lat, z) {
  const n = 256 * 2 ** z, r = lat * Math.PI / 180;
  return [(lon + 180) / 360 * n, (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n];
}
async function rainSoon(lat, lon) {
  // Regen in den nächsten 2 Stunden (Viertelstunden-Vorhersage von Open-Meteo / DWD)
  const u = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&minutely_15=precipitation&forecast_minutely_15=10&timezone=Europe%2FBerlin`;
  const j = await (await fetch(u)).json();
  const t = j.minutely_15?.time || [], p = j.minutely_15?.precipitation || [];
  const now = Date.now();
  const rows = t.map((x, k) => ({ at: new Date(x), mm: p[k] || 0 })).filter(r => r.at.getTime() > now - 15 * 60e3).slice(0, 9);
  const first = rows.findIndex(r => r.mm >= 0.1);
  if (first < 0) return ['dry', 'In den nächsten zwei Stunden bleibt es trocken.'];
  if (first === 0) { const end = rows.findIndex(r => r.mm < 0.1); return ['rain', end > 0 ? `Gerade regnet es. Voraussichtlich bis etwa ${hm(rows[end].at)} Uhr.` : 'Gerade regnet es, und es bleibt vorerst nass.']; }
  return ['soon', `Regen kommt voraussichtlich gegen ${hm(rows[first].at)} Uhr.`];
}
async function renderRadar() {
  const t = tileOf('regenradar');
  if (!t?.active || (isParent() && !tileVisible(t))) { location.hash = '#/'; return; }
  const F = t.fields || {}, lat = +F.lat || 52.1253, lon = +F.lon || 7.3936;
  app().innerHTML = header(t.title || 'Regenradar', '#/') + `<main class="wrap" style="max-width:820px"><div class="stack">
    <h1>${IC.umbrella} Regnet es gleich?</h1>
    <div class="card raintext" id="rtx"><span class="muted">Vorhersage wird geladen …</span></div>
    <div class="radar" id="radar"><div class="rmap"></div><div class="rlayer"></div><span class="rdot" title="${esc(F.place || '')}"></span><span class="rtime" id="rtime"></span></div>
    <p class="muted" style="font-size:.8em">Regen der letzten zwei Stunden, alle 10 Minuten. Je dunkler, desto stärker. ${esc(F.place || '')} ist der Punkt in der Mitte.
    Karte © OpenStreetMap-Mitwirkende · Radar: RainViewer · Vorhersage: Open-Meteo/DWD</p>
  </div></main>`;
  bindHeader();
  rainSoon(lat, lon).then(([k, txt]) => { const el = $('#rtx'); if (el) { el.className = 'card raintext ' + k; el.innerHTML = `<span class="rbig">${k === 'dry' ? '☀️' : k === 'soon' ? '🌦️' : '🌧️'}</span><b>${esc(txt)}</b>`; } })
    .catch(() => { const el = $('#rtx'); if (el) el.innerHTML = '<span class="muted">Die Vorhersage ist gerade nicht abrufbar.</span>'; });
  const box = $('#radar'); const W = box.clientWidth || 600, H = box.clientHeight || 420;
  const Z = 8; // Grundkarte Zoom 8, Radar Zoom 7 (doppelt so groß gezeichnet)
  const [cx, cy] = lonLatToPx(lon, lat, Z);
  const x0 = cx - W / 2, y0 = cy - H / 2;
  let html = '';
  for (let tx = Math.floor(x0 / 256); tx <= Math.floor((x0 + W) / 256); tx++)
    for (let ty = Math.floor(y0 / 256); ty <= Math.floor((y0 + H) / 256); ty++)
      html += `<img src="https://tile.openstreetmap.org/${Z}/${tx}/${ty}.png" referrerpolicy="strict-origin-when-cross-origin" style="left:${tx * 256 - x0}px;top:${ty * 256 - y0}px" alt="">`;
  box.querySelector('.rmap').innerHTML = html;
  clearInterval(radarTimer);
  try {
    const j = await (await fetch('https://api.rainviewer.com/public/weather-maps.json')).json();
    const frames = (j.radar?.past || []).slice(-12);
    if (!frames.length) throw new Error('keine Daten');
    const layer = box.querySelector('.rlayer');
    layer.innerHTML = frames.map((f, k) => {
      let s = '';
      for (let tx = Math.floor(x0 / 512); tx <= Math.floor((x0 + W) / 512); tx++)
        for (let ty = Math.floor(y0 / 512); ty <= Math.floor((y0 + H) / 512); ty++)
          s += `<img src="${esc(j.host)}${esc(f.path)}/256/7/${tx}/${ty}/2/1_1.png" style="left:${tx * 512 - x0}px;top:${ty * 512 - y0}px;width:512px;height:512px" alt="">`;
      return `<div class="rframe" data-t="${f.time}" style="opacity:${k === frames.length - 1 ? 1 : 0}">${s}</div>`;
    }).join('');
    const fr = [...layer.children]; let k = fr.length - 1, pause = 0;
    const show = () => { fr.forEach((el, n) => el.style.opacity = n === k ? 1 : 0); const tm = $('#rtime'); if (tm) tm.textContent = hm(+fr[k].dataset.t * 1000) + ' Uhr'; };
    show();
    radarTimer = setInterval(() => {
      if (!document.body.contains(layer)) return clearInterval(radarTimer);
      if (pause-- > 0) return;
      k = (k + 1) % fr.length; if (k === fr.length - 1) pause = 4;
      show();
    }, 600);
  } catch (e) { const tm = $('#rtime'); if (tm) tm.textContent = 'Radar gerade nicht abrufbar'; }
}

/* ---------- Große Wetterkarte (nach Thomas' Home-Assistant-Vorlage, im Butler-Design) ---------- */
function wxKind(code, day = 1) {
  if ([0].includes(code)) return day ? 'sun' : 'moon';
  if ([1, 2].includes(code)) return day ? 'partly' : 'partlynight';
  if (code === 3) return 'cloud';
  if ([45, 48].includes(code)) return 'fog';
  if ([71, 73, 75, 77, 85, 86].includes(code)) return 'snow';
  if ([95, 96, 99].includes(code)) return 'storm';
  if (code >= 51) return 'rain';
  return 'cloud';
}
// Animierte Symbole: Sonne strahlt, Wolken ziehen, Regen fällt, Schnee rieselt
function wxIcon(kind, size = 120) {
  const sun = (cx, cy, r) => `<g class="a-sun"><circle cx="${cx}" cy="${cy}" r="${r}" fill="#FFB400"/><g class="a-rays" style="transform-origin:${cx}px ${cy}px" stroke="#FFB400" stroke-width="4" stroke-linecap="round">${[0, 45, 90, 135, 180, 225, 270, 315].map(a => { const rad = a * Math.PI / 180; return `<line x1="${cx + Math.cos(rad) * (r + 7)}" y1="${cy + Math.sin(rad) * (r + 7)}" x2="${cx + Math.cos(rad) * (r + 14)}" y2="${cy + Math.sin(rad) * (r + 14)}"/>`; }).join('')}</g></g>`;
  const moon = `<path class="a-float" d="M62 22a26 26 0 1 0 22 38A22 22 0 0 1 62 22z" fill="#F5C84C"/>`;
  const cloud = (cls = 'a-drift', fill = 'var(--wxcloud)', dx = 0, dy = 0) => `<g class="${cls}"><path transform="translate(${dx} ${dy})" d="M30 82h50a16 16 0 0 0 0-32 22 22 0 0 0-42-6A16 16 0 0 0 30 82z" fill="${fill}" stroke="var(--wxcloudline)" stroke-width="2"/></g>`;
  const drops = `<g class="a-rain" stroke="#2E86DE" stroke-width="4" stroke-linecap="round"><line x1="40" y1="90" x2="36" y2="100"/><line x1="58" y1="90" x2="54" y2="100" style="animation-delay:.3s"/><line x1="76" y1="90" x2="72" y2="100" style="animation-delay:.6s"/></g>`;
  const flakes = `<g class="a-snow" fill="#7FB3E6"><circle cx="40" cy="94" r="3.5"/><circle cx="58" cy="94" r="3.5" style="animation-delay:.5s"/><circle cx="76" cy="94" r="3.5" style="animation-delay:1s"/></g>`;
  const bolt = `<path class="a-flash" d="M60 84l-8 14h8l-5 14 14-18h-8l6-10z" fill="#FFB400"/>`;
  const fog = `<g class="a-fog" stroke="var(--wxcloudline)" stroke-width="5" stroke-linecap="round"><line x1="22" y1="88" x2="98" y2="88"/><line x1="30" y1="100" x2="90" y2="100" style="animation-delay:.8s"/></g>`;
  const body = {
    sun: sun(60, 60, 22),
    moon,
    partly: sun(44, 42, 17) + cloud('a-drift', 'var(--wxcloud)', 8, 4),
    partlynight: `<g transform="translate(-14 -14) scale(.8)">${moon}</g>` + cloud('a-drift', 'var(--wxcloud)', 8, 4),
    cloud: cloud('a-drift2', 'var(--wxcloud2)', -12, -12) + cloud(),
    fog: cloud('a-drift', 'var(--wxcloud)', 0, -10) + fog,
    rain: cloud('a-drift', 'var(--wxcloud2)', 0, -14) + drops,
    snow: cloud('a-drift', 'var(--wxcloud)', 0, -14) + flakes,
    storm: cloud('a-drift', 'var(--wxcloud2)', 0, -18) + bolt
  }[kind] || cloud();
  return `<svg class="wxi" viewBox="0 0 120 120" width="${size}" height="${size}" aria-hidden="true">${body}</svg>`;
}
let clockTimer = null;
function tickClock() {
  const c = $('#wxclock'); if (!c) return clearInterval(clockTimer);
  c.textContent = new Date().toLocaleTimeString('de-DE', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
  const d = $('#wxdate'); if (d) d.textContent = new Date().toLocaleDateString('de-DE', { timeZone: TZ, day: 'numeric', month: 'long', year: 'numeric' });
}
let wxBigCache = null;
async function loadWeatherBig(el) {
  if (!el) return;
  const { lat, lon, place } = el.dataset;
  try {
    if (!wxBigCache || wxBigCache.key !== lat + lon || wxBigCache.until < Date.now()) {
      const u = `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(lat)}&longitude=${encodeURIComponent(lon)}&current=temperature_2m,weather_code,is_day&hourly=temperature_2m,weather_code,is_day&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=Europe%2FBerlin&forecast_days=5&forecast_hours=12`;
      wxBigCache = { key: lat + lon, until: Date.now() + 20 * 60e3, j: await (await fetch(u)).json() };
    }
    const j = wxBigCache.j, c = j.current, h = j.hourly, d = j.daily;
    const nowH = new Date().getHours();
    const hours = h.time.map((t, k) => ({ t, temp: Math.round(h.temperature_2m[k]), kind: wxKind(h.weather_code[k], h.is_day[k]) }))
      .filter(x => new Date(x.t).getTime() > Date.now() - 3600e3).slice(1, 8);
    const days = d.time.map((t, k) => ({ t, code: d.weather_code[k], max: Math.round(d.temperature_2m_max[k]), min: Math.round(d.temperature_2m_min[k]) }));
    const lo = Math.min(...days.map(x => x.min)), hi = Math.max(...days.map(x => x.max)), span = Math.max(1, hi - lo);
    const pct = v => Math.round((v - lo) / span * 100);
    const cur = Math.round(c.temperature_2m);
    const color = v => v <= 0 ? '#7FB3E6' : v <= 8 ? '#6CC3D5' : v <= 16 ? '#7CCB9B' : v <= 24 ? '#F2C14E' : '#F28B50';
    el.innerHTML = `<div class="wxtop"><div class="wxbigic">${wxIcon(wxKind(c.weather_code, c.is_day), 132)}</div>
      <div class="wxclockbox"><div class="wxnowline"><span>🌡️ ${cur}°C</span><span>${esc(wxOf(c.weather_code)[2])}</span></div>
      <div class="wxclock" id="wxclock"></div><div class="wxdate">${IC.cal}<span id="wxdate"></span></div></div></div>
      <div class="wxhours"><div class="wxh"><small>Jetzt</small>${wxIcon(wxKind(c.weather_code, c.is_day), 40)}<b>${cur}°C</b></div>${hours.map(x => `<div class="wxh"><small>${x.t.slice(11, 16)}</small>${wxIcon(x.kind, 40)}<b>${x.temp}°C</b></div>`).join('')}</div>
      <div class="wxdaylist">${days.map((x, k) => `<div class="wxd"><span class="wxdn">${k === 0 ? 'Heute' : esc(new Date(x.t + 'T12:00').toLocaleDateString('de-DE', { weekday: 'short' }).replace('.', ''))}</span>
        ${wxIcon(wxKind(x.code), 34)}<span class="wxmin">${x.min}°C</span>
        <span class="wxbar"><i style="left:${pct(x.min)}%;right:${100 - pct(x.max)}%;background:linear-gradient(90deg,${color(x.min)},${color(x.max)})"></i>${k === 0 ? `<em style="left:${Math.min(100, Math.max(0, pct(cur)))}%"></em>` : ''}</span>
        <span class="wxmax">${x.max}°C</span></div>`).join('')}</div>
      ${place ? `<small class="muted wxplace">${esc(place)}</small>` : ''}`;
    tickClock(); clearInterval(clockTimer); clockTimer = setInterval(tickClock, 15000);
    void nowH;
  } catch (e) { el.innerHTML = '<span class="muted">Das Wetter ist gerade nicht abrufbar.</span>'; }
}

/* ---------- Ort suchen (für Wetter und Regenradar im Admin) ---------- */
async function geoSearch(term) {
  const j = await (await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(term)}&count=6&language=de&format=json`)).json();
  return (j.results || []).map(r => ({ name: r.name, sub: [r.postcodes?.[0], r.admin3 || r.admin2, r.admin1].filter(Boolean).join(', '), lat: Math.round(r.latitude * 1e4) / 1e4, lon: Math.round(r.longitude * 1e4) / 1e4 }));
}
function bindGeo(d, pre) {
  d.addEventListener('click', async e => {
    const pick = e.target.closest('[data-geo]');
    if (pick) { d.querySelector('#' + pre + '_place').value = pick.dataset.name; d.querySelector('#' + pre + '_lat').value = pick.dataset.lat; d.querySelector('#' + pre + '_lon').value = pick.dataset.lon; d.querySelector('#' + pre + '_res').innerHTML = `<span class="pill ok">${IC.tick} ${esc(pick.dataset.name)} übernommen</span>`; return; }
    if (!e.target.closest('[data-geosearch]')) return;
    const box = d.querySelector('#' + pre + '_res');
    box.innerHTML = '<span class="muted">Suche läuft …</span>';
    try {
      const res = await geoSearch(d.querySelector('#' + pre + '_place').value.trim());
      box.innerHTML = res.length ? res.map(r => `<button type="button" class="chip" data-geo data-name="${esc(r.name)}" data-lat="${r.lat}" data-lon="${r.lon}">${esc(r.name)} <small class="muted">${esc(r.sub)}</small></button>`).join('') : '<span class="muted">Nichts gefunden.</span>';
    } catch { box.innerHTML = '<span class="muted">Suche gerade nicht möglich.</span>'; }
  });
}
const geoFields = (pre, F, defPlace = '') => `<label class="f" for="${pre}_place">Ort</label>
  <div class="row"><input class="in-f grow" id="${pre}_place" value="${esc(F.place || defPlace)}"><button type="button" class="btn sec" data-geosearch>Ort suchen</button></div>
  <div class="chips" id="${pre}_res" style="margin-top:8px"></div>
  <div class="row" style="margin-top:8px"><input class="in-f grow" id="${pre}_lat" value="${esc(F.lat ?? 52.1253)}" aria-label="Breitengrad"><input class="in-f grow" id="${pre}_lon" value="${esc(F.lon ?? 7.3936)}" aria-label="Längengrad"></div>
  <small class="muted">Ort eintippen und „Ort suchen“ drücken, dann den richtigen Treffer antippen.</small>`;

function stationRow(st = {}) {
  return `<div class="strow card" ${st.img ? `data-img="${esc(st.img)}"` : ''}><div class="row"><span class="sic">${st.img ? `<img src="${esc(st.img)}" alt="">` : IC.radio}</span>
    <input class="in-f grow" data-sn maxlength="40" placeholder="Name, z. B. WDR 4" value="${esc(st.name || '')}"></div>
    <input class="in-f" data-su placeholder="https://…" value="${esc(st.url || '')}" style="margin-top:8px">
    <div class="row" style="margin-top:8px"><label class="btn ghost small filebtn">${IC.cam} Bild<input type="file" accept="image/*" data-stimg hidden></label>
    <button type="button" class="btn ghost small" data-sttest>Probehören</button><button type="button" class="btn ghost small" data-strm>Entfernen</button></div></div>`;
}
function bindStations(d) {
  const test = new Audio();
  d.addEventListener('close', () => { test.pause(); test.removeAttribute('src'); });
  d.addEventListener('click', e => {
    if (e.target.closest('[data-addst]')) { d.querySelector('#stl').insertAdjacentHTML('beforeend', stationRow()); return; }
    const row = e.target.closest('.strow'); if (!row) return;
    if (e.target.closest('[data-strm]')) { row.remove(); return; }
    if (e.target.closest('[data-sttest]')) {
      const b = e.target.closest('[data-sttest]');
      if (!test.paused) { test.pause(); b.textContent = 'Probehören'; return; }
      test.src = row.querySelector('[data-su]').value.trim();
      test.play().then(() => { b.textContent = 'Stopp'; }).catch(() => toast('Dieser Stream lässt sich nicht abspielen.', true));
    }
  });
  d.addEventListener('change', async e => {
    const inp = e.target.closest('[data-stimg]'); const f = inp?.files[0]; if (!f) return;
    const row = inp.closest('.strow');
    try { const url = await blobToDataURL(await shrinkImage(f, 200, true)); row.dataset.img = url; row.querySelector('.sic').innerHTML = `<img src="${esc(url)}" alt="">`; } catch (err) { fail(err); }
  });
}

/* ---------- Admin: Anzeigenamen von Oma und Opa ---------- */
async function adminNames() {
  cache.names = null; cache.groups = null; await groups();
  const N = cache.names = await q(sb.from('senior_names').select('*'));
  const P = parentsList(), G = cache.groups;
  const helpers = Object.values(cache.people).filter(p => p.active && p.role !== 'eltern').sort((a, b) => a.display_name.localeCompare(b.display_name, 'de'));
  const cell = (s, g) => esc(N.find(n => n.senior === s && n.group_id === g)?.name || '');
  app().innerHTML = header('Anzeigenamen', '#/admin') + `<main class="wrap" style="max-width:900px"><div class="stack">
    <h1>Wie heißen Oma und Opa?</h1>
    <p class="muted">Je nach Gruppe heißen ${P.map(p => esc(p.display_name)).join(' und ') || 'Oma und Opa'} anders, zum Beispiel für die Kinder „Mama“ und „Papa“, für die Enkel „Oma“ und „Opa“. Leer lassen heißt: der normale Name. Das gilt in der App und in den Mitteilungen aufs Handy. Ist jemand in mehreren Gruppen, zählt zuerst die Gruppe (Kinder, Enkelkinder …), dann die Familie.</p>
    ${P.length ? `<div class="card" style="overflow-x:auto"><table class="ntable"><thead><tr><th>Gruppe</th>${P.map(p => `<th>${esc(p.display_name)}</th>`).join('')}</tr></thead>
      <tbody>${G.map(g => `<tr><td><b>${esc(g.name)}</b><br><small class="muted">${g.kind === 'familie' ? 'Familie' : 'Gruppe'}${groupFilled(g) ? '' : ' · noch leer'}</small></td>${P.map(p => `<td><input class="in-f" data-s="${p.id}" data-g="${g.id}" maxlength="40" value="${cell(p.id, g.id)}" placeholder="${esc(p.display_name)}"></td>`).join('')}</tr>`).join('')}</tbody></table>
      <button class="btn" data-savegroups style="margin-top:14px">Speichern</button></div>
    <div class="card stack"><h2>Für einzelne Personen</h2><p class="muted">Geht vor der Gruppe, zum Beispiel wenn ein Enkel „Omi“ sagt.</p>
      ${N.filter(n => n.person).map(n => `<div class="row"><span class="grow"><b>${esc(name(n.person))}</b> sagt zu ${esc(cache.people[n.senior]?.display_name || '?')}: <b>„${esc(n.name)}“</b></span><button class="btn ghost small" data-delname="${n.id}">Entfernen</button></div>`).join('') || '<p class="muted">Noch keine.</p>'}
      <div class="row"><select class="in-f" id="np" style="width:auto">${helpers.map(p => `<option value="${p.id}">${esc(p.display_name)}</option>`).join('')}</select>
        <span>sagt zu</span><select class="in-f" id="ns" style="width:auto">${P.map(p => `<option value="${p.id}">${esc(p.display_name)}</option>`).join('')}</select>
        <input class="in-f" id="nn" maxlength="40" placeholder="z. B. Omi" style="max-width:180px"><button class="btn sec" data-addname>Hinzufügen</button></div></div>`
    : '<div class="card empty">Es gibt noch keine Benutzer mit der Rolle Oma/Opa.</div>'}
  </div></main>` + tabs('admin');
  bindHeader();
  app().onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    try {
      if ('savegroups' in b.dataset) {
        const rows = [...app().querySelectorAll('input[data-g]')].map(i => ({ senior: i.dataset.s, group_id: +i.dataset.g, name: i.value.trim() })).filter(r => r.name);
        await q(sb.from('senior_names').delete().not('group_id', 'is', null));
        if (rows.length) await q(sb.from('senior_names').insert(rows));
        toast('Gespeichert.'); cache.names = null; return route(true);
      }
      if ('addname' in b.dataset) {
        const v = $('#nn').value.trim(); if (!v) return toast('Bitte einen Namen eintippen.', true);
        await q(sb.from('senior_names').delete().eq('senior', $('#ns').value).eq('person', $('#np').value));
        await q(sb.from('senior_names').insert({ senior: $('#ns').value, person: $('#np').value, name: v }));
        toast('Gespeichert.'); cache.names = null; return route(true);
      }
      if (b.dataset.delname) { await q(sb.from('senior_names').delete().eq('id', +b.dataset.delname)); cache.names = null; return route(true); }
    } catch (err) { fail(err); }
  };
}

/* ---------- Admin: Mitteilungstexte pro Kachel ---------- */
const PUSH_DEFAULT = { einkauf: '{Name} hat einen Einkaufszettel geschrieben 🛒', fahrt: '{Name} sucht eine Mitfahrgelegenheit 🚗', arzt: '{Name} hat eine Bitte rund um Arzt und Apotheke 💊', technik: '{Name} hat eine Frage zur Technik 📱', defekt: 'Bei {Name} ist etwas kaputt 🔧', besuch: '{Name} möchte etwas mit dir besprechen ☕', termine: '{Name} sucht eine Fahrt zum Termin 🚗', einladung: '💌 {Name} lädt ein: {Titel}' };
const pushDefault = t => PUSH_DEFAULT[t.key] || '{Name} hat eine Anfrage: {Titel}';
const pushTiles = () => (cache.tiles || []).filter(t => ['anfrage', 'einkauf', 'termine', 'einladung'].includes(t.kind));
async function adminTexts() {
  cache.tiles = null; await tiles();
  const P = parentsList(), ex = P[0]?.display_name || 'Agnes';
  const T = pushTiles();
  const prev = (tpl, t) => esc(String(tpl || '').replaceAll('{Name}', ex).replaceAll('{Titel}', t.kind === 'einkauf' ? 'Einkauf' : 'Beispiel'));
  app().innerHTML = header('Mitteilungstexte', '#/admin') + `<main class="wrap" style="max-width:820px"><div class="stack">
    <h1>Mitteilungstexte</h1>
    <p class="muted">So lautet die Mitteilung aufs Handy, wenn eine neue Anfrage kommt. <b>{Name}</b> wird durch den Namen ersetzt (je nach Empfänger z. B. „Mama“ oder „Oma“), <b>{Titel}</b> durch das, worum es geht. Darunter steht in der Mitteilung immer der Titel.</p>
    <div class="card stack">${T.map(t => `<div class="ptxt"><label class="f" for="pt_${esc(t.key)}">${IC[t.icon] || IC.sonst} ${esc(t.title)}${t.active ? '' : ' <small class="muted">(Kachel aus)</small>'}</label>
      <div class="row"><input class="in-f grow" id="pt_${esc(t.key)}" data-key="${esc(t.key)}" maxlength="120" value="${esc(t.fields?.push || pushDefault(t))}"><button type="button" class="btn ghost small" data-def="${esc(t.key)}">Standard</button></div>
      <small class="muted">Beispiel: „<span data-prev="${esc(t.key)}">${prev(t.fields?.push || pushDefault(t), t)}</span>“</small></div>`).join('')}
      <div class="ptxt"><label class="f">${IC.notfall} Notfall</label><div class="code">🚨 NOTFALL: {Name} · {Name} braucht sofort Hilfe! Bitte melden.</div><small class="muted">Bleibt fest, damit ein Notfall immer sofort auffällt.</small></div>
      <button class="btn" data-save style="align-self:flex-start">Speichern</button></div>
  </div></main>` + tabs('admin');
  bindHeader();
  app().oninput = e => { const i = e.target.closest('[data-key]'); if (i) { const t = T.find(x => x.key === i.dataset.key); app().querySelector(`[data-prev="${i.dataset.key}"]`).innerHTML = prev(i.value, t); } };
  app().onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.def) { const i = $('#pt_' + b.dataset.def); i.value = pushDefault(T.find(x => x.key === b.dataset.def)); i.dispatchEvent(new Event('input', { bubbles: true })); return; }
    if (!('save' in b.dataset)) return;
    try {
      for (const t of T) {
        const v = $('#pt_' + t.key).value.trim() || pushDefault(t);
        if (v !== t.fields?.push) await q(sb.from('tiles').update({ fields: { ...(t.fields || {}), push: v } }).eq('key', t.key));
      }
      toast('Gespeichert.'); cache.tiles = null; route(true);
    } catch (err) { fail(err); }
  };
}

/* ---------- Admin: Verstärkter Notfall-Alarm ---------- */
async function adminAlarm() {
  cache.settings = null; await settings();
  const secs = await q(sb.from('secrets').select('*').in('key', ['ha_webhook', 'ha_hook_id']));
  const url = secs.find(x => x.key === 'ha_webhook')?.value || '';
  // Die Webhook-Kennung bleibt gleich, damit der kopierte Text zur Adresse passt
  let hookId = url.match(/webhook\/([A-Za-z0-9_-]+)/)?.[1] || secs.find(x => x.key === 'ha_hook_id')?.value;
  if (!hookId) { hookId = 'butler-notfall-' + rid() + rid(); await q(sb.from('secrets').upsert({ key: 'ha_hook_id', value: hookId })); }
  const withPhone = Object.values(cache.people).filter(p => p.active && p.phone && p.role !== 'eltern');
  const to = setting('alarm_sms_to', []) || [];
  const sw = (k, l, sub) => `<label class="check"><input type="checkbox" data-set="${k}" ${setting(k, false) ? 'checked' : ''}> <span>${l}${sub ? `<br><small class="muted">${sub}</small>` : ''}</span></label>`;
  const yaml = `automation:
  - alias: "Butler Notfall"
    trigger:
      - platform: webhook
        webhook_id: "${hookId}"
        allowed_methods: [POST]
        local_only: false
    action:
      - choose:
          - conditions: "{{ trigger.json.ereignis in ['notfall', 'test'] }}"
            sequence:
              - service: notify.alexa_media
                data:
                  target: [media_player.echo_show]   # deine Echo-Geräte
                  message: "{{ trigger.json.text }}"
                  data: { type: announce }
              - service: light.turn_on
                target: { entity_id: light.flur }      # deine Lampe
                data: { color_name: red, brightness: 255, flash: long }
          - conditions: "{{ trigger.json.ereignis in ['uebernommen', 'ende'] }}"
            sequence:
              - service: notify.alexa_media
                data:
                  target: [media_player.echo_show]
                  message: "{{ trigger.json.text }}"
                  data: { type: announce }`;
  app().innerHTML = header('Notfall-Alarm', '#/admin') + `<main class="wrap" style="max-width:820px"><div class="stack">
    <h1>Verstärkter Notfall-Alarm</h1>
    <p class="muted">Die normale Mitteilung aufs Handy bleibt immer. Ist ein iPhone stumm geschaltet oder im Fokus-Modus, bleibt sie aber leise. Dafür gibt es hier zwei zusätzliche Wege. Der Butler ersetzt keinen Hausnotruf.</p>
    <div class="card stack">${sw('alarm_plus_on', '<b>Verstärkten Alarm einschalten</b>', 'Schaltet beide Wege unten frei. Aus = nur die normale Mitteilung.')}</div>
    <div class="card stack"><h2>1. Home Assistant (kostenlos, empfohlen)</h2>
      <p>Beim Notfall schickt der Butler eine Nachricht an Home Assistant. Dort löst eine Automation zum Beispiel eine <b>Alexa-Durchsage auf allen Echos</b> aus und lässt eine <b>Lampe rot blinken</b>. Wenn jemand übernimmt oder Entwarnung gibt, kommt eine zweite Nachricht.</p>
      <ol><li>In Home Assistant unter <b>Einstellungen → Automationen</b> eine neue Automation anlegen, oben rechts <b>⋮ → In YAML bearbeiten</b>, den Text unten einfügen und Echo- und Lampen-Namen anpassen. (Für die Durchsage braucht es „Alexa Media Player“ aus HACS.)</li>
      <li>Die Webhook-Adresse unten eintragen. Sie lautet <b>https://DEINE-HOME-ASSISTANT-ADRESSE/api/webhook/${esc(hookId)}</b>. Home Assistant muss dafür aus dem Internet erreichbar sein (z. B. über Nabu Casa: die Adresse steht unter Einstellungen → Home Assistant Cloud).</li>
      <li>Auf <b>Test schicken</b> tippen. Dann sollte Alexa „Das ist ein Test vom Butler“ sagen.</li></ol>
      <div class="code" style="white-space:pre;overflow-x:auto;word-break:normal">${esc(yaml)}</div>
      <button class="btn ghost small" data-copy style="align-self:flex-start">Text kopieren</button>
      <label class="f" for="hw">Webhook-Adresse</label><input class="in-f" id="hw" value="${esc(url)}" placeholder="https://….ui.nabu.casa/api/webhook/${esc(hookId)}" autocomplete="off">
      <div class="row"><button class="btn" data-savehook>Speichern</button><button class="btn sec" data-test ${url ? '' : 'disabled'}>Test schicken</button></div>
      <small class="muted">Die Adresse sieht nur der Admin. Sie wird nirgends angezeigt.</small></div>
    <div class="card stack"><h2>2. SMS oder Anruf (kostet ein paar Cent)</h2>
      <p>Ein Anruf klingelt auch, wenn das Handy auf lautlos steht (wenn der Anrufer als Favorit gespeichert ist bzw. „Wiederholte Anrufe“ erlaubt sind). Das geht über den Dienst <b>Twilio</b> (Konto nötig, ca. 8 Cent pro SMS, ca. 15 Cent pro Anruf).</p>
      ${sw('alarm_sms_on', 'SMS beim Notfall schicken')}
      ${sw('alarm_call_on', 'Beim Notfall anrufen (Ansage)')}
      <label class="f">An wen?</label>
      ${withPhone.length ? withPhone.map(p => `<label class="check"><input type="checkbox" name="smsto" value="${p.id}" ${to.includes(p.id) ? 'checked' : ''}> ${esc(p.display_name)} <small class="muted">${esc(p.phone)}</small></label>`).join('') + `<button class="btn sec small" data-saveto style="align-self:flex-start">Empfänger speichern</button>`
        : '<p class="muted">Noch niemand hat eine Telefonnummer. Die trägst du unter Benutzer und Familien ein.</p>'}
      <details><summary><b>So richtest du Twilio ein</b></summary><ol>
        <li>Auf <b>twilio.com</b> ein Konto anlegen und eine Telefonnummer kaufen (ca. 1 € im Monat).</li>
        <li>In Supabase: <b>Edge Functions → Secrets</b> drei Einträge anlegen: <b>TWILIO_ACCOUNT_SID</b>, <b>TWILIO_AUTH_TOKEN</b> (beide aus der Twilio-Übersicht) und <b>TWILIO_FROM</b> (deine Twilio-Nummer, z. B. +4915112345678).</li>
        <li>Die Schlüssel nie in einen Chat kopieren. Ohne die drei Einträge wird nichts verschickt und nichts kostet Geld.</li></ol></details></div>
  </div></main>` + tabs('admin');
  bindHeader();
  app().onchange = async e => {
    const c = e.target.closest('[data-set]'); if (!c) return;
    try { await q(sb.from('settings').upsert({ key: c.dataset.set, value: c.checked })); cache.settings = null; await settings(); toast('Gespeichert.'); } catch (err) { fail(err); }
  };
  app().onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    try {
      if ('copy' in b.dataset) { await navigator.clipboard.writeText(yaml); toast('Kopiert.'); }
      if ('savehook' in b.dataset) {
        const v = $('#hw').value.trim();
        if (v && !/^https?:\/\/\S+$/.test(v)) return toast('Die Adresse muss mit https:// beginnen.', true);
        if (v) await q(sb.from('secrets').upsert({ key: 'ha_webhook', value: v })); else await q(sb.from('secrets').delete().eq('key', 'ha_webhook'));
        toast('Gespeichert.'); route(true);
      }
      if ('test' in b.dataset) { const ok = await rpc('admin_test_alarm'); toast(ok ? 'Test verschickt. Hat Alexa etwas gesagt?' : 'Konnte nicht verschickt werden.', !ok); }
      if ('saveto' in b.dataset) {
        const ids = [...app().querySelectorAll('input[name=smsto]:checked')].map(i => i.value);
        await q(sb.from('settings').upsert({ key: 'alarm_sms_to', value: ids })); cache.settings = null; toast('Gespeichert.');
      }
    } catch (err) { fail(err); }
  };
}


/* =====================================================================
   Mehrere Familien: Anmelden mit Familien-ID, Familie anlegen, Einladungen,
   Passwort vergessen, Master-Bereich
   ===================================================================== */
const CODE_RE = /^[A-Z0-9]{4}$/;
const normCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
function publicPage(page) {
  return ({
    login: (a, b) => renderLogin(a === 'weitere', a === 'weitere' ? b : a),
    vergessen: () => renderForgot(),
    'familie-neu': () => renderRegister(),
    bestaetigen: t => renderConfirm(t),
    beitreten: t => renderJoin(t),
    'partner-anmelden': () => renderPartnerLogin(),
    'partner-einladung': t => renderPartnerInvite(t),
    passwort: t => renderReset(t)
  })[page] || null;
}
function pubShell(title, sub, inner, back) {
  document.body.classList.remove('big');
  app().innerHTML = `<main class="wrap" style="max-width:560px"><div class="center stack">
    <div class="hello" style="justify-content:center;flex-direction:column;text-align:center"><span class="fig">${BUTLER}</span>
    <h1>${esc(title)}</h1>${sub ? `<p class="muted">${sub}</p>` : ''}</div>${inner}
    ${back === false ? '' : `<p style="text-align:center"><a href="${back || '#/login'}">Zurück zur Anmeldung</a></p>`}</div></main>`;
  brandPublic();
}
const pwPair = (pre, min = 8) => `<label class="f" for="${pre}1">Passwort <small class="muted">(mindestens ${min} Zeichen)</small></label>
  <div class="pwbox"><input class="in-f" id="${pre}1" type="password" autocomplete="new-password" required minlength="${min}">${eyeBtn(pre + '1')}</div>
  <label class="f" for="${pre}2">Passwort wiederholen</label>
  <div class="pwbox"><input class="in-f" id="${pre}2" type="password" autocomplete="new-password" required>${eyeBtn(pre + '2')}</div>`;
function pwPairRead(root, pre, min = 8) {
  const a = root.querySelector('#' + pre + '1').value, b = root.querySelector('#' + pre + '2').value;
  if (a !== b) throw new Error('Die beiden Passwörter sind nicht gleich. Bitte nochmal eingeben.');
  if (a.length < min) throw new Error(`Das Passwort braucht mindestens ${min} Zeichen.`);
  return a;
}
const codeField = (id, v) => `<label class="f" for="${id}">Familien-ID <small class="muted">(4 Zeichen)</small></label>
  <input class="in-f code-in" id="${id}" value="${esc(v || '')}" maxlength="6" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="z. B. K7RM" required>`;
function bindCode(root) {
  root.querySelectorAll('.code-in').forEach(i => i.addEventListener('input', () => { const p = i.selectionStart; i.value = normCode(i.value).slice(0, 4); i.setSelectionRange?.(p, p); }));
}
async function busy(btn, fn) {
  btn.disabled = true;
  try { await fn(); } catch (err) { fail(err); }
  btn.disabled = false;
}

/* ---------- Anmelden ---------- */
function renderLogin(more, codeArg) {
  const code = normCode(codeArg) || store.get(FAM_KEY, '') || '';
  if (CODE_RE.test(normCode(codeArg))) store.set(FAM_KEY, normCode(codeArg));
  document.body.classList.remove('big');
  app().innerHTML = `<main class="wrap"><div class="center stack">
    <div class="hello" style="justify-content:center;flex-direction:column;text-align:center"><span class="fig">${BUTLER}</span>
    <h1>${more ? 'Weitere Person' : `Willkommen bei <span data-appn>${esc(APPN)}</span>`}</h1>
    <p class="muted">${more ? 'Zum Beispiel Opa auf demselben iPad – oder du in einer weiteren Familie.' : 'Bitte einmal anmelden. Danach bleibt das Gerät angemeldet.'}</p></div>
    <form class="card" id="lf">
      ${codeField('fc', code)}
      <label class="f" for="u">Benutzername</label><input class="in-f" id="u" autocomplete="username" autocapitalize="none" spellcheck="false" required>
      <label class="f" for="p">Passwort</label><div class="pwbox"><input class="in-f" id="p" type="password" autocomplete="current-password" required>${eyeBtn('p')}</div>
      <button class="btn wide" style="margin-top:18px">Anmelden</button>
      ${more ? `<a class="btn ghost wide" style="margin-top:10px" href="#/">Abbrechen</a>` : `<p class="forgot"><a href="#/vergessen">Passwort oder Familien-ID vergessen?</a></p>`}
    </form>
    ${more ? '' : `<div class="loginmore" role="navigation" aria-label="Weitere Möglichkeiten">
      <a class="lm" href="#/familie-neu">${IC.home}<b>Neue Familie</b><small>anlegen</small></a>
      <a class="lm" href="demo/">${IC.play}<b>Ausprobieren</b><small>Beispiel-Familie</small></a>
      <a class="lm" href="#/partner-anmelden">${IC.key}<b>Partner</b><small>Bereich</small></a></div>`}
    </div></main>`;
  bindEyes($('#lf')); bindCode($('#lf'));
  if (code) $('#u').focus();
  if (!more) brandPublic();
  $('#lf').onsubmit = async e => {
    e.preventDefault();
    const c = normCode($('#fc').value);
    if (!CODE_RE.test(c)) return toast('Die Familien-ID hat 4 Zeichen, z. B. K7RM.', true);
    await busy(e.target.querySelector('button'), async () => {
      if (await login(c, $('#u').value.trim().toLowerCase(), $('#p').value)) { location.hash = '#/'; route(); }
    });
  };
}

/* ---------- Passwort / Familien-ID vergessen ---------- */
function renderForgot() {
  pubShell('Vergessen?', 'Kein Problem. Gib die E-Mail-Adresse ein, mit der du angemeldet bist. Du bekommst einen Link für ein neues Passwort – und deine Familien-ID steht auch drin.',
    `<form class="card" id="ff"><label class="f" for="fm">E-Mail</label><input class="in-f" id="fm" type="email" autocomplete="email" required>
     <button class="btn wide" style="margin-top:18px">Link schicken</button></form>
     <p class="muted" style="text-align:center">Ohne eigene E-Mail (z. B. Oma, Opa, Kinder)? Dann kann der Admin eurer Familie ein neues Passwort festlegen.</p>`);
  $('#ff').onsubmit = e => {
    e.preventDefault();
    busy(e.target.querySelector('button'), async () => {
      await prpc('reset_request', { p_email: $('#fm').value.trim() });
      pubShell('Schau in dein Postfach', 'Wenn es zu dieser Adresse ein Konto gibt, ist die Mail gleich da. Der Link gilt 2 Stunden. Keine Mail? Bitte auch im Spam-Ordner nachsehen.', '');
    });
  };
}
async function renderReset(token) {
  let info;
  try { info = await prpc('reset_info', { p_token: token }); }
  catch (err) { return pubShell('Link abgelaufen', esc(err.message), `<a class="btn wide" href="#/vergessen">Neuen Link anfordern</a>`); }
  const fams = info?.families || [];
  pubShell('Neues Passwort', 'Lege ein neues Passwort fest. Es gilt für alle deine Familien.',
    `${fams.length ? `<div class="card stack"><h2>Deine Zugänge</h2>${fams.map(f => `<p><b>${esc(f.family)}</b><br>Familien-ID <b class="code-big">${esc(f.code)}</b> · Benutzername <b>${esc(f.username)}</b></p>`).join('')}</div>` : ''}
     <form class="card" id="rf">${pwPair('rp')}<button class="btn wide" style="margin-top:18px">Passwort speichern</button></form>`, false);
  bindEyes($('#rf'));
  $('#rf').onsubmit = e => {
    e.preventDefault();
    busy(e.target.querySelector('button'), async () => {
      await prpc('reset_password', { p_token: token, p_password: pwPairRead($('#rf'), 'rp') });
      pubShell('Passwort geändert', 'Jetzt mit dem neuen Passwort anmelden.', fams.map(f => `<a class="btn wide" href="#/login/${esc(f.code)}">Anmelden bei ${esc(f.family)}</a>`).join('') || `<a class="btn wide" href="#/login">Anmelden</a>`, false);
    });
  };
}

/* ---------- Neue Familie anlegen ---------- */
function renderRegister() {
  pubShell('Neue Familie anlegen', 'Du wirst Admin eurer Familie und lädst danach alle anderen ein. Nach dem Anlegen bekommst du eine E-Mail zum Bestätigen.',
    `<form class="card" id="nf">
      <label class="f" for="nfn">Name der Familie</label><input class="in-f" id="nfn" required maxlength="60" placeholder="z. B. Familie Schröder">
      <label class="f" for="nfd">Dein Name</label><input class="in-f" id="nfd" required maxlength="40" placeholder="z. B. Thomas">
      <label class="f" for="nfu">Benutzername (zum Anmelden)</label><input class="in-f" id="nfu" required pattern="[a-zA-Z0-9._\\-]{2,30}" autocapitalize="none" spellcheck="false" placeholder="z. B. thomas">
      <label class="f" for="nfm">Deine E-Mail</label><input class="in-f" id="nfm" type="email" autocomplete="email" required>
      ${pwPair('nfp')}
      <p class="muted" style="margin-top:12px">Hast du schon ein Konto (z. B. als Helfer in einer anderen Familie)? Dann nimm dieselbe E-Mail und dasselbe Passwort.</p>
      <button class="btn wide" style="margin-top:12px">Familie anlegen</button></form>`);
  bindEyes($('#nf'));
  $('#nfd').oninput = () => { const u = $('#nfu'); if (!u.dataset.touched) u.value = $('#nfd').value.split(' ')[0].toLowerCase().replace(/[^a-z0-9._-]/g, ''); };
  $('#nfu').oninput = e => { e.target.dataset.touched = 1; };
  $('#nf').onsubmit = e => {
    e.preventDefault();
    busy(e.target.querySelector('button'), async () => {
      await prpc('register_family', {
        p_family_name: $('#nfn').value.trim(), p_display_name: $('#nfd').value.trim(),
        p_username: $('#nfu').value.trim().toLowerCase(), p_email: $('#nfm').value.trim(), p_password: pwPairRead($('#nf'), 'nfp'),
        p_channel: CHANNEL || null
      });
      pubShell('Fast geschafft', `Wir haben eine E-Mail an <b>${esc($('#nfm').value.trim())}</b> geschickt. Bitte den Link darin antippen (gilt 48 Stunden). Keine Mail? Bitte auch im Spam-Ordner nachsehen.`, '');
    });
  };
}
async function renderConfirm(token) {
  pubShell('Einen Moment …', '', '', false);
  try {
    const r = await prpc('confirm_family', { p_token: token });
    if (r.status === 'aktiv') {
      store.set(FAM_KEY, r.code);
      pubShell('Es kann losgehen!', `Die Familie <b>${esc(r.family_name)}</b> ist freigeschaltet. Merk dir eure Familien-ID – du brauchst sie zum Anmelden (steht auch in der E-Mail).`,
        `<div class="card center"><span class="code-big">${esc(r.code)}</span></div><a class="btn wide" href="#/login/${esc(r.code)}">Jetzt anmelden</a>`, false);
    } else if (r.status === 'wartet') {
      pubShell('Danke!', `Die E-Mail ist bestätigt. Jetzt wird <b>${esc(r.family_name)}</b> noch freigegeben – du bekommst eine E-Mail mit eurer Familien-ID, sobald es losgeht.`, '');
    } else pubShell('Hinweis', `Diese Familie ist gerade nicht freigeschaltet (${esc(r.status)}).`, '');
  } catch (err) { pubShell('Das hat nicht geklappt', esc(err.message), ''); }
}

/* ---------- Einladung annehmen ---------- */
async function renderJoin(token) {
  let inv;
  try { inv = await prpc('invite_info', { p_token: token }); }
  catch (err) { return pubShell('Einladung', esc(err.message), ''); }
  const role = { eltern: 'Oma/Opa', helfer: 'Helfer', admin: 'Admin' }[inv.role] || 'Helfer';
  pubShell(`Willkommen, ${inv.display_name}!`, `Du bist eingeladen in die Familie <b>${esc(inv.family_name)}</b> (als ${esc(role)}).`,
    `<div class="chips" data-group="jw" style="justify-content:center"><button type="button" class="chip" data-v="neu" aria-pressed="true">Ich bin neu</button><button type="button" class="chip" data-v="alt" aria-pressed="false">Ich habe schon ein Konto</button></div>
    <form class="card" id="jn">
      <label class="f" for="jnu">Benutzername (zum Anmelden)</label><input class="in-f" id="jnu" required pattern="[a-zA-Z0-9._\\-]{2,30}" autocapitalize="none" spellcheck="false" value="${esc(inv.username || '')}">
      ${pwPair('jnp')}
      ${inv.email ? `<p class="muted" style="margin-top:12px">Deine E-Mail <b>${esc(inv.email)}</b> brauchst du, falls du mal dein Passwort vergisst.</p>` : ''}
      <button class="btn wide" style="margin-top:12px">Beitreten</button></form>
    <form class="card" id="ja" hidden>
      <p class="muted">Zum Beispiel, wenn du schon in einer anderen Familie hilfst. Melde dich mit deinem bisherigen Zugang an:</p>
      ${codeField('jac', store.get(FAM_KEY, ''))}
      <label class="f" for="jau">Benutzername</label><input class="in-f" id="jau" required autocapitalize="none" spellcheck="false">
      <label class="f" for="jap">Passwort</label><div class="pwbox"><input class="in-f" id="jap" type="password" autocomplete="current-password" required>${eyeBtn('jap')}</div>
      <label class="f" for="jan">Benutzername in der neuen Familie</label><input class="in-f" id="jan" required pattern="[a-zA-Z0-9._\\-]{2,30}" autocapitalize="none" spellcheck="false" value="${esc(inv.username || '')}">
      <button class="btn wide" style="margin-top:12px">Beitreten</button></form>`, false);
  bindChips(app()); bindEyes(app()); bindCode(app());
  app().querySelector('[data-group=jw]').addEventListener('click', () => setTimeout(() => {
    const alt = chipVal(app(), 'jw') === 'alt'; $('#jn').hidden = alt; $('#ja').hidden = !alt;
  }));
  $('#jn').onsubmit = e => {
    e.preventDefault();
    busy(e.target.querySelector('button'), async () => {
      const pw = pwPairRead($('#jn'), 'jnp');
      const r = await prpc('invite_join_new', { p_token: token, p_username: $('#jnu').value.trim().toLowerCase(), p_password: pw });
      if (await loginWith(r, pw)) { toast('Willkommen bei ' + APPN + '!'); location.hash = '#/'; route(); }
    });
  };
  $('#ja').onsubmit = e => {
    e.preventDefault();
    busy(e.target.querySelector('button'), async () => {
      const pw = $('#jap').value;
      const r0 = await prpc('login_check', { p_code: normCode($('#jac').value), p_username: $('#jau').value.trim().toLowerCase(), p_password: pw });
      if (r0?.error) throw new Error(r0.error);
      const tmp = window.supabase.createClient(CFG.url, CFG.anonKey, { auth: { storageKey: 'butler-tmp', persistSession: false, autoRefreshToken: false } });
      const { error } = await tmp.auth.signInWithPassword({ email: r0.email, password: pw });
      if (error) throw error;
      const { data: r, error: e2 } = await tmp.rpc('invite_join_me', { p_token: token, p_username: $('#jan').value.trim().toLowerCase() });
      await tmp.auth.signOut({ scope: 'local' }).catch(() => { });
      if (e2) throw e2;
      if (await loginWith({ ...r, email: r0.email }, pw)) { toast('Willkommen in der Familie ' + r.family_name + '!'); location.hash = '#/'; route(); }
    });
  };
}

/* ---------- Profil: meine Familien ---------- */
async function famCard(el) {
  if (!el) return;
  try {
    const [list, master, parts] = await Promise.all([rpc('my_families'), rpc('am_master').catch(() => false), rpc('my_partners').catch(() => [])]);
    const here = new Set(accounts().map(a => a.code));
    el.innerHTML = `<h2>Meine Familien</h2>
      <p class="muted">Jetzt: <b>${esc(fam?.name || '')}</b> · Familien-ID <b class="code-small">${esc(fam?.code || '')}</b></p>
      ${list.filter(f => f.code !== fam?.code).map(f => `<div class="row between"><span><b>${esc(f.name)}</b> <small class="muted">${esc(f.code)} · ${esc(f.username)}${f.status !== 'aktiv' ? ' · ' + esc(f.status) : ''}</small></span>
        ${f.status !== 'aktiv' ? '' : here.has(f.code) ? `<button class="btn sec small" data-fam="${esc(f.code)}">Wechseln</button>` : `<a class="btn sec small" href="#/login/weitere/${esc(f.code)}">Anmelden</a>`}</div>`).join('')}
      ${master ? `<a class="btn sec" href="#/master">Master-Bereich: Familien und Partner</a>` : parts.length ? `<a class="btn sec" href="#/partner${parts.length === 1 ? '/' + esc(parts[0].slug) : ''}">Partner-Bereich${parts.length === 1 ? ': ' + esc(parts[0].name) : ''}${parts.some(x => x.waiting) ? ` (${parts.reduce((n, x) => n + +x.waiting, 0)} warten)` : ''}</a>` : ''}`;
    el.onclick = async e => {
      const b = e.target.closest('[data-fam]'); if (!b) return;
      const a = accounts().find(x => x.code === b.dataset.fam && x.username === list.find(f => f.code === b.dataset.fam)?.username) || accounts().find(x => x.code === b.dataset.fam);
      me = null;
      if (a && await activate(accKey(a))) { location.hash = '#/'; route(); }
    };
  } catch (err) { el.innerHTML = `<h2>Meine Familien</h2><p class="muted">${esc(err.message)}</p>`; }
}

/* ---------- QR-Codes ---------- */
const QR_URL = 'vendor/js/qrcode.js'; // qrcode-generator 2.0.4, liegt bei der App
let qrLoad = null;
function loadQR() {
  if (window.qrcode) return Promise.resolve(window.qrcode);
  return qrLoad ||= new Promise((res, rej) => {
    const sc = document.createElement('script'); sc.src = QR_URL;
    sc.onload = () => window.qrcode ? res(window.qrcode) : rej(new Error('QR-Baustein fehlt'));
    sc.onerror = () => { qrLoad = null; rej(new Error('Keine Verbindung zum Internet.')); };
    document.head.append(sc);
  });
}
async function qrSvg(text) {
  const qr = (await loadQR())(0, 'M');
  qr.addData(text); qr.make();
  return qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
}
async function qrDialog(title, text, link, note) {
  const svg = await qrSvg(link);
  const d = dialog(`<div class="db center"><h2>${esc(title)}</h2>${text ? `<p class="muted">${text}</p>` : ''}
    <div class="qrbox">${svg}</div>${note ? `<p class="muted">${note}</p>` : ''}
    <div class="row" style="justify-content:center"><button class="btn sec small" data-copy>Link kopieren</button>${navigator.share ? `<button class="btn sec small" data-share>Teilen</button>` : ''}<button class="btn sec small" data-print>Drucken</button></div></div>
    <div class="df"><button class="btn" data-close>Fertig</button></div>`);
  d.addEventListener('click', e => {
    if (e.target.closest('[data-close]')) d.close();
    if (e.target.closest('[data-copy]')) navigator.clipboard.writeText(link).then(() => toast('Link kopiert.'));
    if (e.target.closest('[data-share]')) navigator.share({ title: APPN, text: title, url: link }).catch(() => { });
    if (e.target.closest('[data-print]')) printDoc(title, `<div style="text-align:center">${text ? `<p>${text}</p>` : ''}<div style="width:70mm;margin:10mm auto">${svg}</div>${note ? `<p>${note}</p>` : ''}</div>`);
  });
}

/* ---------- Verwalten → Benutzer: Einladungen ---------- */
const INV_ST = { eingeladen: ['eingeladen', 'warn'], aktiv: ['angenommen', 'ok'], abgelaufen: ['abgelaufen', ''], zurueckgezogen: ['zurückgezogen', 'red'] };
async function inviteSection(el, gs) {
  let rows = [];
  try { rows = await rpc('invite_list'); } catch (err) { el.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
  el.innerHTML = `<div class="row between"><h2>Einladen</h2><span class="muted">Familien-ID <b class="code-small">${esc(fam?.code || '')}</b></span></div>
    <p class="muted">Am einfachsten per E-Mail: Die Person bekommt einen Link, legt ihr Passwort selbst fest und ist dabei. Ohne E-Mail: QR-Code vor Ort scannen lassen. Jede Einladung gilt 48 Stunden und nur einmal.</p>
    <div class="row"><button class="btn" data-inv="mail">${IC.bell} Per E-Mail einladen</button><button class="btn sec" data-inv="qr">QR-Code vor Ort</button><button class="btn ghost small" data-famqr>QR zum Anmelden (Familien-ID)</button></div>
    ${rows.length ? `<div class="list">${rows.map(r => `<div class="card row between"><span><b>${esc(r.display_name)}</b> <small class="muted">${r.via === 'mail' ? esc(r.email) : 'QR-Code'} · ${esc(fmtDate(r.created_at))}</small><br>
      <span class="pill ${INV_ST[r.status][1]}">${INV_ST[r.status][0]}</span>${r.status === 'eingeladen' ? ` <small class="muted">bis ${esc(new Date(r.expires_at).toLocaleString('de-DE', { weekday: 'short', hour: '2-digit', minute: '2-digit' }))} Uhr</small>` : ''}</span>
      <span class="row" style="gap:6px">${r.status !== 'aktiv' ? `<button class="btn sec small" data-renew="${r.id}" data-via="${r.via}" data-name="${esc(r.display_name)}">${r.via === 'mail' ? 'Nochmal schicken' : 'Neuer QR-Code'}</button>` : ''}${r.status === 'eingeladen' ? `<button class="btn ghost small" data-revoke="${r.id}">Zurückziehen</button>` : ''}</span></div>`).join('')}</div>` : ''}`;
  el.onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    try {
      if (b.dataset.inv) return inviteDialog(b.dataset.inv, gs);
      if ('famqr' in b.dataset) return qrDialog('Anmelden bei ' + (fam?.name || APPN), `Familien-ID <b>${esc(fam.code)}</b> ist schon eingetragen – nur noch Benutzername und Passwort.`, famUrl() + '#/login/' + fam.code);
      if (b.dataset.revoke) { if (!(await ask('Einladung zurückziehen?', 'Der Link funktioniert dann nicht mehr.', 'Zurückziehen', 'Abbrechen', true))) return; await rpc('invite_revoke', { p_id: +b.dataset.revoke }); toast('Zurückgezogen.'); return route(true); }
      if (b.dataset.renew) {
        const r = await rpc('invite_renew', { p_id: +b.dataset.renew });
        if (b.dataset.via === 'qr') await showInviteQR(b.dataset.name, r.token); else toast('Einladung nochmal verschickt.');
        return route(true);
      }
    } catch (err) { fail(err); }
  };
}
function showInviteQR(nm, token) {
  return qrDialog('Einladung für ' + nm, `${esc(nm)} scannt den Code mit der Handy-Kamera und legt ein Passwort fest.`, famUrl() + '#/beitreten/' + token, 'Gilt 48 Stunden und nur einmal.');
}
function inviteDialog(via, gs) {
  const d = dialog(`<form method="dialog" id="ivf"><div class="db"><h2>${via === 'mail' ? 'Per E-Mail einladen' : 'Einladen per QR-Code'}</h2>
    <label class="f" for="ivn">Name</label><input class="in-f" id="ivn" required maxlength="40" placeholder="z. B. Paul">
    ${via === 'mail' ? `<label class="f" for="ivm">E-Mail</label><input class="in-f" id="ivm" type="email" required autocomplete="off">` : ''}
    <label class="f">Rolle</label><div class="chips" data-group="role">${[['helfer', 'Helfer'], ['eltern', 'Oma/Opa'], ['admin', 'Admin']].map(([k, l]) => `<button type="button" class="chip" data-v="${k}" aria-pressed="${k === 'helfer'}">${l}</button>`).join('')}</div>
    <label class="check"><input type="checkbox" id="ivl"> Hat Führerschein (darf Fahrdienste übernehmen)</label>
    ${gs.length ? `<label class="f">Familien und Gruppen</label>${gs.map(g => `<label class="check"><input type="checkbox" name="g" value="${g.id}"> ${esc(g.name)}</label>`).join('')}` : ''}
    </div><div class="df"><button class="btn ghost" value="0" formnovalidate>Abbrechen</button><button class="btn" value="1">${via === 'mail' ? 'Einladung schicken' : 'QR-Code zeigen'}</button></div></form>`, d => bindChips(d));
  d.querySelector('form').addEventListener('submit', async e => {
    if (e.submitter?.value !== '1') return;
    e.preventDefault();
    try {
      const nm = d.querySelector('#ivn').value.trim();
      const r = await rpc('invite_create', { p_via: via, p_email: via === 'mail' ? d.querySelector('#ivm').value.trim() : null, p_display_name: nm,
        p_role: chipVal(d, 'role'), p_has_license: d.querySelector('#ivl').checked, p_groups: [...d.querySelectorAll('input[name=g]:checked')].map(i => +i.value) });
      d.close();
      if (via === 'qr') await showInviteQR(nm, r.token); else toast('Einladung an ' + nm + ' verschickt.');
      route(true);
    } catch (err) { fail(err); }
  });
}

/* ---------- Master-Bereich: nur Familienliste, keine Familiendaten ---------- */
const PRIVAT = '00000000-0000-0000-0000-0000000000a1';
const FST = { wartet: ['wartet auf Freigabe', 'warn'], aktiv: ['aktiv', 'ok'], unbestaetigt: ['E-Mail noch nicht bestätigt', ''], abgelehnt: ['abgelehnt', 'red'], gesperrt: ['gesperrt', 'red'] };
async function renderMaster() {
  if (!(await rpc('am_master').catch(() => false))) { location.hash = '#/'; return; }
  const [list, auto, key, parts, actRows] = await Promise.all([rpc('master_families'), rpc('master_get_auto'), rpc('vapid_key'), rpc('master_partners'), rpc('master_activity').catch(() => [])]);
  // Version 1.3: Nutzung je Familie – nur Zahlen, keine Inhalte oder Namen
  const act = Object.fromEntries((actRows || []).map(a => [a.family_id, a]));
  const actAge = f => { const t = act[f.id]?.last_at; return t ? (Date.now() - new Date(t)) / 864e5 : 1e9; };
  // Version 1.2: übersichtlich mit Kacheln (Warten / Aktiv / Abgelehnt / Partner) und Suche
  const groupsF = { wartet: f => f.status === 'wartet', aktiv: f => f.status === 'aktiv', aus: f => ['abgelehnt', 'gesperrt', 'unbestaetigt'].includes(f.status) };
  const n = k => list.filter(groupsF[k]).length;
  let view = masterView || (n('wartet') ? 'wartet' : 'aktiv');
  const tile = (k, label, cnt, cls = '') => `<button class="mtile ${cls}" data-view="${k}" aria-pressed="${view === k}"><b>${cnt}</b><span>${label}</span></button>`;
  app().innerHTML = header('Master-Bereich', '#/profil') + `<main class="wrap" style="max-width:860px"><div class="stack">
    <h1>Master-Bereich</h1>
    <div class="mtiles">${tile('wartet', 'Warten auf Freigabe', n('wartet'), n('wartet') ? 'warn' : '')}${tile('aktiv', 'Aktive Familien', n('aktiv'))}${tile('aus', 'Abgelehnt / gesperrt', n('aus'))}${tile('partner', 'Partner', parts.filter(p => p.slug !== 'privat').length)}</div>
    <div id="mview"></div>
    <details class="card msettings"><summary><b>Einstellungen</b> <small class="muted">automatisch freigeben, Benachrichtigungen</small></summary><div class="stack" style="margin-top:12px">
      <label class="check"><input type="checkbox" id="auto" ${auto ? 'checked' : ''}> Neue private Familien automatisch freigeben</label>
      <small class="muted">Aus: Du bekommst bei jeder neuen Familie eine E-Mail und eine Mitteilung und entscheidest selbst.</small>
      <h2>Benachrichtigungen (für alle Familien)</h2>
      ${key ? `<p class="muted">Eingerichtet. Nur neu erzeugen, wenn etwas schiefgegangen ist – danach müssen alle Geräte aller Familien Benachrichtigungen neu einschalten.</p>` : `<p>Einmal einrichten: Schlüsselpaar erzeugen und den geheimen Teil in Supabase eintragen (Anleitung).</p>`}
      <button class="btn ${key ? 'ghost' : ''}" data-gen style="align-self:flex-start">${key ? 'Neues Schlüsselpaar erzeugen' : 'Schlüsselpaar erzeugen'}</button><div id="out"></div></div></details>
  </div></main>`;
  bindHeader();
  const famRow = f => `<div class="card stack" data-fam="${f.id}"><div class="row between"><span><b>${esc(f.name)}</b> <small class="muted">${esc(f.code)}</small><br>
      <small class="muted">${f.partner_name && f.partner_id !== PRIVAT ? '<b>' + esc(f.partner_name) + '</b> · ' : ''}Admin: ${esc(f.admin_name || '–')} · ${esc(f.contact_email || '')} · ${f.members} ${f.members === 1 ? 'Person' : 'Personen'} · seit ${esc(fmtDate(f.created_at))}</small></span>
      <span class="pill ${FST[f.status]?.[1] || ''}">${esc(FST[f.status]?.[0] || f.status)}</span></div>
      ${actLine(f)}<div class="row">${f.status === 'wartet' ? `<button class="btn small" data-dec="aktiv" data-id="${f.id}">Freigeben</button><button class="btn ghost small" data-dec="abgelehnt" data-id="${f.id}" data-n="${esc(f.name)}">Ablehnen</button>` : ''}
        ${f.status === 'aktiv' && !f.mine ? `<button class="btn ghost small" data-dec="gesperrt" data-id="${f.id}" data-n="${esc(f.name)}">Sperren</button>` : ''}
        ${['gesperrt', 'abgelehnt'].includes(f.status) ? `<button class="btn sec small" data-dec="aktiv" data-id="${f.id}">Freischalten</button>` : ''}
        ${['abgelehnt', 'unbestaetigt'].includes(f.status) && !f.mine ? `<button class="btn red small" data-del="${f.id}" data-n="${esc(f.name)}">${IC.trash} Löschen</button>` : ''}
        <button class="btn ghost small" data-mvp="${f.id}">Partner ändern</button></div></div>`;
  const actLine = f => {
    const a = act[f.id]; if (!a || f.status !== 'aktiv') return '';
    const d = actAge(f), cls = d <= 7 ? 'g' : d <= 30 ? 'y' : '';
    return `<div class="actline"><i class="adot ${cls}"></i><span>Diese Woche genutzt: <b>${a.active7} von ${a.members}</b> ${a.members === 1 ? 'Person' : 'Personen'} · ${a.req30} ${a.req30 === 1 ? 'Aufgabe' : 'Aufgaben'} in 30 Tagen (${a.done30} erledigt) · ${a.last_at ? 'zuletzt ' + esc(ago(a.last_at)) : 'noch keine Aktivität'}</span></div>`;
  };
  const draw = () => {
    masterView = view;
    app().querySelectorAll('.mtile').forEach(t => t.setAttribute('aria-pressed', t.dataset.view === view));
    const box = $('#mview');
    if (view === 'partner') { box.innerHTML = '<div class="card stack" id="mparts"></div>'; return masterPartners($('#mparts'), parts); }
    const term = (masterTerm || '').trim().toLowerCase();
    const rows = list.filter(groupsF[view]).filter(f => !term || [f.name, f.code, f.contact_email, f.admin_name, f.partner_name].some(x => String(x || '').toLowerCase().includes(term)));
    if (view === 'aktiv') rows.sort((a, b) => actAge(a) - actAge(b));
    const fa = list.filter(groupsF.aktiv), used = fa.filter(f => actAge(f) <= 7).length, ppl = fa.reduce((s, f) => s + Number(act[f.id]?.active7 || 0), 0);
    box.innerHTML = `<div class="asearch">${IC.search || ''}<input class="in-f" id="msq" type="search" placeholder="Suchen: Name, Familien-ID, E-Mail, Partner" value="${esc(masterTerm || '')}"></div>
      ${view === 'aktiv' && fa.length && actRows?.length ? `<div class="card actsum"><b>Diese Woche genutzt: ${used} von ${fa.length} ${fa.length === 1 ? 'Familie' : 'Familien'}</b> · ${ppl} ${ppl === 1 ? 'Person' : 'Personen'}<br><small class="muted">Nur Zahlen, keine Inhalte. „Genutzt“ heißt: App geöffnet oder Aufgabe angelegt/erledigt.</small></div>` : ''}
      ${view === 'aus' && rows.some(f => ['abgelehnt', 'unbestaetigt'].includes(f.status)) ? '<p class="muted">Abgelehnte und nie bestätigte Familien kannst du endgültig löschen.</p>' : ''}
      <div class="list">${rows.map(famRow).join('') || `<div class="card empty">${term ? 'Nichts gefunden.' : 'Keine Familien in diesem Bereich.'}</div>`}</div>`;
    const sq = $('#msq');
    sq.oninput = () => { masterTerm = sq.value; const p = sq.selectionStart; draw(); const s2 = $('#msq'); s2.focus(); s2.setSelectionRange(p, p); };
  };
  draw();
  $('#auto').onchange = async e => { try { await rpc('master_set_auto', { p_on: e.target.checked }); toast('Gespeichert.'); } catch (err) { fail(err); } };
  app().onclick = async e => {
    const b = e.target.closest('button'); if (!b || b.closest('#mparts')) return;
    try {
      if (b.dataset.view) { view = b.dataset.view; masterTerm = ''; return draw(); }
      if (b.dataset.del) {
        if (!(await ask(b.dataset.n + ' endgültig löschen?', 'Die Familie und ihr Konto werden gelöscht (es gab keine Freigabe). Das lässt sich nicht rückgängig machen.', 'Löschen', 'Abbrechen', true))) return;
        await rpc('family_delete', { p_family: b.dataset.del }); toast('Gelöscht.'); return route(true);
      }
      if (b.dataset.mvp) {
        const f = list.find(x => x.id === b.dataset.mvp);
        const d = dialog(`<form method="dialog"><div class="db"><h2>${esc(f.name)}</h2><label class="f" for="mvs">Gehört zu</label>
          <select class="in-f" id="mvs">${parts.map(p => `<option value="${p.id}" ${p.id === f.partner_id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
          <p class="muted">Der Partner kann die Familie dann freigeben, sperren und ihr Aussehen ändern. Aussehen und Rechtstexte des Partners gelten ab sofort.</p></div>
          <div class="df"><button class="btn ghost" value="0">Abbrechen</button><button class="btn" value="1">Speichern</button></div></form>`);
        d.querySelector('form').addEventListener('submit', async ev => {
          if (ev.submitter?.value !== '1') return; ev.preventDefault();
          try { await rpc('master_family_partner', { p_family: f.id, p_partner: $('#mvs', d).value }); d.close(); toast('Gespeichert.'); route(true); } catch (err) { fail(err); }
        });
        return;
      }
      if (b.dataset.dec) {
        if (b.dataset.dec !== 'aktiv' && !(await ask(`${b.dataset.n} ${b.dataset.dec === 'gesperrt' ? 'sperren' : 'ablehnen'}?`, b.dataset.dec === 'gesperrt' ? 'Niemand aus dieser Familie kann sich dann anmelden. Die Daten bleiben erhalten.' : 'Die Familie bekommt eine kurze E-Mail.', 'Ja', 'Abbrechen', true))) return;
        await rpc('master_decide', { p_family: b.dataset.id, p_status: b.dataset.dec }); toast('Gespeichert.'); return route(true);
      }
      if ('gen' in b.dataset) {
        if (key && !(await ask('Wirklich neu erzeugen?', 'Alle Geräte aller Familien müssen Benachrichtigungen danach neu einschalten.', 'Neu erzeugen', 'Abbrechen', true))) return;
        const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
        const raw = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
        const pubk = btoa(String.fromCharCode(...raw)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        const priv = (await crypto.subtle.exportKey('jwk', kp.privateKey)).d;
        await rpc('master_set_vapid', { p_key: pubk });
        $('#out').innerHTML = `<p><b>Jetzt beide Werte in Supabase eintragen</b> (Edge Functions → Secrets). Der geheime Schlüssel wird nur dieses eine Mal angezeigt. Nicht weitergeben!</p>
          <label class="f">VAPID_PUBLIC_KEY</label><div class="code">${pubk}</div><button class="btn sec small" data-copy="${pubk}">Kopieren</button>
          <label class="f">VAPID_PRIVATE_KEY (geheim)</label><div class="code">${priv}</div><button class="btn sec small" data-copy="${priv}">Kopieren</button>`;
      }
      if (b.dataset.copy) navigator.clipboard.writeText(b.dataset.copy).then(() => toast('Kopiert.'));
    } catch (err) { fail(err); }
  };
}
let masterView = null, masterTerm = '';

/* =====================================================================
   Version 1.1: Aussehen je Partner/Familie, Partner-Bereich, Rechtstexte und Zustimmung
   ===================================================================== */
// Version 1.2: Partner ohne eigenen Ordner – gemeinsame Adresse mit Kurznamen (…/butler/?p=kurzname)
const SLUG_RE = /^[a-z0-9-]{2,30}$/;
const FOLDER_CH = SLUG_RE.test(window.BUTLER_CHANNEL || '') ? window.BUTLER_CHANNEL : '';
const CH_KEY = 'butler-channel';
const CHANNEL = (() => {
  if (FOLDER_CH) return FOLDER_CH;
  const p = (new URLSearchParams(location.search).get('p') || '').toLowerCase();
  if (SLUG_RE.test(p) && p !== 'privat') { store.set(CH_KEY, p); return p; }
  // installierte App (startet ohne Kurznamen): zuletzt benutzte Partner-Seite; normale Hauptadresse im Browser: neutral
  if (isStandaloneNow()) { const s = store.get(CH_KEY, ''); return SLUG_RE.test(s) ? s : ''; }
  store.set(CH_KEY, '');
  return '';
})();
function isStandaloneNow() { try { return matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; } catch { return false; } }
const ROOT = () => { let p = location.pathname.replace(/[^/]*$/, ''); if (FOLDER_CH) p = p.replace(new RegExp(FOLDER_CH + '/$'), ''); return location.origin + p; };
const channelUrl = (slug, folder) => !slug || slug === 'privat' ? ROOT() : folder ? ROOT() + slug + '/' : ROOT() + '?p=' + encodeURIComponent(slug);
// Adresse für Links und QR-Codes der aktiven Familie (Anmeldeseite ihres Partners)
const famUrl = () => fam?.channel ? channelUrl(fam.channel, fam.folder) : APP_URL();
const BRAND_KEY = 'butler-brand';
const DEF_START = '©2027 Thomas Schröder';
const fmtFull = d => d ? new Date(d).toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric', year: 'numeric' }) : '';
let brand = {};          // aktuelles Aussehen
let APPN = 'Butler';     // Name der App (je Partner/Familie)
const hexOk = c => /^#[0-9a-f]{6}$/i.test(c || '');
function mixHex(a, b, t) {
  const p = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const x = p(a), y = p(b);
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('');
}
const lum = h => { const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255); return .2126 * r + .7152 * g + .0722 * b; };
const imgOk = u => typeof u === 'string' && /^data:image\/(png|jpeg|webp);base64,/.test(u);
// Aussehen anwenden (leeres Objekt = Butler-Standard)
function applyBrand(d) {
  d = d && typeof d === 'object' ? d : {};
  brand = d;
  const r = document.documentElement.style;
  ['--brand', '--deep', '--onb', '--tint', '--sig', '--bg', '--artbg', '--alt', '--card', '--line', '--ink', '--muted'].forEach(v => r.removeProperty(v));
  // Version 1.2: eigene Farben färben die ganze App – auch Hintergrund, Karten, Ränder und Leiste, hell und dunkel
  if (['brand', 'accent', 'bg', 'bg_dark'].some(k => hexOk(d[k]))) {
    const P = brandPalette(d);
    Object.entries(P.vars).forEach(([k, [l, dk]]) => r.setProperty(k, `light-dark(${l},${dk})`));
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', P.bgL);
  } else document.querySelector('meta[name=theme-color]')?.setAttribute('content', '#0B3B6F');
  document.body.classList.toggle('f-rund', d.font === 'rund');
  document.body.classList.toggle('sq', d.shape === 'eckig');
  APPN = (d.app_name || '').trim() || 'Butler';
  document.title = APPN;
  // Version 1.2: Name auf dem Startbildschirm (iPhone/iPad) und Butler-Symbol mit eingefärbtem Hintergrund
  document.querySelector('meta[name=apple-mobile-web-app-title]')?.setAttribute('content', APPN);
  if (!FOLDER_CH) tintIcon(['brand', 'accent', 'bg', 'bg_dark'].some(k => hexOk(d[k])) ? brandPalette(d).vars['--tint'][0] : null);
  if (!cache.settings?.butler_img) BUTLER = imgOk(d.figure) ? `<img class="bimg" src="${esc(d.figure)}" alt="">` : BUTLER_SVG;
  store.set(BRAND_KEY, d);
}
// Logo: im dunklen Modus die helle Version – ohne helle Version bekommt das Logo ein helles Feld
const logoImg = (cls, d = brand) => imgOk(d.logo_dark) ? `<picture><source srcset="${esc(d.logo_dark)}" media="(prefers-color-scheme: dark)"><img class="${cls}" src="${esc(d.logo)}" alt="${esc(APPN)}"></picture>`
  : `<img class="${cls} plate" src="${esc(d.logo)}" alt="${esc(APPN)}">`;
const logoHtml = () => imgOk(brand.logo) ? logoImg('blogo') : BUTLER;
// Name in der Kopfzeile nicht doppelt, wenn das Logo ihn schon zeigt
const nameInLogo = () => imgOk(brand.logo) && !!brand.logo_name;
// Butler-Symbol: der hellblaue Hintergrund (#DCE8F5) wird in der Partnerfarbe eingefärbt. Klappt etwas nicht, bleibt das Original.
let tintDone = null;
function tintIcon(color) {
  const link = document.querySelector('link[rel=apple-touch-icon]'); if (!link) return;
  if (!color || !hexOk(color)) { tintDone = null; link.setAttribute('href', 'apple-touch-icon.png'); return; }
  if (tintDone === color) return; tintDone = color;
  const im = new Image();
  im.onload = () => {
    try {
      const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
      const x = c.getContext('2d'); x.drawImage(im, 0, 0);
      const px = x.getImageData(0, 0, c.width, c.height), a = px.data;
      const t = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16)), s = [220, 232, 245];
      for (let i = 0; i < a.length; i += 4) {
        const dist = Math.hypot(a[i] - s[0], a[i + 1] - s[1], a[i + 2] - s[2]);
        const w = Math.max(0, 1 - dist / 70);
        if (w > 0) for (let j = 0; j < 3; j++) a[i + j] = Math.round(a[i + j] + (t[j] - s[j]) * w);
      }
      x.putImageData(px, 0, 0);
      if (tintDone === color) link.setAttribute('href', c.toDataURL('image/png'));
    } catch { link.setAttribute('href', 'apple-touch-icon.png'); }
  };
  im.onerror = () => { tintDone = null; };
  im.src = 'apple-touch-icon.png';
}
// Version 1.2: aus Haupt-, Akzent- und Hintergrundfarben die ganze Farbpalette ableiten (hell und dunkel)
function brandPalette(d) {
  const B = hexOk(d.brand) ? d.brand : '#0b3b6f', A = hexOk(d.accent) ? d.accent : null;
  const L = hexOk(d.bg) ? d.bg : A ? mixHex(A, '#ffffff', .82) : mixHex(B, '#ffffff', .95);
  const D = hexOk(d.bg_dark) ? d.bg_dark : mixHex(B, '#000000', .72);
  const BD = A && lum(A) > .35 ? A : mixHex(B, '#ffffff', .5);             // Hauptfarbe im dunklen Modus (gut lesbar)
  const inkL = lum(L) > .5 ? mixHex(B, '#000000', .72) : '#ffffff';
  const vars = {
    '--bg': [L, D],
    '--alt': [mixHex(L, B, .06), mixHex(D, '#ffffff', .05)],
    '--card': [lum(L) > .9 ? '#ffffff' : mixHex(L, '#ffffff', .6), mixHex(D, '#ffffff', .07)],
    '--line': [mixHex(L, B, .2), mixHex(D, '#ffffff', .17)],
    '--ink': [inkL, mixHex(A || '#ffffff', '#ffffff', .85)],
    '--muted': [mixHex(inkL, L, .38), mixHex(D, '#ffffff', .64)],
    '--brand': [B, BD],
    '--deep': [mixHex(B, '#000000', .35), mixHex(D, '#ffffff', .1)],
    '--onb': [lum(B) > .55 ? '#111111' : '#ffffff', lum(BD) > .5 ? mixHex(D, '#000000', .3) : '#ffffff'],
    '--tint': [A ? mixHex(A, '#ffffff', .35) : mixHex(B, '#ffffff', .85), mixHex(D, BD, .16)],
    '--artbg': [mixHex(A || B, '#ffffff', .78), mixHex(D, '#ffffff', .1)]
  };
  if (A) vars['--sig'] = [mixHex(A, '#000000', .3), A];
  return { vars, bgL: L, bgD: D, B, BD };
}
// Aussehen der aktiven Familie laden (nach dem Anmelden / Wechseln)
async function loadBrand(a) {
  try {
    const fi = await rpc('family_info');
    if (fi) {
      applyBrand(fi.design || {});
      if (a) { const list = accounts().map(x => accKey(x) === accKey(a) ? { ...x, design: fi.design || {}, famName: fi.name || x.famName } : x); store.set(ACC_KEY, list); }
      fam.channel = fi.channel || ''; fam.folder = !!fi.folder; fam.partner = fi.partner || '';
    }
  } catch (e) { console.warn('Aussehen', e); if (a?.design) applyBrand(a.design); }
}
// Anmeldeseite eines Unterordners: Aussehen und Texte des Partners (ohne Anmeldung)
let channelInfo = null;
async function loadChannel() {
  if (!channelInfo) channelInfo = await prpc('channel_info', { p_slug: CHANNEL || 'privat' }).catch(() => null);
  if (!me) applyBrand(CHANNEL ? channelInfo?.design || {} : {});  // Hauptadresse: neutral
  if (CHANNEL && channelInfo) store.set(BRAND_KEY + '-' + CHANNEL, channelInfo.design || {});
  return channelInfo;
}
// Links "Datenschutz" und "Nutzungsbedingungen" unter den Seiten ohne Anmeldung
function legalLinks(ci) {
  const d = ci?.docs || {};
  return Object.keys(d).length ? `<p class="muted" style="text-align:center">${Object.keys(d).sort().map(k => `<a href="#" data-legal="${k}">${KIND[k]}</a>`).join(' · ')}</p>` : '';
}
document.addEventListener('click', e => {
  const a = e.target.closest('[data-legal]'); if (!a || !channelInfo?.docs?.[a.dataset.legal]) return;
  e.preventDefault(); showText(KIND[a.dataset.legal], channelInfo.docs[a.dataset.legal].body);
});
// Seiten ohne Anmeldung nachträglich ans Aussehen anpassen (Figur/Logo, Name, Rechtstexte)
async function brandPublic() {
  if (me) return;
  const ci = await loadChannel();
  const f = app().querySelector('.hello .fig'); if (f && imgOk(brand.logo)) f.outerHTML = logoImg('hlogo'); else if (f) f.innerHTML = BUTLER;
  app().querySelectorAll('[data-appn]').forEach(x => { x.textContent = APPN; });
  const w = app().querySelector('.center.stack');
  if (w && !w.querySelector('[data-legal]')) w.insertAdjacentHTML('beforeend', legalLinks(ci));
}

/* ---------- Texte als einfache Formatierung (Überschriften, fett, Listen, Tabellen) ---------- */
function mdHtml(src) {
  const inl = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\s][^*]*?)\*/g, '$1<i>$2</i>').replace(/`([^`]+)`/g, '<code>$1</code>');
  const out = []; let list = null, para = [], table = null, quote = [];
  const flush = () => {
    if (para.length) { out.push('<p>' + para.map(inl).join('<br>') + '</p>'); para = []; }
    if (list) { out.push(`<${list.t}>` + list.items.map(i => '<li>' + inl(i) + '</li>').join('') + `</${list.t}>`); list = null; }
    if (table) { out.push('<table>' + table.map((r, i) => '<tr>' + r.map(c => i ? `<td>${inl(c)}</td>` : `<th>${inl(c)}</th>`).join('') + '</tr>').join('') + '</table>'); table = null; }
    if (quote.length) { out.push('<blockquote>' + quote.map(inl).join('<br>') + '</blockquote>'); quote = []; }
  };
  String(src || '').replace(/\r/g, '').split('\n').forEach(line => {
    const l = line.trimEnd();
    let m;
    if (!l.trim()) return flush();
    if ((m = l.match(/^(#{1,4})\s+(.*)$/))) { flush(); const n = Math.min(3, m[1].length); out.push(`<h${n}>${inl(m[2])}</h${n}>`); return; }
    if (/^-{3,}$/.test(l.trim())) { flush(); out.push('<hr>'); return; }
    if (/^\s*\|.*\|\s*$/.test(l)) {
      if (!table) { flush(); table = []; }
      const cells = l.trim().slice(1, -1).split('|').map(c => c.trim());
      if (!cells.every(c => /^:?-{2,}:?$/.test(c))) table.push(cells);
      return;
    }
    if ((m = l.match(/^>\s?(.*)$/))) { if (!quote.length) flush(); quote.push(m[1]); return; }
    if ((m = l.match(/^\s*([-*]|\d+\.)\s+(.*)$/))) {
      const t = /\d/.test(m[1]) ? 'ol' : 'ul';
      if (!list || list.t !== t) { flush(); list = { t, items: [] }; }
      list.items.push(m[2]); return;
    }
    if (list && /^\s{2,}\S/.test(line)) { list.items[list.items.length - 1] += ' ' + l.trim(); return; }
    if (list || table || quote.length) flush();
    para.push(l.trim());
  });
  flush();
  return `<div class="legal">${out.join('')}</div>`;
}
const KIND = { datenschutz: 'Datenschutzerklärung', nutzung: 'Nutzungsbedingungen' };
function showText(title, body) {
  dialog(`<form method="dialog"><div class="db"><h2>${esc(title)}</h2>${mdHtml(body)}</div><div class="df"><button class="btn" value="0">Schließen</button></div></form>`);
}
let legalTpl = null;
function loadLegalTpl() {
  if (window.BUTLER_LEGAL) return Promise.resolve(window.BUTLER_LEGAL);
  return legalTpl ||= new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'rechtstexte.js?v=' + APP_VERSION; s.onload = () => res(window.BUTLER_LEGAL); s.onerror = () => { legalTpl = null; rej(new Error('Vorlage konnte nicht geladen werden')); }; document.head.append(s); });
}

/* ---------- Zustimmung beim Öffnen ---------- */
const consentDone = new Set();
async function consentGate() {
  const k = store.get(ACTIVE_KEY);
  if (!sb || !me || consentDone.has(k)) return false;
  let p;
  try { p = await rpc('consent_pending'); } catch (e) { console.warn('Zustimmung', e); consentDone.add(k); return false; }
  if (!p || (!(p.docs || []).length && !p.health)) { consentDone.add(k); return false; }
  renderConsent(p, k);
  return true;
}
function renderConsent(p, k) {
  const docs = p.docs || [];
  const big = isParent();
  document.body.classList.toggle('big', big);
  app().innerHTML = `<main class="wrap" style="max-width:720px"><div class="stack consent">
    <div class="hello" style="justify-content:center;flex-direction:column;text-align:center">${imgOk(brand.logo) ? logoImg('hlogo') : `<span class="fig">${BUTLER}</span>`}
      <h1>${docs.some(d => d.again) ? 'Es gibt eine neue Fassung' : 'Bevor es losgeht'}</h1>
      <p class="muted">${docs.length ? 'Bitte einmal lesen und bestätigen.' : 'Eine kurze Frage zu Ihren Daten.'}</p></div>
    ${docs.map(d => `<div class="card stack"><h2>${KIND[d.kind]} <small class="muted">Version ${d.version} vom ${esc(fmtFull(d.date))}</small></h2>
      <div class="legalbox">${mdHtml(d.body)}</div>
      <label class="check"><input type="checkbox" data-doc="${d.id}"> ${d.kind === 'datenschutz' ? 'Ich habe die Datenschutzerklärung gelesen.' : 'Ich stimme den Nutzungsbedingungen zu.'}</label></div>`).join('')}
    ${p.health ? `<div class="card stack"><h2>Ihre Termine und Medikamente</h2>
      <p>${esc(APPN)} speichert Ihre Arzttermine, Medikamenten-Erinnerungen und Notfall-Meldungen. Damit Ihre Helfer Sie dabei unterstützen können, sehen sie diese Angaben. Das sind Gesundheitsdaten – dafür brauchen wir Ihre ausdrückliche Einwilligung.</p>
      <p class="muted">Ich erlaube, dass die Helfer meiner Familie meine Termine, Medikamente und Notfall-Meldungen sehen. Die Angaben sehen nur Personen Ihrer Familie. Sie können die Einwilligung jederzeit unter „Einstellungen“ widerrufen.</p>
      <div class="chips" data-group="hc"><button type="button" class="chip" data-v="1" aria-pressed="false">Ja, ich willige ein</button><button type="button" class="chip" data-v="0" aria-pressed="false">Nein</button></div></div>` : ''}
    <button class="btn wide" data-ok disabled>Weiter</button>
    <button class="btn ghost wide" data-no>Nicht einverstanden – abmelden</button>
  </div></main>`;
  bindChips(app());
  const btn = $('[data-ok]');
  const check = () => { btn.disabled = [...app().querySelectorAll('[data-doc]')].some(i => !i.checked) || (p.health && !chipVal(app(), 'hc')); };
  app().addEventListener('change', check);
  app().addEventListener('click', check);
  app().onclick = async e => {
    if (e.target.closest('[data-no]')) {
      if (!(await ask('Abmelden?', 'Ohne Zustimmung kann die App nicht genutzt werden. Bei Fragen hilft der Admin Ihrer Familie.', 'Abmelden', 'Zurück'))) return;
      try { await unsubscribePush(); } catch { }
      await sb.auth.signOut().catch(() => { });
      removeAccount(k); me = sb = null; location.hash = '#/'; return route();
    }
    if (e.target.closest('[data-ok]') && !btn.disabled) {
      await busy(btn, async () => {
        const ids = [...app().querySelectorAll('[data-doc]')].map(i => +i.dataset.doc);
        await rpc('consent_accept', { p_docs: ids, p_health: p.health ? chipVal(app(), 'hc') === '1' : null });
        consentDone.add(k); toast('Danke!'); route();
      });
    }
  };
}
// Unter "Ich"/"Einstellungen": Texte nachlesen, Einwilligung ändern
async function consentCard(el) {
  if (!el) return;
  try {
    const c = await rpc('consent_mine');
    if (!c || (!c.legal && !c.health_asked && !c.health)) { el.remove(); return; }
    const h = c.health;
    el.innerHTML = `<h2>Datenschutz</h2>
      ${(c.docs || []).map(d => `<div class="row between"><span><b>${KIND[d.kind]}</b><br><small class="muted">Version ${d.version} vom ${esc(fmtFull(d.date))}${d.accepted ? ' · bestätigt am ' + esc(fmtFull(d.accepted)) : ''}</small></span><button class="btn sec small" data-read="${d.kind}">Lesen</button></div>`).join('')}
      ${c.health_asked || h ? (h?.given
        // Version 1.2: nach der Einwilligung nur eine ruhige Zeile – Ändern erst nach einem zweiten Tipp (nicht versehentlich)
        ? `<div class="consentok"><span>${IC.tick} <b>Termine und Medikamente</b><br><small class="muted">Ihre Helfer dürfen sie sehen · eingewilligt am ${esc(fmtFull(h.at))}</small></span>
            <details class="quiet"><summary>Ändern</summary><p class="muted">Ohne Einwilligung kann ${esc(APPN)} Arzttermine, Medikamente und Notfall-Meldungen nicht mehr für Ihre Helfer anzeigen.</p>
            <button class="btn ghost small" data-hc="0">Einwilligung widerrufen</button></details></div>`
        : `<p><b>Termine und Medikamente</b><br><small class="muted">${h ? 'Nicht eingewilligt am ' + esc(fmtFull(h.at)) : 'Noch nicht beantwortet'}. Mit Ihrer Einwilligung dürfen Ihre Helfer Ihre Termine, Medikamente und Notfall-Meldungen sehen.</small></p>
            <button class="btn sec small" data-hc="1" style="align-self:flex-start">Ja, ich willige ein</button>`) : ''}`;
    el.onclick = async e => {
      const b = e.target.closest('[data-read]'); if (b) { const d = c.docs.find(x => x.kind === b.dataset.read); showText(KIND[d.kind], d.body); return; }
      const hc = e.target.closest('[data-hc]'); if (!hc) return;
      const yes = hc.dataset.hc === '1';
      if (!yes && !(await ask('Einwilligung widerrufen?', 'Ihre Helfer sehen Ihre Termine und Medikamente dann nicht mehr.', 'Widerrufen', 'Abbrechen', true))) return;
      try { await rpc('consent_accept', { p_docs: [], p_health: yes }); toast(yes ? 'Einwilligung gespeichert.' : 'Einwilligung widerrufen.'); consentCard(el); } catch (err) { fail(err); }
    };
  } catch (err) { el.remove(); }
}

/* ---------- Aussehen bearbeiten (Partner-Vorlage oder einzelne Familie) ---------- */
// Version 1.2: Hintergrund hell/dunkel, helles Logo, an jeder Farbe und jedem Bild ein Knopf „Standard“
const DCOLS = [['brand', 'Hauptfarbe', '#0b3b6f', 'Knöpfe, Überschriften'], ['accent', 'Akzentfarbe', '#dce8f5', 'Zweite Knöpfe, Hinweise'],
  ['bg', 'Hintergrund hell', '#ffffff', 'Ohne eigene Farbe: aus der Akzentfarbe'], ['bg_dark', 'Hintergrund dunkel', '#0a1626', 'Ohne eigene Farbe: aus der Hauptfarbe']];
const DIMGS = [['logo', 'Logo', 'Oben in der Kopfzeile und auf der Anmeldeseite'], ['logo_dark', 'Logo für den dunklen Modus', 'Helle Version des Logos. Ohne eigenes Bild bekommt das Logo ein helles Feld.'],
  ['figure', 'Butler-Figur', 'Ersetzt die Butler-Figur (z. B. bei Oma und Opa)'], ['start_img', 'Startbild', 'Erscheint kurz beim Öffnen der App']];
function brandMini(o, dark) {
  const P = brandPalette(o), i = dark ? 1 : 0, v = k => P.vars[k][i];
  const rad = o.shape === 'eckig' ? '3px' : '12px', ff = o.font === 'rund' ? 'Nunito,sans-serif' : 'Inter,sans-serif';
  const any = ['brand', 'accent', 'bg', 'bg_dark'].some(k => hexOk(o[k]));
  const c = k => any ? v(k) : ({ '--bg': ['#ffffff', '#0A1626'], '--card': ['#ffffff', '#0F1E33'], '--line': ['#D5DDE6', '#24364F'], '--ink': ['#0E1B2C', '#E8EEF5'], '--muted': ['#4F5E70', '#9AAABD'], '--brand': ['#0B3B6F', '#4F8FD6'], '--onb': ['#ffffff', '#06121F'], '--tint': ['#DCE8F5', '#16304F'] })[k][i];
  const logo = imgOk(o.logo) ? (dark && imgOk(o.logo_dark) ? `<img src="${esc(o.logo_dark)}" alt="">` : `<img src="${esc(o.logo)}" alt="" ${dark ? 'class="plate"' : ''}>`) : '';
  return `<div class="mini" style="background:${c('--bg')};color:${c('--ink')};font-family:${ff}">
    <div class="mh" style="border-bottom:1px solid ${c('--line')}">${logo}${o.logo_name && logo ? '' : `<b>${esc(o.app_name || 'Butler')}</b>`}</div>
    <div class="mc" style="background:${c('--card')};border:1px solid ${c('--line')};border-radius:${rad}"><b>Einkaufen bei Aldi</b><small style="color:${c('--muted')}">von Agnes · Diese Woche</small>
      <span class="mb"><span style="background:${c('--brand')};color:${c('--onb')};border-radius:${rad}">Übernehmen</span><span style="background:${c('--tint')};color:${c('--brand')};border-radius:${rad}">Später</span></span></div>
    <div class="mn" style="background:${c('--card')};border-top:1px solid ${c('--line')}"><span style="color:${c('--brand')}">●</span><span style="color:${c('--muted')}">●</span><span style="color:${c('--muted')}">●</span></div>
    <small class="ml">${dark ? 'Dunkler Modus' : 'Heller Modus'}</small></div>`;
}
function designDialog(title, d, onSave, hint) {
  d = { ...(d || {}) };
  const colRow = ([k, l, def, s]) => `<div class="colpick" data-col="${k}"><input type="color" aria-label="${esc(l)}" value="${hexOk(d[k]) ? d[k] : def}">
      <span class="grow"><b>${esc(l)}</b><br><small class="muted" data-st>${hexOk(d[k]) ? 'eigene Farbe' : 'Standard'} · ${esc(s)}</small></span>
      <button type="button" class="btn ghost small" data-std ${hexOk(d[k]) ? '' : 'hidden'}>Standard</button></div>`;
  const imgRow = ([k, l, s]) => `<label class="f">${l} <small class="muted">${s}</small></label><div class="imgpick" data-img="${k}">${imgOk(d[k]) ? `<img src="${esc(d[k])}" alt="">` : '<small class="muted">Standard</small>'}
      <label class="btn sec small filebtn">Bild wählen<input type="file" accept="image/png,image/jpeg,image/webp" hidden></label><button type="button" class="btn ghost small" data-rm ${imgOk(d[k]) ? '' : 'hidden'}>Standard</button></div>`;
  const dlg = dialog(`<form method="dialog"><div class="db"><h2>${esc(title)}</h2>${hint ? `<p class="muted">${hint}</p>` : ''}
    <label class="f" for="dn">Name der App</label><input class="in-f" id="dn" maxlength="30" placeholder="Butler" value="${esc(d.app_name || '')}">
    <label class="f" for="dt">Text auf dem Startbild</label><input class="in-f" id="dt" maxlength="80" placeholder="${esc(DEF_START)}" value="${esc(d.start_text || '')}">
    <label class="f">Farben</label><div class="stack colpicks">${DCOLS.map(colRow).join('')}</div>
    <label class="f">Schrift</label><div class="chips" data-group="df"><button type="button" class="chip" data-v="standard" aria-pressed="${d.font !== 'rund'}">Standard</button><button type="button" class="chip" data-v="rund" aria-pressed="${d.font === 'rund'}" style="font-family:Nunito">Rund</button></div>
    <label class="f">Ecken</label><div class="chips" data-group="ds"><button type="button" class="chip" data-v="rund" aria-pressed="${d.shape !== 'eckig'}">Abgerundet</button><button type="button" class="chip" data-v="eckig" aria-pressed="${d.shape === 'eckig'}" style="border-radius:3px">Eckig</button></div>
    ${DIMGS.map(imgRow).join('')}
    <label class="check"><input type="checkbox" id="dln" ${d.logo_name ? 'checked' : ''}> Das Logo zeigt schon den Namen <small class="muted">(dann steht der Name oben nicht doppelt)</small></label>
    <label class="f">Vorschau</label><div class="minis" id="dpv"></div>
    </div><div class="df"><button class="btn ghost" value="0" formnovalidate>Abbrechen</button><button class="btn" value="1">Speichern</button></div></form>`, x => bindChips(x));
  const collect = () => {
    const o = { app_name: $('#dn', dlg).value.trim(), start_text: $('#dt', dlg).value.trim(), font: chipVal(dlg, 'df') || 'standard', shape: chipVal(dlg, 'ds') || 'rund' };
    DCOLS.forEach(([k]) => { if (hexOk(d[k])) o[k] = d[k]; });
    DIMGS.forEach(([k]) => { if (imgOk(d[k])) o[k] = d[k]; });
    if ($('#dln', dlg).checked && imgOk(d.logo)) o.logo_name = true;
    Object.keys(o).forEach(k => { if (o[k] === '' || (k === 'font' && o[k] === 'standard') || (k === 'shape' && o[k] === 'rund')) delete o[k]; });
    return o;
  };
  const prev = () => { const o = collect(); $('#dpv', dlg).innerHTML = brandMini(o, false) + brandMini(o, true); };
  prev();
  dlg.addEventListener('input', e => {
    const c = e.target.closest('[data-col]');
    if (c && e.target.type === 'color') {
      d[c.dataset.col] = e.target.value;
      $('[data-st]', c).textContent = 'eigene Farbe · ' + DCOLS.find(x => x[0] === c.dataset.col)[3];
      $('[data-std]', c).hidden = false;
    }
    prev();
  });
  dlg.addEventListener('click', () => setTimeout(prev));
  dlg.addEventListener('change', async e => {
    const box = e.target.closest('[data-img]'); if (!box || e.target.type !== 'file') return;
    const f = e.target.files[0]; if (!f) return;
    try {
      const k = box.dataset.img;
      const u = await blobToDataURL(await shrinkImage(f, k === 'start_img' ? 900 : 512, true));
      if (u.length > 590000) throw new Error('Das Bild ist zu groß. Bitte ein kleineres Bild wählen.');
      d[k] = u; box.querySelector('img, small').outerHTML = `<img src="${esc(u)}" alt="">`;
      $('[data-rm]', box).hidden = false;
      // breites Logo (Bild mit Schriftzug): Name oben automatisch nicht doppelt
      if (k === 'logo') { const im = new Image(); im.onload = () => { if (im.width > im.height * 1.8) { $('#dln', dlg).checked = true; prev(); } }; im.src = u; }
      e.target.value = '';
      prev();
    } catch (err) { fail(err); }
  });
  dlg.addEventListener('click', e => {
    const std = e.target.closest('[data-std]');
    if (std) {
      const c = std.closest('[data-col]'), def = DCOLS.find(x => x[0] === c.dataset.col);
      delete d[def[0]]; $('input', c).value = def[2]; $('[data-st]', c).textContent = 'Standard · ' + def[3]; std.hidden = true; prev(); return;
    }
    const rm = e.target.closest('[data-rm]'); if (!rm) return;
    const box = rm.closest('[data-img]'); delete d[box.dataset.img];
    box.querySelector('img')?.replaceWith(Object.assign(document.createElement('small'), { className: 'muted', textContent: 'Standard' }));
    rm.hidden = true; prev();
  });
  dlg.querySelector('form').addEventListener('submit', async e => {
    if (e.submitter?.value !== '1') return;
    e.preventDefault();
    try { await onSave(collect()); dlg.close(); } catch (err) { fail(err); }
  });
  return dlg;
}

/* ---------- Partner-Bereich (auch "Privat" für den Master) ---------- */
const PST = { wartet: ['wartet auf Freigabe', 'warn'], aktiv: ['aktiv', 'ok'], unbestaetigt: ['E-Mail noch nicht bestätigt', ''], abgelehnt: ['abgelehnt', 'red'], gesperrt: ['gesperrt', 'red'] };

async function renderPartner(slug) {
  const mine = await rpc('my_partners').catch(() => []);
  const po = !!me?.partnerOnly;
  const poCard = () => `<div class="card row between"><span class="muted">Angemeldet als ${esc(me.display_name)}</span><button class="btn ghost small" data-polog>Abmelden</button></div>`;
  const bindPo = () => { const b = $('[data-polog]'); if (b) b.onclick = e => { e.stopPropagation(); logout(); }; };
  const pt0 = mine.find(x => x.slug === slug) || (!slug && mine.length === 1 ? mine[0] : null);
  if (!pt0) {
    app().innerHTML = header('Partner-Bereich', po ? null : '#/profil') + `<main class="wrap" style="max-width:860px"><div class="stack"><h1>Partner-Bereich</h1>
      ${mine.length ? `<div class="list">${mine.map(m => `<a class="card row between" href="#/partner/${esc(m.slug)}" style="color:inherit;text-decoration:none"><b>${esc(m.name)}</b>${m.waiting ? `<span class="pill warn">${m.waiting} warten</span>` : ''}</a>`).join('')}</div>` : '<div class="card empty">Kein Zugriff.</div>'}
      ${po ? poCard() : ''}</div></main>`;
    bindHeader(); bindPo();
    return;
  }
  if (po) applyBrand(pt0.slug === 'privat' ? {} : (await rpc('partner_info', { p_partner: pt0.id }).catch(() => ({})))?.design || {});
  const [pt, list] = await Promise.all([rpc('partner_info', { p_partner: pt0.id }), rpc('partner_families', { p_partner: pt0.id })]);
  const isPriv = pt.slug === 'privat';
  const wait = list.filter(f => f.status === 'wartet'), rest = list.filter(f => f.status !== 'wartet');
  const url = channelUrl(pt.slug, pt.folder);
  const doc = k => pt.docs?.[k];
  const famRow = f => `<div class="row between"><span><b>${esc(f.name)}</b> <small class="muted">${esc(f.code)}</small><br>
      <small class="muted">Admin: ${esc(f.admin_name || '–')} · ${esc(f.contact_email || '')} · ${f.members} ${f.members === 1 ? 'Person' : 'Personen'} · seit ${esc(fmtFull(f.created_at))}${Object.keys(f.design || {}).length ? ' · eigenes Aussehen' : ''}</small></span>
      <span class="row" style="gap:6px"><span class="pill ${PST[f.status]?.[1] || ''}">${esc(PST[f.status]?.[0] || f.status)}</span></span></div>
    <div class="row">${f.status === 'wartet' ? `<button class="btn small" data-ok="${f.id}">Freigeben</button><button class="btn ghost small" data-dec="abgelehnt" data-id="${f.id}" data-n="${esc(f.name)}">Ablehnen</button>` : ''}
      ${f.status === 'aktiv' && !f.mine ? `<button class="btn ghost small" data-dec="gesperrt" data-id="${f.id}" data-n="${esc(f.name)}">Sperren</button>` : ''}
      ${['gesperrt', 'abgelehnt'].includes(f.status) ? `<button class="btn sec small" data-dec="aktiv" data-id="${f.id}">Freischalten</button>` : ''}
      ${['abgelehnt', 'unbestaetigt'].includes(f.status) && !f.mine ? `<button class="btn red small" data-del="${f.id}" data-n="${esc(f.name)}">${IC.trash} Löschen</button>` : ''}
      ${f.status !== 'unbestaetigt' ? `<button class="btn ghost small" data-fd="${f.id}">Aussehen</button>` : ''}</div>`;
  app().innerHTML = header(isPriv ? 'Privat' : pt.name, mine.length > 1 ? '#/partner' : po ? null : '#/profil') + `<main class="wrap" style="max-width:860px"><div class="stack">
    <h1>${isPriv ? 'Private Familien' : esc(pt.name)}</h1>
    <p class="muted">Hier siehst du nur die Liste deiner Familien – keine Aufgaben, Namen oder Fotos der Familien.</p>
    ${wait.length ? `<div class="card stack" style="border-color:var(--warn)"><h2>Warten auf Freigabe (${wait.length})</h2><div class="ptable2">${wait.map(f => `<div class="stack">${famRow(f)}</div>`).join('')}</div></div>` : ''}
    <div class="card stack"><h2>Familien</h2>${rest.length ? `<div class="ptable2">${rest.map(f => `<div class="stack">${famRow(f)}</div>`).join('')}</div>` : '<p class="muted">Noch keine Familien.</p>'}
      <label class="check"><input type="checkbox" id="pauto" ${pt.auto_approve ? 'checked' : ''}> Neue Familien automatisch freigeben</label>
      <small class="muted">Aus: Du bekommst bei jeder neuen Familie eine E-Mail und eine Mitteilung und entscheidest selbst.</small></div>
    <div class="card stack"><h2>Anmeldeseite für neue Familien</h2>
      <p>Neue Familien melden sich hier an – mit eurem Aussehen und euren Rechtstexten:</p><div class="code">${esc(url)}</div><div class="row"><button class="btn sec small" data-copy="${esc(url)}">Adresse kopieren</button><button class="btn sec small" data-qr="${esc(url)}">QR-Code</button></div>
      <small class="muted">Auf dem Startbildschirm der Handys erscheint immer das ${esc('Butler')}-Symbol${isPriv ? '' : ' (auf iPhone und iPad mit eurem Namen und in eurer Farbe)'}.</small></div>
    <div class="card stack"><h2>Aussehen</h2>
      <p class="muted">Gilt für alle ${isPriv ? 'privaten ' : ''}Familien. Einzelne Familien kannst du oben unter „Aussehen“ anpassen.</p>
      <div class="minis">${brandMini(pt.design || {}, false)}${brandMini(pt.design || {}, true)}</div>
      <button class="btn sec" data-design style="align-self:flex-start">Aussehen bearbeiten</button></div>
    <div class="card stack"><h2>Datenschutz und Nutzungsbedingungen</h2>
      <label class="check"><input type="checkbox" id="plegal" ${pt.legal_active ? 'checked' : ''}> Beim Öffnen der App zustimmen lassen</label>
      <small class="muted">Nach jeder Änderung eines Textes müssen alle beim nächsten Öffnen neu zustimmen (mit Datum und Version gespeichert).${pt.consents ? ` Bisher haben ${pt.consents} Personen zugestimmt.` : ''}</small>
      ${['datenschutz', 'nutzung'].map(k => `<div class="row between"><span><b>${KIND[k]}</b><br><small class="muted">${doc(k) ? `Version ${doc(k).version} vom ${esc(fmtFull(doc(k).date))}` : 'noch kein Text'}</small></span>
        <span class="row" style="gap:6px">${doc(k) ? `<button class="btn ghost small" data-view="${k}">Ansehen</button>` : ''}<button class="btn sec small" data-edit="${k}">${doc(k) ? 'Ändern' : 'Text anlegen'}</button></span></div>`).join('')}
      <label class="check"><input type="checkbox" id="phealth" ${pt.health_consent ? 'checked' : ''}> Einwilligung für Gesundheitsangaben einmalig abfragen (Arzttermine, Medikamente, Notfall)</label>
      <small class="muted">Empfohlen. Gefragt werden nur Oma und Opa (ob ihre Helfer diese Angaben sehen dürfen). Die Antwort wird mit Datum gespeichert; der Admin der Familie sieht, wer eingewilligt hat.</small></div>
    ${po ? poCard() : ''}
  </div></main>`;
  bindHeader(); bindPo();
  const save = async (patch, msg = 'Gespeichert.') => { await rpc('partner_update', { p_partner: pt.id, p: patch }); toast(msg); };
  $('#pauto').onchange = e => save({ auto_approve: e.target.checked }).catch(err => { e.target.checked = !e.target.checked; fail(err); });
  $('#plegal').onchange = e => save({ legal_active: e.target.checked }).catch(err => { e.target.checked = !e.target.checked; fail(err); });
  $('#phealth').onchange = e => save({ health_consent: e.target.checked }).catch(err => { e.target.checked = !e.target.checked; fail(err); });
  app().onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    try {
      if (b.dataset.del) {
        if (!(await ask(b.dataset.n + ' endgültig löschen?', 'Die Familie und ihr Konto werden gelöscht. Das lässt sich nicht rückgängig machen.', 'Löschen', 'Abbrechen', true))) return;
        await rpc('family_delete', { p_family: b.dataset.del }); toast('Gelöscht.'); return route(true);
      }
      if (b.dataset.ok) {
        const f = list.find(x => x.id === b.dataset.ok);
        await rpc('partner_decide', { p_family: f.id, p_status: 'aktiv', p_design: null });
        toast(f.name + ' ist freigegeben. Die Familie bekommt eine E-Mail.'); return route(true);
      }
      if (b.dataset.dec) {
        if (b.dataset.dec !== 'aktiv' && !(await ask(`${b.dataset.n} ${b.dataset.dec === 'gesperrt' ? 'sperren' : 'ablehnen'}?`, b.dataset.dec === 'gesperrt' ? 'Niemand aus dieser Familie kann sich dann anmelden. Die Daten bleiben erhalten.' : 'Die Familie bekommt eine kurze E-Mail.', 'Ja', 'Abbrechen', true))) return;
        await rpc('partner_decide', { p_family: b.dataset.id, p_status: b.dataset.dec, p_design: null }); toast('Gespeichert.'); return route(true);
      }
      if (b.dataset.fd) {
        const f = list.find(x => x.id === b.dataset.fd);
        return designDialog('Aussehen: ' + f.name, { ...(pt.design || {}), ...(f.design || {}) }, async o => {
          const diff = Object.fromEntries(Object.entries(o).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(pt.design?.[k])));
          await rpc('partner_family_design', { p_family: f.id, p_design: diff }); toast('Gespeichert.'); route(true);
        }, 'Startet mit dem Aussehen der Vorlage. Was du hier änderst, gilt nur für diese Familie.');
      }
      if ('design' in b.dataset) return designDialog('Aussehen (Vorlage)', pt.design, async o => { await save({ design: o }); route(true); });
      if (b.dataset.view) return showText(KIND[b.dataset.view], doc(b.dataset.view).body);
      if (b.dataset.edit) return legalEditor(pt, b.dataset.edit);
      if (b.dataset.copy) return navigator.clipboard.writeText(b.dataset.copy).then(() => toast('Kopiert.'));
      if (b.dataset.qr) return qrDialog('Neue Familie anlegen', 'QR-Code mit dem Handy scannen.', b.dataset.qr, esc(b.dataset.qr));
    } catch (err) { fail(err); }
  };
}

async function legalEditor(pt, kind) {
  const cur = pt.docs?.[kind];
  const d = dialog(`<form method="dialog"><div class="db"><h2>${KIND[kind]}</h2>
    <p class="muted">${cur ? `Aktuell: Version ${cur.version} vom ${esc(fmtFull(cur.date))}. Beim Speichern entsteht Version ${cur.version + 1}${pt.legal_active ? ' – alle müssen dann neu zustimmen' : ''}.` : 'Noch kein Text. Tipp: Vorlage einfügen und die Stellen in [[doppelten eckigen Klammern]] ausfüllen.'}</p>
    <p class="muted"><b>Wichtig:</b> Die Vorlage ist ein Entwurf. Bitte vor dem Einschalten anwaltlich prüfen lassen.</p>
    <div class="row"><button type="button" class="btn sec small" data-tpl>Vorlage einfügen</button><button type="button" class="btn ghost small" data-pv>Vorschau</button></div>
    <textarea class="in-f legaled" id="lt" spellcheck="true">${esc(cur?.body || '')}</textarea>
    <small class="muted">Formatierung: # Überschrift, **fett**, - Aufzählung, | Tabelle |</small>
    </div><div class="df"><button class="btn ghost" value="0" formnovalidate>Abbrechen</button><button class="btn" value="1">Speichern</button></div></form>`);
  d.addEventListener('click', async e => {
    if (e.target.closest('[data-tpl]')) {
      try {
        const t = await loadLegalTpl();
        if ($('#lt', d).value.trim() && !(await ask('Vorlage einfügen?', 'Der jetzige Text im Feld wird ersetzt.', 'Einfügen', 'Abbrechen'))) return;
        $('#lt', d).value = t[kind];
      } catch (err) { fail(err); }
    }
    if (e.target.closest('[data-pv]')) showText(KIND[kind] + ' (Vorschau)', $('#lt', d).value);
  });
  d.querySelector('form').addEventListener('submit', async e => {
    if (e.submitter?.value !== '1') return;
    e.preventDefault();
    const body = $('#lt', d).value;
    if (/\[\[[^\]]+\]\]/.test(body) && !(await ask('Platzhalter noch offen', 'Im Text stehen noch Stellen in [[doppelten eckigen Klammern]]. Trotzdem speichern?', 'Trotzdem speichern', 'Zurück'))) return;
    try { const v = await rpc('partner_legal_save', { p_partner: pt.id, p_kind: kind, p_body: body }); d.close(); toast(`Gespeichert (Version ${v}).`); route(true); } catch (err) { fail(err); }
  });
}

/* ---------- Master: Partner verwalten ---------- */
// Version 1.2: Partner komplett hier anlegen (ohne eigenen Ordner), Partner-Admins per E-Mail einladen
async function masterPartners(el, ps) {
  ps = ps || await rpc('master_partners');
  const others = ps.filter(p => p.slug !== 'privat'), priv = ps.find(p => p.slug === 'privat');
  el.innerHTML = `<div class="row between"><h2>Partner</h2><button class="btn" data-pnew>${IC.plus || '+'} Neuer Partner</button></div>
    <p class="muted">Partner (z. B. eine Genossenschaft) geben ihre eigenen Familien frei und pflegen Aussehen und Rechtstexte. Sie sehen keine Familiendaten.</p>
    <div class="ptable2">${others.map(p => `<div class="stack pcard">
      <div class="row between"><span><b>${esc(p.name)}</b>${p.status === 'gesperrt' ? ' <span class="pill red">gesperrt</span>' : ''}<br>
        <small class="muted">${p.families} ${p.families === 1 ? 'Familie' : 'Familien'}${p.waiting ? ` · <b>${p.waiting} warten</b>` : ''}</small></span>
        <a class="btn sec small" href="#/partner/${esc(p.slug)}">Partner-Bereich öffnen</a></div>
      <div class="padm"><b>Partner-Admins</b>
        ${p.admins.map(m => `<div class="row between"><span>${esc(m)}</span><button class="btn ghost small" data-rmadm="${esc(m)}" data-pid="${p.id}">Entfernen</button></div>`).join('')}
        ${p.invited.map(m => `<div class="row between"><span>${esc(m)} <span class="pill warn">eingeladen</span></span><span class="row" style="gap:6px"><button class="btn ghost small" data-reinv="${esc(m)}" data-pid="${p.id}">Nochmal schicken</button><button class="btn ghost small" data-uninv="${esc(m)}" data-pid="${p.id}">Zurückziehen</button></span></div>`).join('')}
        ${!p.admins.length && !p.invited.length ? '<p class="muted" style="margin:4px 0">Noch niemand. Ohne Partner-Admin landen neue Familien dieses Partners bei dir.</p>' : ''}
        <button class="btn sec small" data-inv="${p.id}" style="align-self:flex-start">${IC.mail || ''} Partner-Admin einladen</button></div>
      <div class="row"><small class="muted grow">Anmeldeseite: ${esc(channelUrl(p.slug, p.folder))}</small><button class="btn ghost small" data-pe="${p.id}">Name ändern</button>
        <button class="btn ghost small" data-ps="${p.id}" data-st="${p.status === 'aktiv' ? 'gesperrt' : 'aktiv'}" data-n="${esc(p.name)}">${p.status === 'aktiv' ? 'Sperren' : 'Freischalten'}</button></div></div>`).join('') || '<p class="muted">Noch keine Partner.</p>'}</div>
    ${priv ? `<div class="row between"><span><b>Privat</b> <small class="muted">· Familien über die Hauptadresse, die gibst du frei · ${priv.families} Familien</small></span><a class="btn ghost small" href="#/partner/privat">Öffnen</a></div>` : ''}`;
  el.onclick = async e => {
    const b = e.target.closest('button'); if (!b) return;
    try {
      if (b.dataset.ps) {
        if (b.dataset.st === 'gesperrt' && !(await ask(b.dataset.n + ' sperren?', 'Die Partner-Admins kommen nicht mehr in ihren Bereich, und über ihre Seite können keine neuen Familien mehr entstehen. Die Familien selbst laufen weiter.', 'Sperren', 'Abbrechen', true))) return;
        await rpc('master_partner_status', { p_id: b.dataset.ps, p_status: b.dataset.st }); toast('Gespeichert.'); return route(true);
      }
      if (b.dataset.pe || 'pnew' in b.dataset) return partnerDialog(ps.find(x => x.id === b.dataset.pe));
      if (b.dataset.inv) return partnerInviteDialog(ps.find(x => x.id === b.dataset.inv));
      if (b.dataset.reinv) { await rpc('master_partner_invite', { p_partner: b.dataset.pid, p_email: b.dataset.reinv, p_name: '' }); toast('Einladung nochmal verschickt.'); return route(true); }
      if (b.dataset.uninv) { await rpc('master_partner_invite_revoke', { p_partner: b.dataset.pid, p_email: b.dataset.uninv }); toast('Einladung zurückgezogen.'); return route(true); }
      if (b.dataset.rmadm) {
        if (!(await ask(b.dataset.rmadm + ' entfernen?', 'Die Person kommt dann nicht mehr in den Partner-Bereich.', 'Entfernen', 'Abbrechen', true))) return;
        await rpc('master_partner_admin', { p_partner: b.dataset.pid, p_email: b.dataset.rmadm, p_add: false }); toast('Entfernt.'); return route(true);
      }
    } catch (err) { fail(err); }
  };
}
function partnerInviteDialog(p) {
  const d = dialog(`<form method="dialog"><div class="db"><h2>Partner-Admin einladen</h2>
    <p class="muted">Für <b>${esc(p.name)}</b>. Die Person bekommt eine E-Mail, legt ein Passwort fest und meldet sich dann mit E-Mail und Passwort an – ohne eigene Familie. Sie sieht nur den Partner-Bereich (Familien freigeben, Aussehen, Rechtstexte).</p>
    <label class="f" for="pin">Name <small class="muted">(für die Anrede, freiwillig)</small></label><input class="in-f" id="pin" maxlength="60">
    <label class="f" for="pim">E-Mail</label><input class="in-f" id="pim" type="email" required autocomplete="off">
    <small class="muted">Hat die Person schon ein ${esc(APPN === 'Butler' ? 'Butler' : APPN)}-Konto mit dieser E-Mail, wird sie sofort Partner-Admin und bekommt nur eine kurze Info.</small>
    </div><div class="df"><button class="btn ghost" value="0" formnovalidate>Abbrechen</button><button class="btn" value="1">Einladung schicken</button></div></form>`);
  d.querySelector('form').addEventListener('submit', async e => {
    if (e.submitter?.value !== '1') return;
    e.preventDefault();
    try {
      const r = await rpc('master_partner_invite', { p_partner: p.id, p_email: $('#pim', d).value.trim(), p_name: $('#pin', d).value.trim() });
      d.close(); toast(r === 'hinzugefuegt' ? 'Konto gefunden: Die Person ist jetzt Partner-Admin.' : 'Einladung verschickt (gilt 7 Tage).'); route(true);
    } catch (err) { fail(err); }
  });
}
function partnerDialog(p) {
  const d = dialog(`<form method="dialog"><div class="db"><h2>${p ? esc(p.name) : 'Neuer Partner'}</h2>
    <label class="f" for="pn">Name</label><input class="in-f" id="pn" required maxlength="60" value="${esc(p?.name || '')}" placeholder="z. B. Muster-Genossenschaft">
    <label class="f" for="psl">Kurzname <small class="muted">(für die Adresse, nur a–z, 0–9, Strich)</small></label><input class="in-f" id="psl" required pattern="[a-z0-9\\-]{2,30}" value="${esc(p?.slug || '')}" placeholder="z. B. lindenhof" autocapitalize="none" ${p?.folder ? 'readonly' : ''}>
    <p class="muted">Anmeldeseite für neue Familien: <b id="purl">${esc(channelUrl(p?.slug || 'kurzname', p?.folder))}</b><br>Mehr ist nicht nötig – die Seite gibt es sofort. Aussehen und Rechtstexte stellst du danach im Partner-Bereich ein.</p>
    ${p ? '' : '<p class="muted">Danach: <b>Partner-Admin einladen</b>, damit der Partner seine Familien selbst freigibt.</p>'}
    </div><div class="df"><button class="btn ghost" value="0" formnovalidate>Abbrechen</button><button class="btn" value="1">Speichern</button></div></form>`);
  const sl = $('#psl', d), pn = $('#pn', d);
  const upd = () => { $('#purl', d).textContent = channelUrl(sl.value.trim().toLowerCase() || 'kurzname', p?.folder); };
  pn.addEventListener('input', () => { if (!p && !sl.dataset.touched) { sl.value = pn.value.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30); upd(); } });
  sl.addEventListener('input', () => { sl.dataset.touched = 1; upd(); });
  d.querySelector('form').addEventListener('submit', async e => {
    if (e.submitter?.value !== '1') return;
    e.preventDefault();
    try {
      await rpc('master_partner_save', { p_id: p?.id || null, p_slug: sl.value.trim().toLowerCase(), p_name: pn.value.trim(), p_folder: null });
      d.close(); toast(p ? 'Gespeichert.' : 'Partner angelegt. Jetzt einen Partner-Admin einladen.'); masterView = 'partner'; route(true);
    } catch (err) { fail(err); }
  });
}

/* ---------- Admin: Sicherheit ---------- */
async function adminSecurity() {
  app().innerHTML = header('Sicherheit', '#/admin') + `<main class="wrap" style="max-width:760px"><div class="stack">
    <div class="card stack"><h2>Sichere Kennwortregel</h2>
      <label class="check"><input type="checkbox" id="spw" ${strongPw() ? 'checked' : ''}> Sichere Passwörter verlangen (mindestens 10 Zeichen, Groß- und Kleinbuchstaben, Zahl oder Sonderzeichen)</label>
      <small class="muted">Empfohlen: immer an. Gilt für neue Passwörter.</small></div>
    <div class="card tips" id="stips"><p class="muted">Wird geladen …</p></div>
    <div class="card stack" id="shealth"><h2>Einwilligung Gesundheitsangaben</h2><p class="muted">Wird geladen …</p></div>
  </div></main>` + tabs('admin');
  bindHeader();
  $('#spw').onchange = async e => { try { await q(sb.from('settings').upsert({ key: 'strong_pw', value: e.target.checked })); cache.settings = null; await settings(); toast('Gespeichert.'); } catch (err) { e.target.checked = !e.target.checked; fail(err); } };
  loadLegalTpl().then(t => { $('#stips').innerHTML = mdHtml(t.tipps); }).catch(() => { $('#stips').innerHTML = '<p class="muted">Tipps konnten nicht geladen werden.</p>'; });
  try {
    const [hs, ppl] = await Promise.all([rpc('health_status'), people()]);
    const by = Object.fromEntries(hs.map(h => [h.profile_id, h]));
    $('#shealth').innerHTML = `<h2>Einwilligung Gesundheitsangaben</h2><p class="muted">Arzttermine, Medikamente und Notfall sind Gesundheitsdaten von Oma und Opa. Sie entscheiden selbst (beim ersten Öffnen, später unter „Einstellungen“), ob die Helfer diese Angaben sehen dürfen. Helfer werden nicht gefragt.</p>
      ${Object.values(ppl).filter(p => p.role === 'eltern').map(p => `<div class="row between"><span>${esc(p.display_name)}</span><span class="pill ${by[p.id] ? (by[p.id].given ? 'ok' : 'red') : ''}">${by[p.id] ? (by[p.id].given ? 'eingewilligt' : 'nicht eingewilligt') + ' · ' + esc(fmtFull(by[p.id].decided_at)) : 'noch offen'}</span></div>`).join('')}`;
  } catch (err) { $('#shealth').innerHTML = `<h2>Einwilligung Gesundheitsangaben</h2><p class="muted">${esc(err.message)}</p>`; }
}

/* ---------- Start ---------- */
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(e => console.warn('Service Worker:', e));
  navigator.serviceWorker.addEventListener('message', e => { if (e.data?.url) location.hash = e.data.url.replace(/^\.\//, '').replace(/^#?/, '#').replace(/^##/, '#'); });
}
splash();
route();
