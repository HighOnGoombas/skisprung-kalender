import config from './config.js';
import { filterRaces } from './events.js';
import { resolveCalendar, syncRaces, removeAll, saveSelection } from './sync.js';
import { api, getToken, login, handleRedirect, AuthError } from './google.js';

const $ = (id) => document.getElementById(id);
const els = {
  summary: $('summary'), status: $('status'), meta: $('meta'), list: $('list'),
  progress: $('progress'), importBtn: $('import'), refreshBtn: $('refresh'), removeBtn: $('remove'),
};

const storage = {
  get(key, fallback = null) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
  set(key, value) { value == null ? localStorage.removeItem(key) : localStorage.setItem(key, JSON.stringify(value)); },
};
const calendarStore = { get: () => storage.get('ski.calendarId'), set: (id) => storage.set('ski.calendarId', id) };

let data = { generatedAt: null, races: [] };
let filters = { men: true, women: true, mixed: true, quali: true, ...storage.get('ski.filters', {}) };

const fmtDay = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
const fmtTime = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });
const fmtStamp = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayOf = (race) => (race.allDay ? race.date : localDay(new Date(race.start)));

// Mit fest eingetragenem Kalender gleicht zusätzlich eine GitHub Action stündlich ab
const automatic = !!config.calendarId;

const selection = () => ({
  genders: ['men', 'women', 'mixed'].filter((g) => filters[g]),
  includeQualification: filters.quali,
  includeTournamentRankings: false,
});
const selectedRaces = () => filterRaces(data.races, selection());

function setStatus(text, kind = '') {
  els.status.className = `status ${kind}`;
  els.status.textContent = text;
}

