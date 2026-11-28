// Prüft den Kalender-Abgleich gegen eine simulierte Google-Calendar-API.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { filterRaces } from '../web/events.js';
import { resolveCalendar, syncRaces, removeAll, saveSelection, loadSelection } from '../web/sync.js';

const config = { season: 2027, calendarId: null, calendarName: 'Test', competitionMinutes: 120, qualificationMinutes: 75, reminderMinutes: 30 };
const all = { genders: ['men', 'women', 'mixed'], includeQualification: true, includeTournamentRankings: false };
const { races: raw } = JSON.parse(await readFile(new URL('../web/races.json', import.meta.url), 'utf8'));
const races = filterRaces(raw, all);

function fakeGoogle() {
  const calendars = new Map();
  let n = 0;
  const api = async (method, path, { body, query, allow = [] } = {}) => {
    const reply = (status, data = null) => {
      if (status >= 400 && !allow.includes(status)) throw new Error(`HTTP ${status} ${method} ${path}`);
      return { status, data };
    };
    let m;
    if (path === '/calendars' && method === 'POST') {
      const id = `cal${++n}`;
      calendars.set(id, { summary: body.summary, events: new Map() });
      return reply(200, { id });
    }
    if ((m = path.match(/^\/calendars\/([^/]+)$/))) {
      if (!calendars.has(m[1])) return reply(404);
      if (method === 'DELETE') { calendars.delete(m[1]); return reply(204); }
      if (method === 'PATCH') Object.assign(calendars.get(m[1]), body);
      return reply(200, { id: m[1], description: calendars.get(m[1]).description });
    }
    if ((m = path.match(/^\/calendars\/([^/]+)\/events(?:\/(.+))?$/))) {
      const events = calendars.get(m[1])?.events;
      if (!events) return reply(404);
      if (method === 'GET') {
        const [k, v] = query.privateExtendedProperty.split('=');
        return reply(200, { items: [...events.values()].filter((e) => e.extendedProperties?.private?.[k] === v) });
      }
      if (method === 'POST') {
        if (events.has(body.id)) return reply(409);
        events.set(body.id, body);
        return reply(200, body);
      }
      if (method === 'PUT') { events.set(m[2], { id: m[2], ...body }); return reply(200); }
      if (method === 'DELETE') return reply(events.delete(m[2]) ? 204 : 404);
    }
    throw new Error(`Unerwarteter Aufruf ${method} ${path}`);
  };
  return { api, calendars };
}

const memoryStore = () => { let id = null; return { get: () => id, set: (v) => { id = v; } }; };

test('Import, erneuter Abgleich, nachgetragene Uhrzeit, Filter und Entfernen', async () => {
  const { api, calendars } = fakeGoogle();
  const store = memoryStore();
  const calendarId = await resolveCalendar(api, config, store, { create: true });
  const events = calendars.get(calendarId).events;
  events.set('fremd', { id: 'fremd', summary: 'Zahnarzt' });

  let c = await syncRaces({ api, config, races, calendarId });
  assert.deepEqual(c, { created: races.length, updated: 0, unchanged: 0, removed: 0 });
  assert.ok([...events.keys()].every((id) => id === 'fremd' || /^[a-v0-9]+$/.test(id)), 'Event-IDs sind für Google gültig');

  c = await syncRaces({ api, config, races, calendarId });
  assert.deepEqual(c, { created: 0, updated: 0, unchanged: races.length, removed: 0 });

  // Die FIS trägt für einen ganztägigen Termin die Uhrzeit nach
  const i = races.findIndex((r) => r.allDay);
  const withTime = races.map((r, j) => (j === i ? { ...r, allDay: false, start: `${r.date}T15:00:00.000Z`, date: undefined } : r));
  c = await syncRaces({ api, config, races: withTime, calendarId });
  assert.deepEqual(c, { created: 0, updated: 1, unchanged: races.length - 1, removed: 0 });
  assert.equal(events.get(`fisjp2027r${races[i].raceId}`).start.dateTime, `${races[i].date}T15:00:00.000Z`);

  // Qualifikationen abwählen entfernt nur diese
  const noQuali = withTime.filter((r) => !r.quali);
  c = await syncRaces({ api, config, races: noQuali, calendarId });
  assert.equal(c.removed, races.length - noQuali.length);
  assert.equal(events.size, noQuali.length + 1);
  assert.ok(events.has('fremd'), 'fremde Termine bleiben unberührt');

  // Die Auswahl wird im Kalender gespeichert und vom automatischen Abgleich wieder gelesen
  assert.deepEqual(await loadSelection(api, calendarId), { exists: true, selection: null });
  await saveSelection(api, calendarId, { genders: ['men', 'mixed'], includeQualification: false });
  assert.deepEqual(await loadSelection(api, calendarId), { exists: true, selection: { genders: ['men', 'mixed'], includeQualification: false } });
  assert.deepEqual(await loadSelection(api, 'gibt-es-nicht'), { exists: false, selection: null });

  // Fest eingetragener Kalender (automatischer Abgleich) hat Vorrang vor dem gemerkten
  assert.equal(await resolveCalendar(api, { ...config, calendarId: 'fest' }, store, { create: true }), 'fest');

  assert.deepEqual(await removeAll({ api, config, store }), { removed: 0, calendarDeleted: true });
  assert.equal(calendars.size, 0);
});
