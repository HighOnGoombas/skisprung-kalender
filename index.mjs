#!/usr/bin/env node
// Kommandozeilen-Variante: gleicht die Termine vom PC aus mit Google Kalender ab.
import { readFile, writeFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { loadRaces } from './src/fis.mjs';
import { connect } from './src/google.mjs';
import { toGoogleEvent, toIcs } from './web/events.js';
import { resolveCalendar, syncRaces, removeAll } from './web/sync.js';

const root = dirname(fileURLToPath(import.meta.url));
const paths = {
  config: join(root, 'config.json'),
  credentials: join(root, 'credentials.json'),
  token: join(root, 'token.json'),
  state: join(root, 'state.json'),
  ics: join(root, 'skisprung-weltcup.ics'),
};

const readJson = async (p) => { try { return JSON.parse(await readFile(p, 'utf8')); } catch { return null; } };

// Merkt sich den von der App angelegten Kalender in state.json
const calendarStore = {
  get: async () => (await readJson(paths.state))?.calendarId ?? null,
  set: (id) => (id ? writeFile(paths.state, JSON.stringify({ calendarId: id }, null, 2)) : rm(paths.state, { force: true })),
};

function formatWhen(race) {
  if (race.allDay) {
    const d = new Date(`${race.date}T12:00:00Z`);
    return `${d.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' })}  --:--`;
  }
  return race.start.toLocaleString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

async function preview(config) {
  const { races, total } = await loadRaces(config);
  for (const race of races) console.log(`${formatWhen(race)}  ${toGoogleEvent(config, race).body.summary}`);
  const open = races.filter((r) => r.allDay).length;
  console.log(`\n${races.length} Termine (von ${total} im FIS-Feed), davon ${open} noch ohne Uhrzeit. Zeiten in deiner lokalen Zeitzone.`);
}

async function exportIcs(config) {
  const { races } = await loadRaces(config);
  await writeFile(paths.ics, toIcs(config, races));
  console.log(`${races.length} Termine geschrieben nach ${paths.ics}`);
}

async function sync(config) {
  const { races } = await loadRaces(config);
  const api = await connect(config, paths);
  const calendarId = await resolveCalendar(api, config, calendarStore, { create: true });
  const c = await syncRaces({ api, config, races, calendarId, onProgress: () => process.stdout.write('.') });
  console.log(`\nFertig: ${c.created} neu, ${c.updated} aktualisiert, ${c.unchanged} unverändert, ${c.removed} entfernt.`);
  console.log('https://calendar.google.com/');
}

async function remove(config) {
  const api = await connect(config, paths);
  const result = await removeAll({ api, config, store: calendarStore });
  console.log(result.calendarDeleted
    ? `Kalender "${config.calendarName}" samt Terminen gelöscht.`
    : `${result.removed} Skisprung-Termine entfernt.`);
}

const commands = { preview, sync, ics: exportIcs, remove };
const command = commands[process.argv[2] ?? 'preview'];
if (!command) {
  console.error('Aufruf: node index.mjs <preview|sync|ics|remove>');
  process.exit(1);
}
try {
  const config = await readJson(paths.config);
  if (!config) throw new Error('config.json fehlt oder ist kein gültiges JSON.');
  await command(config);
} catch (e) {
  console.error(`\nFehler: ${e.message}`);
  process.exit(1);
}
