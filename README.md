# Skisprung-Kalender

Trägt alle Termine des Skisprung-Weltcups 2026/27 in Google Kalender ein. Die Daten kommen aus dem
offiziellen iCal-Feed der FIS (Herren, Damen, Mixed, inklusive Qualifikationen).

Es gibt zwei Wege: die **Handy-App** (Web-App mit den Buttons „Importieren“ und „Aktualisieren“) und eine
Kommandozeilen-Variante für den PC.

## Handy-App

Die App im Ordner `web/` ist eine statische Web-App, die über GitHub Pages ausgeliefert wird und sich auf dem
Handy zum Startbildschirm hinzufügen lässt (Browser-Menü → „Zum Startbildschirm hinzufügen“).

- **In Google Kalender importieren**: meldet dich bei Google an und legt alle ausgewählten Termine in einem
  eigenen Kalender „Skispringen Weltcup 2026/27“ an.
- **Aktualisieren**: lädt den neuesten Stand der FIS-Daten und gleicht den Kalender damit ab. Neue Uhrzeiten
  werden nachgetragen, abgesagte Termine entfernt, Duplikate entstehen keine.
- Über die Auswahl oben lassen sich Herren, Damen, Mixed und Qualifikationen an- und abwählen.

Die FIS veröffentlicht Uhrzeiten erst ein bis zwei Wochen vor dem Wettkampf. Bis dahin stehen die Termine als
ganztägige Einträge im Kalender; „Aktualisieren“ kann nur nachtragen, was die FIS schon veröffentlicht hat.

### Woher die Daten kommen

Der FIS-Feed lässt sich aus einem Browser nicht direkt abrufen (keine CORS-Freigabe). Deshalb ruft ein
GitHub-Actions-Workflow (`.github/workflows/pages.yml`) den Feed stündlich ab, schreibt `web/races.json` und
veröffentlicht die App neu. Die App zeigt an, von wann die Daten sind.

### Einmalige Google-Einrichtung für die Handy-App

1. In der [Google Cloud Console](https://console.cloud.google.com/) ein Projekt anlegen.
2. Unter „APIs & Dienste → Bibliothek“ die **Google Calendar API** aktivieren.
3. Unter „APIs & Dienste → OAuth-Zustimmungsbildschirm“ die App als **Extern** einrichten und die eigene
   Gmail-Adresse als **Testnutzer** eintragen.
4. Unter „Anmeldedaten → Anmeldedaten erstellen → OAuth-Client-ID“ den Typ **Webanwendung** wählen und eintragen:
   - Autorisierte JavaScript-Quellen: `https://<github-name>.github.io`
   - Autorisierte Weiterleitungs-URIs: `https://<github-name>.github.io/skisprung-kalender/`
     (mit Schrägstrich am Ende)
5. Die Client-ID (endet auf `.apps.googleusercontent.com`) in `web/config.js` bei `clientId` eintragen und pushen.

Die Client-ID ist kein Geheimnis und darf im öffentlichen Repository stehen. Die App fordert nur die
Berechtigung für selbst angelegte Kalender an und kann andere Termine weder lesen noch ändern. Die Anmeldung
gilt jeweils eine Stunde; danach fragt Google beim nächsten Abgleich kurz erneut nach dem Konto.

### Automatischer Abgleich (ohne Tippen)

Auf Wunsch gleicht die GitHub Action den Kalender stündlich selbst ab. Einmalige Einrichtung am PC:

1. In der Google Cloud Console beim OAuth-Client zusätzlich die Weiterleitungs-URI `http://127.0.0.1:8123` eintragen.
2. Unter „Zielgruppe“ die App auf **In Produktion** stellen (im Testmodus läuft der Dauerzugang nach 7 Tagen ab).
3. Die JSON-Datei des OAuth-Clients herunterladen und als `credentials.json` in diesen Ordner legen.
4. `npm run setup-auto` ausführen und im Browser bei Google anmelden.
5. Die geänderte `web/config.js` committen und pushen.

Das Skript legt den Kalender an, trägt seine ID in `web/config.js` ein (Handy-App und Automatik nutzen damit
denselben Kalender) und hinterlegt den Zugang als GitHub-Secrets `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` und
`GOOGLE_REFRESH_TOKEN`. Die Auswahl (Herren, Damen, Mixed, Qualifikationen) steht in der Beschreibung des
Kalenders; wer sie in der Handy-App ändert und „Aktualisieren“ tippt, ändert sie auch für die Automatik.

Schlägt der Abgleich fehl, meldet GitHub das per E-Mail. Abschalten: die drei Secrets im Repository löschen.

### Lokal ausprobieren

```
npm run build-data   # web/races.json aus dem FIS-Feed erzeugen
npm run serve        # http://localhost:8080
npm test             # Kalender-Abgleich gegen eine simulierte Google-API
```

Für die Google-Anmeldung auf `localhost` müssen `http://localhost:8080` als JavaScript-Quelle und
`http://localhost:8080/` als Weiterleitungs-URI beim OAuth-Client eingetragen sein.

## Kommandozeile (PC)

Braucht nur Node.js ab Version 18, kein `npm install`.

| Befehl | Wirkung |
|---|---|
| `npm run preview` | Zeigt alle Termine in der Konsole. Braucht kein Google-Konto. |
| `npm run sync` | Trägt die Termine in Google Kalender ein bzw. aktualisiert sie. |
| `npm run ics` | Schreibt `skisprung-weltcup.ics` zum manuellen Import. |
| `npm run remove` | Entfernt alles wieder, was die Kommandozeile angelegt hat. |

`sync` braucht eine eigene OAuth-Client-ID vom Typ **Desktop-App**, deren JSON-Datei als `credentials.json` in
diesem Ordner liegt. Kommandozeile und Handy-App nutzen getrennte OAuth-Clients und legen deshalb jeweils
einen eigenen Kalender an – am besten nur einen der beiden Wege verwenden.

Einstellungen der Kommandozeile stehen in `config.json` (`genders`, `includeQualification`,
`includeTournamentRankings`, `calendarId`, `calendarName`, `competitionMinutes`, `qualificationMinutes`,
`reminderMinutes`, `season`). Dauer und Erinnerung der Handy-App stehen in `web/config.js`.

`credentials.json`, `token.json` und `state.json` enthalten Zugangsdaten und stehen in `.gitignore`.