function setBusy(busy) {
  els.importBtn.disabled = els.refreshBtn.disabled = els.removeBtn.disabled = busy;
  if (!busy) els.progress.hidden = true;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function render() {
  const races = selectedRaces();
  const timed = races.filter((r) => !r.allDay).length;
  els.summary.textContent = data.races.length
    ? `${races.length} Termine ausgewählt, ${timed} davon mit Uhrzeit.`
    : 'Keine Termine geladen.';

  const imported = storage.get('ski.imported');
  els.importBtn.classList.toggle('primary', !imported);
  els.refreshBtn.classList.toggle('primary', !!imported);
  els.removeBtn.hidden = !imported || automatic;
  els.meta.textContent = [
    data.generatedAt && `FIS-Daten vom ${fmtStamp.format(new Date(data.generatedAt))} Uhr`,
    imported && `Kalender von hier zuletzt abgeglichen am ${fmtStamp.format(new Date(imported))} Uhr`,
    automatic && 'Automatischer Abgleich stündlich aktiv',
  ].filter(Boolean).join(' · ');

  const today = localDay(new Date());
  const upcoming = races.filter((r) => dayOf(r) >= today);
  els.list.replaceChildren();
  if (upcoming.length === 0) {
    els.list.append(el('p', 'empty', data.races.length ? 'Keine kommenden Termine für diese Auswahl.' : ''));
    return;
  }
  let day = null;
  let group = null;
  for (const race of upcoming) {
    if (dayOf(race) !== day) {
      day = dayOf(race);
      group = el('div', 'day');
      group.append(el('h3', '', fmtDay.format(new Date(`${day}T12:00:00`))));
      els.list.append(group);
    }
    const row = el('div', `race ${race.gender}${race.quali ? ' quali' : ''}`);
    const time = el('time', race.allDay ? 'open' : '', race.allDay ? 'offen' : fmtTime.format(new Date(race.start)));
    const info = el('div');
    info.append(el('div', 'what', race.label));
    const where = el('div', 'where');
    where.append(el('span', 'who', race.genderDe), ` · ${race.place} (${race.nation})`);
    info.append(where);
    row.append(time, info);
    group.append(row);
  }
}

async function loadData({ fresh = false } = {}) {
  const res = await fetch(`races.json${fresh ? `?t=${Date.now()}` : ''}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Die Termine konnten nicht geladen werden (HTTP ${res.status}).`);
  data = await res.json();
  // Ganztägige (Uhrzeit offen) hinter die Termine mit Uhrzeit desselben Tages
  data.races.sort((a, b) => dayOf(a).localeCompare(dayOf(b)) || (a.allDay - b.allDay) || String(a.start).localeCompare(String(b.start)));
}

// Führt eine Aktion mit Google-Zugriff aus; meldet bei Bedarf vorher an.
async function withGoogle(action, run) {
  if (!config.clientId) {
    setStatus('Die App ist noch nicht mit Google verbunden: In web/config.js fehlt die OAuth-Client-ID (siehe README).', 'error');
    return;
  }
  if (!getToken()) { setStatus('Weiter zur Google-Anmeldung …'); login(config.clientId, action); return; }
  setBusy(true);
  try {
    await run();
  } catch (e) {
    if (e instanceof AuthError) { login(config.clientId, action); return; }
    setStatus(e.message, 'error');
  } finally {
    setBusy(false);
  }
}

// Nach dem Umstieg auf den automatischen Abgleich bleibt der früher vom Handy angelegte Kalender als Duplikat übrig
async function removeOldCalendar(calendarId) {
  const old = calendarStore.get();
  if (!old || old === calendarId) return;
  if (confirm('Die Termine werden jetzt in einem neuen, automatisch gepflegten Kalender geführt. Den alten, doppelten Skisprung-Kalender löschen?')) {
    await api('DELETE', `/calendars/${encodeURIComponent(old)}`, { allow: [403, 404] });
  }
  calendarStore.set(null);
}

function syncCalendar() {
  return withGoogle('sync', async () => {
    setStatus('Kalender wird abgeglichen …');
    const calendarId = await resolveCalendar(api, config, calendarStore, { create: true });
    await removeOldCalendar(calendarId);
    await saveSelection(api, calendarId, selection());
    const c = await syncRaces({
      api, config, races: selectedRaces(), calendarId,
      onProgress(done, total) {
        els.progress.hidden = total === 0;
        els.progress.max = total || 1;
        els.progress.value = done;
        if (total) setStatus(`Termine werden eingetragen … ${done} von ${total}`);
      },
    });
    storage.set('ski.imported', new Date().toISOString());
    const parts = [
      c.created && `${c.created} neu`, c.updated && `${c.updated} aktualisiert`,
      c.removed && `${c.removed} entfernt`, c.unchanged && `${c.unchanged} unverändert`,
    ].filter(Boolean).join(', ');
    setStatus('', 'ok');
    els.status.append(`Fertig: ${parts}. `);
    const link = el('a', '', 'Google Kalender öffnen');
    link.href = 'https://calendar.google.com/';
    els.status.append(link);
    render();
  });
}

function removeCalendar() {
  return withGoogle('remove', async () => {
    setStatus('Kalender wird entfernt …');
    await removeAll({ api, config, store: calendarStore });
    storage.set('ski.imported', null);
    setStatus('Der Skisprung-Kalender wurde aus Google Kalender entfernt.', 'ok');
    render();
  });
}

async function refresh() {
  setBusy(true);
  setStatus('Aktuelle Daten werden geladen …');
  try {
    const before = data.races.filter((r) => !r.allDay).length;
    await loadData({ fresh: true });
    render();
    const gained = data.races.filter((r) => !r.allDay).length - before;
    setStatus(gained > 0 ? `${gained} neue Uhrzeiten von der FIS.` : 'Keine neuen Uhrzeiten von der FIS.', 'ok');
  } catch (e) {
    setStatus(e.message, 'error');
    return;
  } finally {
    setBusy(false);
  }
  if (storage.get('ski.imported') || automatic) await syncCalendar();
}

for (const box of document.querySelectorAll('[data-filter]')) {
  box.checked = filters[box.dataset.filter];
  box.addEventListener('change', () => {
    filters[box.dataset.filter] = box.checked;
    storage.set('ski.filters', filters);
    render();
    if (storage.get('ski.imported') || automatic) setStatus('Auswahl geändert – „Aktualisieren“ übernimmt sie in den Kalender.');
  });
}
els.importBtn.addEventListener('click', syncCalendar);
els.refreshBtn.addEventListener('click', refresh);
els.removeBtn.addEventListener('click', () => {
  if (confirm('Den Kalender „Skispringen Weltcup 2026/27“ mit allen Terminen aus Google Kalender löschen?')) removeCalendar();
});

const redirect = handleRedirect();
try {
  await loadData();
  render();
  if (redirect?.error) setStatus(redirect.error, 'error');
  else if (redirect?.action === 'sync') await syncCalendar();
  else if (redirect?.action === 'remove') await removeCalendar();
} catch (e) {
  render();
  setStatus(e.message, 'error');
}
