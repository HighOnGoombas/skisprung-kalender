// Automatischer Abgleich in der GitHub Action: FIS-Daten → Google Kalender, ohne dass jemand tippen muss.
// Zugangsdaten kommen als Secrets aus der Umgebung (siehe scripts/setup-auto.mjs).
import { loadAllRaces } from '../src/fis.mjs';
import { tokenRequest, makeApi } from '../src/google.mjs';
import { filterRaces } from '../web/events.js';
import { syncRaces, loadSelection } from '../web/sync.js';
import config from '../web/config.js';

const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret, GOOGLE_REFRESH_TOKEN: refreshToken } = process.env;

if (!clientId || !clientSecret || !refreshToken || !config.calendarId) {
  console.log('::notice::Automatischer Abgleich ist nicht eingerichtet (npm run setup-auto) – übersprungen.');
  process.exit(0);
}

try {
  let token;
  try {
    token = await tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret });
  } catch (e) {
    throw new Error(`${e.message}\nDer hinterlegte Google-Zugang ist ungültig oder abgelaufen. Bitte am PC "npm run setup-auto" erneut ausführen.`);
  }
  const api = makeApi(async () => token.access_token);

  const { exists, selection } = await loadSelection(api, config.calendarId);
  if (!exists) throw new Error('Der Skisprung-Kalender wurde in Google gelöscht. Mit "npm run setup-auto" neu einrichten oder die Secrets entfernen.');

  const all = await loadAllRaces(config.season);
  const races = filterRaces(all, {
    genders: ['men', 'women', 'mixed'], includeQualification: true, ...selection, includeTournamentRankings: false,
  });
  const c = await syncRaces({ api, config, races, calendarId: config.calendarId });
  console.log(`Kalender abgeglichen: ${c.created} neu, ${c.updated} aktualisiert, ${c.unchanged} unverändert, ${c.removed} entfernt.`);
} catch (e) {
  console.error(`::error::${e.message.replace(/\n/g, '%0A')}`);
  process.exit(1);
}
