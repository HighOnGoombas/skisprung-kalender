// Holt den FIS-Feed und schreibt web/races.json für die Handy-App.
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { loadAllRaces } from '../src/fis.mjs';
import webConfig from '../web/config.js';

const target = fileURLToPath(new URL('../web/races.json', import.meta.url));

try {
  const races = await loadAllRaces(webConfig.season);
  if (races.length === 0) throw new Error('FIS-Feed enthält keine Termine.');
  await writeFile(target, JSON.stringify({ generatedAt: new Date().toISOString(), season: webConfig.season, races }));
  console.log(`${races.length} Termine geschrieben, ${races.filter((r) => !r.allDay).length} mit Uhrzeit.`);
} catch (e) {
  // Lieber den letzten Stand ausliefern als gar keinen – die App zeigt das Datum der Daten an.
  const old = await readFile(target, 'utf8').catch(() => null);
  if (!old) { console.error(`Fehler: ${e.message}`); process.exit(1); }
  console.warn(`::warning::FIS-Feed nicht abrufbar (${e.message}) – der vorhandene Stand bleibt bestehen.`);
}
