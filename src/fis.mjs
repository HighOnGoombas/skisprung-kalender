// Lädt den offiziellen iCal-Feed der FIS und wandelt ihn in einfache Termin-Objekte um.
import { filterRaces } from '../web/events.js';

const FEED = 'https://www.fis-ski.com/DB/services/public/icalendar-feed-fis-events.html';

const GENDER = { Men: 'men', Women: 'women', Mixed: 'mixed' };
const GENDER_DE = { men: 'Herren', women: 'Damen', mixed: 'Mixed' };

function unescapeText(s) {
  return s.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
}

function parseIcs(text) {
  // Zeilenfortsetzungen (RFC 5545) auflösen
  const lines = text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const events = [];
  let cur = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') cur = {};
    else if (line === 'END:VEVENT') { if (cur) events.push(cur); cur = null; }
    else if (cur) {
      const i = line.indexOf(':');
      if (i < 0) continue;
      const [name, ...params] = line.slice(0, i).split(';');
      cur[name] = { value: line.slice(i + 1), params };
    }
  }
  return events;
}

function parseStart(prop) {
  const v = prop.value;
  if (prop.params.includes('VALUE=DATE') || /^\d{8}$/.test(v)) {
    return { allDay: true, date: `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` };
  }
  const m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  if (!m) throw new Error(`Unerwartetes Datumsformat im FIS-Feed: ${v}`);
  return { allDay: false, start: new Date(Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6])) };
}

function translateEvent(type) {
  const quali = /Qualification/i.test(type);
  const hill = /Flying/i.test(type) ? 'Skifliegen'
    : /Normal/i.test(type) ? 'Normalschanze'
    : /Large/i.test(type) ? 'Großschanze' : '';
  let format = /Super Team/i.test(type) ? 'Super-Team' : /Team/i.test(type) ? 'Team' : 'Einzel';
  if (quali) format = `Qualifikation ${format}`;
  return { quali, label: [format, hill].filter(Boolean).join(' ') };
}

function toRace(raw) {
  const uid = raw.UID?.value ?? '';
  const raceId = uid.replace(/\D/g, '');
  const desc = raw.DESCRIPTION?.value ?? '';
  const summary = unescapeText(raw.SUMMARY?.value ?? '');

  const gender = GENDER[desc.match(/Gender: (\w+)/)?.[1]] ?? 'men';
  // Im Feed steht "Gender: Men\Event: ..." (fehlerhaft maskiert), daher eigener Regex
  const type = desc.match(/Event: (.*?)\\n/)?.[1]?.trim()
    ?? summary.replace(/^.*Ski Jumping World Cup /, '');
  const m = summary.match(/^(.*?) \((\w{3})\) - /);
  const place = m?.[1] ?? unescapeText(raw.LOCATION?.value ?? '');
  const nation = m?.[2] ?? '';
  const rounds = [...desc.matchAll(/Round (\d) loc: (\d{1,2}:\d{2})/g)].map((r) => ({ n: r[1], time: r[2] }));
  const { quali, label } = translateEvent(type);

  return {
    raceId,
    gender,
    genderDe: GENDER_DE[gender],
    place,
    nation,
    type,
    label,
    quali,
    isTournamentRanking: nation === 'FIS',
    rounds,
    url: desc.match(/https:\/\/www\.fis-ski\.com\/DB\/general\/results\.html[^\\\s]*/)?.[0] ?? '',
    ...parseStart(raw.DTSTART),
  };
}

const sortKey = (r) => (r.allDay ? `${r.date}T99` : r.start.toISOString());

// Alle Weltcup-Termine der Saison, ungefiltert
export async function loadAllRaces(season) {
  const url = `${FEED}?seasoncode=${season}&sectorcode=JP&categorycode=WC`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (skisprung-kalender)' } });
  if (!res.ok) throw new Error(`FIS-Feed nicht erreichbar (HTTP ${res.status})`);
  const text = await res.text();
  if (!text.includes('BEGIN:VCALENDAR')) throw new Error('FIS-Feed lieferte keinen Kalender.');
  return parseIcs(text).map(toRace).filter((r) => r.raceId)
    .sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
}

export async function loadRaces(config) {
  const all = await loadAllRaces(config.season);
  return { races: filterRaces(all, config), total: all.length };
}
