# Taxi-Zentrum Fahrer App / Admin App

Ein Link für alle Fahrer und Serhat. Name + PIN entscheiden:

- Fahrer sehen **Fahrer App**
- Serhat sieht **Admin App**

## Architektur, kostenlos

- **GitHub Pages** im vorhandenen Repo `Sero91ak/taxipro-dispatch`, Ordner `fahrer-app/`
  - installierbar auf iPhone/Android
  - Taxi-Icon
  - gleicher Link bleibt bestehen
  - Hintergrund-Update über Internet / Service Worker
- **Google Apps Script** als Server
- **Google Sheet** als gemeinsame Datenbank
- **Google Drive** für Bilder/Scans

Keine Kosten, kein Abo, keine Passwörter im Code. PINs werden nur gehasht im Sheet gespeichert. Sitzungs-Token werden nur gehasht gespeichert.

## Funktionen

- Login mit Name + PIN, Admin-Ersteinrichtung mit einmaligem 8-stelligem Code
- Schicht Start / Pause / Weiter / Ende mit Sekundentimer
- Heute / 7 Tage / Monat Arbeitszeiten
- Aufträge annehmen, unterwegs, angekommen, Kunde aufgenommen, erledigen, absagen; Admin erstellt Aufträge
- Kalender mit Urlaub, Ferien, Krank, Frei; Admin genehmigt/lehnt ab
- Dispo-Chat mit Text, Bild aus Galerie und Dokument scannen (Kamera)
- Live-Standort nur während laufender Schicht; bei Pause, Schichtende und Abmelden wird die Position gelöscht
- Admin: wer ist im Dienst, Live-Standorte mit Karten-Link, Fahrer/PINs verwalten, Monats-CSV für Sheets
- Schnellbereiche, Verbindungs-/Sync-Status, Chat-Schnelltexte und gekennzeichnete Dokument-Scans
- API-Version 2 mit Vertragsprüfung und Schutz gegen doppelte Speicherung bei Wiederholung
- Kein Monatslohn

## Einmalige Einrichtung durch Serhat

### 1. Google Apps Script

1. https://script.google.com öffnen, neues Projekt: `Taxi Fahrer App Server`
2. Inhalt von `apps-script/Code.gs` einfügen.
3. Projekteinstellungen → Manifest `appsscript.json` anzeigen und Inhalt aus `apps-script/appsscript.json` übernehmen.
4. Funktion `setup` ausführen und Berechtigungen erlauben.
   - erstellt Sheet `Taxi Fahrer App – Datenbank`
   - erstellt Drive-Ordner `Taxi Fahrer App – Bilder`
   - legt Serhat + Fahrer an
   - zeigt den einmaligen Einrichtungscode im Ausführungsprotokoll
5. Bereitstellen → Neue Bereitstellung → Web-App
   - Ausführen als: **Ich**
   - Zugriff: **Jeder**
6. Web-App-URL kopieren, endet auf `/exec`.

### 2. GitHub Pages

1. Ordner `fahrer-app/` in `Sero91ak/taxipro-dispatch` hochladen.
2. In `fahrer-app/config.js` die Apps-Script-URL bei `API_URL` eintragen.
3. Repo → Settings → Pages → Branch `main`, Ordner `/ (root)` speichern, falls noch nicht aktiv.
4. Fahrer-Link ist dann:
   `https://sero91ak.github.io/taxipro-dispatch/fahrer-app/`

### 3. Erster Start

1. Serhat öffnet den Link.
2. Einrichtungscode eingeben.
3. Eigene 6-stellige Admin-PIN wählen.
4. Im Admin-Bereich jedem Fahrer eine eigene PIN setzen und einzeln geben.
5. Fahrer installieren denselben Link:
   - iPhone Safari → Teilen → Zum Home-Bildschirm → `Fahrer App`
   - Android Chrome → App installieren / Zum Startbildschirm hinzufügen
6. Serhat installiert denselben Link als `Admin App`.

## Sicherheit

- Repo ist öffentlich: niemals PINs, Passwörter, Einrichtungscode oder Kundendaten in GitHub schreiben.
- Die Apps-Script-URL ist kein Passwort; Zugriff auf Daten geht nur mit gültiger Sitzung nach PIN-Login.
- Live-Standort nur im Dienst; GPS-Streckenpunkte nur während Schicht für Tages-/Monatskontrolle, Pause/Ende löscht Live-Position.
- Google Kalender in Dispo nur lesen; Löschen/Ändern nur direkt im Kalender, Fahrer-Zuordnung separat.
- Bilder liegen im Drive-Ordner des bereitstellenden Google-Kontos und werden nur an eingeloggte Berechtigte ausgeliefert.

## Grenzen ehrlich

- Internet ist nötig für Login, Stempeln, Nachrichten, Aufträge und Live-Standort.
- Live-Standort braucht geöffnete App und Standort-Erlaubnis; bei gesperrtem Bildschirm kann das Handy GPS pausieren.
- Push-Benachrichtigungen sind in dieser kostenlosen GitHub/Apps-Script-Version nicht garantiert.

## Version 1.2.0

Frontend und Backend müssen zusammen aktualisiert werden: `Code.gs` in Apps Script ersetzen, `setup()` ausführen und die bestehende Bereitstellung als neue Version aktualisieren, damit die `/exec`-URL gleich bleibt. Danach Bootstrap, Login, Schicht, Chat/Scan und Live-Standort einmal live testen.
