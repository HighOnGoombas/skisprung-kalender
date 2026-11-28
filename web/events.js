// Baut aus FIS-Terminen Google-Kalender-Einträge. Läuft im Browser und in Node (keine Abhängigkeiten).

export const sourceTag = (config) => `fis-skijump-${config.season}`;

// Google erlaubt in Event-IDs nur a–v und 0–9
export const eventId = (config, race) => `fisjp${config.season}r${race.raceId}`;

export function filterRaces(races, opts) {
  return races
    .filter((r) => opts.genders.includes(r.gender))
    .filter((r) => opts.includeQualification || !r.quali)
    .filter((r) => opts.includeTournamentRankings || !r.isTournamentRanking);
}

function addDay(date) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

// FNV-1a: reicht, um Änderungen an einem Termin zu erkennen
function hashOf(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function shortTitle(race) {
  const where = race.isTournamentRanking ? 'Vierschanzentournee Gesamtwertung' : `${race.place} (${race.nation})`;
  return `${race.label} – ${where}`;
}

function description(race) {
  const lines = [`Skisprung-Weltcup · ${race.genderDe} · ${race.label}`];
  for (const r of race.rounds) lines.push(`${r.n}. Durchgang (Ortszeit): ${r.time} Uhr`);
  if (race.allDay) lines.push('Uhrzeit von der FIS noch nicht veröffentlicht – „Aktualisieren“ trägt sie später nach.');
  if (race.url) lines.push(`Startliste/Ergebnis: ${race.url}`);
  lines.push('Quelle: offizieller FIS-Kalender');
  return lines.join('\n');
}

export function toGoogleEvent(config, race) {
  const body = {
    summary: `Skispringen ${race.genderDe}: ${shortTitle(race)}`,
    location: race.isTournamentRanking ? undefined : `${race.place}, ${race.nation}`,
    description: description(race),
    transparency: 'transparent',
  };

  if (race.allDay) {
    body.start = { date: race.date };
    body.end = { date: addDay(race.date) };
    body.reminders = { useDefault: false, overrides: [] };
  } else {
    const start = new Date(race.start);
    const minutes = race.quali ? config.qualificationMinutes : config.competitionMinutes;
    body.start = { dateTime: start.toISOString() };
    body.end = { dateTime: new Date(start.getTime() + minutes * 60000).toISOString() };
    body.reminders = {
      useDefault: false,
      overrides: Number.isFinite(config.reminderMinutes)
        ? [{ method: 'popup', minutes: config.reminderMinutes }]
        : [],
    };
  }

  const hash = hashOf(JSON.stringify(body));
  body.extendedProperties = { private: { source: sourceTag(config), hash } };
  return { id: eventId(config, race), hash, body };
}

const icsEscape = (s) => s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');
const icsStamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

export function toIcs(config, races) {
  const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//skisprung-kalender//DE', 'CALSCALE:GREGORIAN',
    `X-WR-CALNAME:${icsEscape(config.calendarName)}`];
  const now = icsStamp(new Date());
  for (const race of races) {
    const { id, body } = toGoogleEvent(config, race);
    out.push('BEGIN:VEVENT', `UID:${id}@skisprung-kalender`, `DTSTAMP:${now}`);
    if (race.allDay) {
      out.push(`DTSTART;VALUE=DATE:${body.start.date.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${body.end.date.replace(/-/g, '')}`);
    } else {
      out.push(`DTSTART:${icsStamp(new Date(body.start.dateTime))}`, `DTEND:${icsStamp(new Date(body.end.dateTime))}`);
    }
    out.push(`SUMMARY:${icsEscape(body.summary)}`, `DESCRIPTION:${icsEscape(body.description)}`);
    if (body.location) out.push(`LOCATION:${icsEscape(body.location)}`);
    out.push('TRANSP:TRANSPARENT', 'END:VEVENT');
  }
  out.push('END:VCALENDAR');
  return out.join('\r\n') + '\r\n';
}
