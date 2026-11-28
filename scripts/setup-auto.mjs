// Einmalige Einrichtung des automatischen Abgleichs (am PC ausführen): npm run setup-auto
// Meldet dich bei Google an, legt den gemeinsamen Kalender fest und hinterlegt den Zugang als GitHub-Secrets.
import { readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { interactiveLogin, makeApi, scopeFor } from '../src/google.mjs';
import { loadAllRaces } from '../src/fis.mjs';
import { filterRaces } from '../web/events.js';
import { syncRaces, loadSelection, saveSelection } from '../web/sync.js';
import config from '../web/config.js';

const PORT = 8123;
const file = (p) => fileURLToPath(new URL(p, import.meta.url));
const enc = encodeURIComponent;

function setSecret(name, value) {
  const r = spawnSync('gh', ['secret', 'set', name], { input: value, encoding: 'utf8', cwd: file('..') });
  if (r.status !== 0) throw new Error(`GitHub-Secret ${name} konnte nicht gesetzt werden: ${r.stderr || r.error?.message}`);
}

try {
  const creds = JSON.parse(await readFile(file('../credentials.json'), 'utf8').catch(() => 'null'));
  const client = creds?.web;
  if (!client?.client_secret) {
    throw new Error('credentials.json fehlt. Bitte die JSON-Datei des OAuth-Clients (Typ Webanwendung) aus der Google Cloud Console herunterladen und als credentials.json in diesen Ordner legen.');
  }
  if (client.client_id !== config.clientId) {
    throw new Error('credentials.json gehört zu einem anderen OAuth-Client als die Handy-App (web/config.js). Beide müssen denselben Client verwenden, sonst sehen sie nicht denselben Kalender.');
  }

  console.log(`Voraussetzung: Beim OAuth-Client ist die Weiterleitungs-URI http://127.0.0.1:${PORT} eingetragen.`);
  const token = await interactiveLogin(client, scopeFor({ calendarId: null }), { port: PORT });
  if (!token.refresh_token) throw new Error('Google hat keinen dauerhaften Zugang (Refresh-Token) geliefert. Bitte noch einmal versuchen.');
  const api = makeApi(async () => token.access_token);

  // Gemeinsamen Kalender bestimmen: den schon eingetragenen weiterverwenden oder einen neuen anlegen
  let calendarId = config.calendarId;
  if (calendarId && !(await loadSelection(api, calendarId)).exists) calendarId = null;
  if (!calendarId) {
    const { data } = await api('POST', '/calendars', { body: { summary: config.calendarName, timeZone: 'Europe/Berlin' } });
    calendarId = data.id;
    await saveSelection(api, calendarId, { genders: ['men', 'women', 'mixed'], includeQualification: true });
    const path = file('../web/config.js');
    const source = await readFile(path, 'utf8');
    const updated = source.replace(/calendarId: (null|'[^']*')/, `calendarId: '${calendarId}'`);
    if (updated === source) throw new Error('web/config.js: Eintrag calendarId nicht gefunden.');
    await writeFile(path, updated);
    console.log(`Kalender "${config.calendarName}" angelegt und in web/config.js eingetragen.`);
  }

  const { selection } = await loadSelection(api, calendarId);
  const races = filterRaces(await loadAllRaces(config.season), {
    genders: ['men', 'women', 'mixed'], includeQualification: true, ...selection, includeTournamentRankings: false,
  });
  const c = await syncRaces({ api, config: { ...config, calendarId }, races, calendarId, onProgress: () => process.stdout.write('.') });
  console.log(`\nKalender abgeglichen: ${c.created} neu, ${c.updated} aktualisiert, ${c.unchanged} unverändert.`);

  setSecret('GOOGLE_CLIENT_ID', client.client_id);
  setSecret('GOOGLE_CLIENT_SECRET', client.client_secret);
  setSecret('GOOGLE_REFRESH_TOKEN', token.refresh_token);
  console.log('Zugang als GitHub-Secrets hinterlegt. Jetzt web/config.js committen und pushen – danach läuft der Abgleich stündlich von selbst.');
} catch (e) {
  console.error(`\nFehler: ${e.message}`);
  process.exit(1);
}
