// Gleicht die Termine mit einem Google-Kalender ab. Läuft im Browser und in Node.
// `api(method, path, { body, query, allow })` liefert { status, data } und wirft bei unerwarteten Fehlern.
import { toGoogleEvent, sourceTag } from './events.js';

const enc = encodeURIComponent;

async function pool(items, limit, worker) {
  let next = 0;
  const run = async () => { while (next < items.length) await worker(items[next++]); };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
}

// Liefert die Kalender-ID. `store` merkt sich den von der App angelegten Kalender ({ get(), set(id) }).
export async function resolveCalendar(api, config, store, { create }) {
  if (config.calendarId) return config.calendarId;

  const saved = await store.get();
  if (saved) {
    const { status } = await api('GET', `/calendars/${enc(saved)}`, { allow: [403, 404] });
    if (status === 200) return saved;
  }

  // Neues Gerät oder geleerter Speicher: nach einem früher angelegten Kalender suchen
  const list = await api('GET', '/users/me/calendarList', { query: { minAccessRole: 'owner', maxResults: '250' }, allow: [403, 404] });
  const found = list.status === 200 && list.data.items?.find((c) => c.summary === config.calendarName && !c.deleted);
  if (found) { await store.set(found.id); return found.id; }

  if (!create) return null;
  const { data } = await api('POST', '/calendars', { body: { summary: config.calendarName, timeZone: 'Europe/Berlin' } });
  await store.set(data.id);
  return data.id;
}

export async function listOwnEvents(api, config, calendarId) {
  const items = [];
  let pageToken;
  do {
    const query = { privateExtendedProperty: `source=${sourceTag(config)}`, maxResults: '2500', showDeleted: 'false' };
    if (pageToken) query.pageToken = pageToken;
    const { data } = await api('GET', `/calendars/${enc(calendarId)}/events`, { query });
    items.push(...(data.items ?? []));
    pageToken = data.nextPageToken;
  } while (pageToken);
  return items;
}

export async function syncRaces({ api, config, races, calendarId, onProgress = () => {} }) {
  if (races.length === 0) throw new Error('Keine passenden Termine vorhanden – es wird nichts geändert.');
  const base = `/calendars/${enc(calendarId)}/events`;
  const existing = new Map((await listOwnEvents(api, config, calendarId)).map((e) => [e.id, e]));
  const counts = { created: 0, updated: 0, unchanged: 0, removed: 0 };

  const jobs = [];
  for (const race of races) {
    const event = toGoogleEvent(config, race);
    const current = existing.get(event.id);
    existing.delete(event.id);
    if (current?.extendedProperties?.private?.hash === event.hash) counts.unchanged++;
    else jobs.push({ ...event, isNew: !current });
  }
  // Von dieser App angelegte Termine, die nicht mehr im Feed bzw. Filter sind
  for (const id of existing.keys()) jobs.push({ id, remove: true });

  let done = 0;
  onProgress(done, jobs.length);
  await pool(jobs, 4, async (job) => {
    if (job.remove) {
      await api('DELETE', `${base}/${job.id}`, { allow: [404, 410] });
      counts.removed++;
    } else if (job.isNew) {
      // 409 = ID existiert schon (z. B. früher von Hand gelöscht) → wiederherstellen
      const { status } = await api('POST', base, { body: { id: job.id, ...job.body }, allow: [409] });
      if (status === 409) await api('PUT', `${base}/${job.id}`, { body: { ...job.body, status: 'confirmed' } });
      counts.created++;
    } else {
      await api('PUT', `${base}/${job.id}`, { body: job.body });
      counts.updated++;
    }
    onProgress(++done, jobs.length);
  });
  return counts;
}

export async function removeAll({ api, config, store }) {
  const calendarId = await resolveCalendar(api, config, store, { create: false });
  if (!calendarId) return { removed: 0, calendarDeleted: false };
  if (!config.calendarId) {
    await api('DELETE', `/calendars/${enc(calendarId)}`, { allow: [404] });
    await store.set(null);
    return { removed: 0, calendarDeleted: true };
  }
  const events = await listOwnEvents(api, config, calendarId);
  await pool(events, 4, (e) => api('DELETE', `/calendars/${enc(calendarId)}/events/${e.id}`, { allow: [404, 410] }));
  return { removed: events.length, calendarDeleted: false };
}
