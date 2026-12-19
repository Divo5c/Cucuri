# Cucuri 2.0.0 · Release Readiness Audit

Stand 18. Dezember 2026. **NO-GO**. Historisch offengelegte Datenbank-Zugangsdaten sind öffentlich erreichbar. Der Widerruf ist nicht nachgewiesen. Dazu fehlen eine geprüfte Produktionssicherung, ein sicherer Rückfall und die Datenschutzfreigabe für die Klassencommunity. [Blocker](release-blockers.md) · [Readiness-Matrix](release-readiness-matrix.md) · [Roadmap](release-roadmap.md)

## 1. Geprüfter Kandidat und Git

- Basis `main` auf `5e0f09a17676b855fdb3e304a61fa1bb7dca9db7`. Das ist zugleich die live von Render gemeldete Revision der Version 1.0.0 und der lesend bestätigte Stand von `origin/production`. Der 2.0.0-Kandidat steckt im Arbeitsbaum. Paketmanifest und Lockfile tragen 2.0.0.
- Vor Audit 17 modifizierte und 17 gelöschte getrackte Dateien, 99 unversionierte Dateien. Gegen Live 34 getrackte Unterschiede mit 4.067 hinzugefügten und 9.125 entfernten Zeilen. Unversioniert waren 22 Bibliotheken, 44 Dateien unter `public`, sieben Skripte, sieben Testdateien, 15 Dateien unter `docs`, drei Wurzeldokumente und der Workflow. Die fünf 9A-Berichte kommen hinzu. Zu sichern sind insbesondere `lib/`, `public/admin/`, Browsermodule, Font-/Spielassets, `test/` und `.github/workflows/verify.yml`.
- `origin/main` und GitHub-Default zeigen auf `f7b95801c0659eb631128311e9babf69e63453fc`. HEAD liegt 17 Commits vor und 66 hinter diesem Stand. Gegen Remote-Main sind 2.247 getrackte Unterschiede sichtbar, wesentlich durch den Altstand mit versionierten Node-Abhängigkeiten. Diese Zahl ist kein Release-Patch. Vor einer späteren Branch- oder Merge-Entscheidung den Merge-Base- und Inhaltsvergleich verwenden. `mobile-voice-fixes` steht lokal und remote auf `65b6105`.
- GitHub meldet `PUBLIC`, Default `main`, Adminberechtigung des autorisierten Kontos, keine Branch-Protection für `main` und `production`, keine sichtbaren Rulesets, **0 registrierte Workflows, 0 Actions-Runs und keine Releases**. Remote-Tags sind `legacy-github-v0.9.0`, `legacy-v0.9.0` und `v1.0.0-rc1`. Lokaler Workflow nutzt gepinnte Checkout-/Setup-Actions, Read-only-Inhalt, Node 22.24.0, Lockfile-Installation, Chromium, ein gepinntes MongoDB-8-Replika-Image, Test-Exitcode, Prüfung auf null übersprungene Tests und Audit. Die GitHub-Ausführung fehlt. [Repository](https://github.com/Divo5c/Cucuri) · [Lokaler Workflow](../.github/workflows/verify.yml)
- Die lokale `.env`, `node_modules/`, `tmp/`, Logs und Standard-Privatschlüsseldateien sind ignoriert. Historische Git-Blobs bleiben erreichbar. Die beiden getrackten CSS-Backups stehen zur Löschung im Release-Diff. Ausgaben und Screenshots liegen im lokalen Artefaktordner. Der heuristische Scan des sichtbaren Projektbestands ergab als aktuellen Treffer einen synthetischen Test-URI in `test/release-xp-migration.test.js`. Er ersetzt keinen Secret-Scanner. Release-Packliste und expliziter Review vor dem ersten Push bleiben nötig.
- `npm start` startet `server.js`. `npm test` startet `node --test`. Für Staging greift `scripts/local-staging.cjs` auf eine geprüfte Loopback-Datenbank und ignoriert `.env`. Mehrere Komfortskripte im Manifest setzen systemd voraus. Ein Node-`engines`-Eintrag fehlt. Audit unter Windows PowerShell und Node 24.21.0, Zielversion gemäß Blueprint/CI 22.24.0.

## 2. Live-Konfiguration bei Render

Autorisierte GET-Abfragen bestätigten Dienst **Cucuri**, Frankfurt, Free, GitHub-Repository `Divo5c/Cucuri`, Branch `production`, Status `not_suspended`, Deploy `live` auf `5e0f09a` vom 6. Oktober 2026. Die zehn letzten Einträge umfassten Live-, deaktivierte und abgebrochene Builds. Das ist Dienstmetadatenstatus. Öffentliche Produktions-App, Anwendungslogs und Produktions-MongoDB wurden für dieses Audit nicht abgefragt. Live steht Auto-Deploy eindeutig auf **off/no**. Dies vor jeder freigegebenen GitHub-Schreibstufe erneut prüfen.

| Einstellung | Live-Metadaten | 2.0-Blueprint · Befund |
| --- | --- | --- |
| Build | `npm install` | `npm ci --omit=dev`. Abweichung. |
| Start | `node server.js` | `npm start`. Abweichung. |
| Healthcheck | Kein Pfad erfasst | `/healthz`. Abweichung. |
| Runtime/Node | Node-Runtime. Expliziter Node-Pin in der abgerufenen Servicevariablenliste fehlt. Laufzeitversion unbekannt. | `NODE_VERSION=22.24.0`. |
| Servicevariablen | Nur Variablenname `MONGO_URI` in der Dienstliste. Effektive Gruppen- und Plattformwerte ungeprüft. | Blueprint nennt zusätzlich Origin, Admin-ID und Node. |
| Plan/Region/Branch | Free, Frankfurt, `production`, Auto-Deploy aus | Übereinstimmung. |

[Render-Blueprint](../render.yaml) · [Deploy-Verhalten](https://render.com/docs/deploys)

## 3. Produktionskonfiguration

Die Spalte „lokal“ beschreibt deklarierte Konfiguration und den Staging-Launcher. Die Render-Spalte beschreibt die abgerufene Dienstliste. Plattform-/Gruppenwerte sind damit nicht nachgewiesen.

| Variable / Zustand | Lokal / Live-Name | Pflicht, Standard, Sicherheitsverhalten und nächste Aktion |
| --- | --- | --- |
| `MONGO_URI` | Lokaler Name in ignorierter Datei, Launcher überschreibt für Loopback / ja | Pflicht. Kein Default im Server. Fehlend keine DB-Bereitschaft, nicht passender lokaler Host gesperrt. Render setzt den Produktionspfad frei. Korrektes Ziel und neue Dienstidentität nach B01 verifizieren. |
| `CUCURI_ADMIN_USER_ID` | Lokaler synthetischer Seed / nicht sichtbar | Pflicht für Administration. Fehlend keine Adminrolle, falsch formatiert Startfehler, gültig aussehende falsche ID kann falsches Konto zuordnen. Autorisiert gegen Produktionskonto und Ziel prüfen. |
| `CORS_ORIGIN`, `CORS_ALLOWED_ORIGIN` | Lokaler Launcher / nicht sichtbar | Für Release explizite Origin festlegen. Technischer Rückfall auf Same-Host, HTTPS bzw. HTTP bei Entwicklungsmodus, fehlende Origin bei Nichtbrowser-Clients erlaubt. Auth bleibt serverseitig. Effektive Hosts und Proxygrenze getrennt testen. |
| `NODE_VERSION`, `NODE_ENV` | Blueprint/Workflow beziehungsweise Node 24 im Audit / nicht sichtbar | Node-Pin 22.24.0 im Ziel verifizieren. `NODE_ENV=production` am Ziel prüfen. Es beeinflusst die HTTP-Origin-Ausnahme. |
| `RENDER`, `HOST`, `PORT` | Launcher schaltet Render-Modus aus, bindet Loopback und nutzt Port 3001 / Plattformwerte ungeprüft | Plattform `RENDER=true` für externes Mongo und Proxyverhalten, dann Standardbind `0.0.0.0`. Lokal Loopback. Port aus CLI/Umgebung mit Fallback 3000. Verifikation über freigegebenes Staging. |
| `CUCURI_STUN_URL` | Launcher nutzt Loopback-STUN / nicht sichtbar | Optional. Fallback auf Google-STUN. Syntaxfehler beendet Start. Datenschutz und echten Medienpfad prüfen. |
| `CUCURI_TURN_URLS`, `CUCURI_TURN_SECRET` | Launcher entfernt beide / nicht sichtbar | Optionales Paar. Einseitig gesetzte Konfiguration oder ungültige URL führt zum Startfehler. Zusammen aktivieren, Short-Lived-Credentials, TLS und Relay auf getrennten Netzen testen. |
| Healthcheck | Lokal HTTP 200 / leer | `/healthz` liefert 503 ohne erfolgreiche Initialisierung und 200 mit bestehender DB-Verbindung. Kein End-to-End-Funktionscheck. Im Ziel setzen und zusätzlich Login/Admin prüfen. |
| Registrierung, Einladungen, Features, Wartung | DB `community_config` / kein Umgebungswert | Registrierung standardmäßig offen, Wartung aus, alle Features an. Modi offen, Einladung und geschlossen über Admin. Invite-Hash und transaktionaler Verbrauch, abhängig vom Replica Set. Staging und Produkt jeweils getrennt konfigurieren, offenes Default als Release-Gate behandeln. |
| Sitzungen | Code / keine konfigurierbare Dauer | SHA-256-Abdruck serverseitig, 12 Stunden bzw. sieben Tage. Browser hält Token in Session- oder Local Storage. Admin-View-Cookie kurzlebig, HTTP-only, SameSite Strict und Secure unter Render. |
| `CUCURI_LOCAL_DIVO_CLAIM`, `CUCURI_STAGING_URI`, `CUCURI_STAGING_PORT` | Lokaler Launcher / nicht sichtbar | Nur Staging. Claim durch Loopback-Bindung, Kennzeichnung der DB und ausgeschalteten Render-Modus begrenzt. Keine produktive Verwendung. |
| `CUCURI_XP_RELEASE_*`, `CUCURI_XP_WRITERS_PAUSED`, `CUCURI_XP_RESET_*` | Separate Offline-Skripte / nicht sichtbar | Nur dedizierter administrativer Prozess. Release-Ziel, Datenbank, Divo-ID, bestätigter Host, Plan und Backup separat übergeben. Alte Reset-Variante nur lokal. Nicht in Webservice-Start einbinden. |
| `RENDER_API_KEY` | Name in Operator-Umgebung / nicht im Dienstinventar | Autorisierter Metadatenzugang dieses Audits. Aus Betriebsgeheimnisverwaltung bereitstellen und vom Webservice getrennt halten. |

Verifizierte Ausfälle und Einschränkungen stehen in den lokalen Readiness-Tests. Gute Readiness allein bestätigt insbesondere weder Admin-Zuordnung noch geschlossene Registrierung. [Server](../server.js) · [Sitzungslogik](../lib/session-security.js) · [Registrierung und Einladungen](../lib/community-controls.js)

## 4. Feature-Freeze

| Bestand | Nachweis und Grenze |
| --- | --- |
| Login, Registrierung, Gastmodus, Profile und Einstellungen | `server.js`, `public/session.js`, `public/index.html`. Bestehende HTTP-/Socket- und Chromium-Tests für Sitzungen, Bans, Gastgrenzen, Einstellungspersistenz und Navigation. |
| Chat 2.0, Suche und Notification Center | `chat-community.js`, `chat-search.js`, `notifications.js` und zugehörige Clients. Datumswechsel, stabile Leseposition, Antworten, Reaktionen, Bearbeiten/Löschen, Pins, Mention und Suche. Inbox-Einstellungen und private Zustellung. |
| Klassenkalender, Import, Privattermine und Erinnerungen | `class-calendar.js`, `school-import.js`, `school-import-parser.js`. Zugriff nach Eigentümer und Zustand. Import mit Preview, Auswahl und Transaktion. Synthetische Tests für private Felder und Erinnerungszeit. |
| Games Hub und Lobbys | `game-lobbies.js`, `game-rules.js`, `community-games.js`. Schach, Vier gewinnt, Zeichnen & Raten, Schiffe versenken und Tic-Tac-Toe vollständig in zwei Kontexten getestet. Öffentliche bzw. eingeladene private Lobby und gefilterte Zustände. |
| Voice, Bildschirmfreigabe, leeres Soundboard | `screen-share.js` und `soundboard-catalog.js`. Signaling mit Raumprüfung, Capture per Browser und Soundboard ohne regulären Audioeintrag. Wiedergabe mit temporärem Sound nur im isolierten Testserver. Externe ICE-Medienpfade offen. |
| XP, Jugendwort und Admin Center | `activity-xp.js`, `jugendwort.js`, `admin-center.js`. Atomare Buchung, serverseitige Auswertung, ID-basierter Admin. Produktionsidentität, XP-Fenster und Event-Timing sind separate Freigaben. |
| Rechtsseiten, lokales Gast-Minispiel und Downloads | `public/impressum.html`, `public/datenschutz.html`, `public/spiel.html`. Standalone-Minispiel bleibt aktiv. Downloadbereich war an Trash Recorder gebunden und entfiel bereits in 8C. |
| World, Economy und Trash Recorder | Entfernte Welt- und Recorder-Dateien im Diff. Kandidat startet kein World-/Shop-/Economy-System. Eventuelle Alt-Collections/Felder werden nicht pauschal gelöscht. Ein Rückfall auf den Live-1.0-Commit reaktiviert alte Funktionen. |

## 5. Sicherheitsprüfung

- **Authentifizierung und Logs.** Bcrypt mit Faktor 12 und Begrenzung auf 72 UTF-8-Bytes. Älteres Klartextformat wird nach erfolgreichem Login ersetzt. Zufällige Sitzungstokens, gehashte Speicherung, Ablauf, Account-Bindung, Logout und Bannwiderruf. Lokale HTTP-/Socket-Tests prüfen Ablauf, Rollen, Origins und Sperren. Bei DB-Störung ist Widerruf zeitweise prozessgebunden. Normale DB-/Jugendwort-/XP-Fehlerpfade melden Fehlerklassen. Live-1.0-Logs wurden nicht geprüft. Keinen kompletten Trace mit Konfiguration oder Nutzereingaben als Release-Artefakt exportieren.
- **Netz und Eingaben.** Ursprungsprüfung beim Handshake, begrenzte Pakete und API-Aufrufraten, Login- und Registrierungsgrenzen pro IP/Identität. Limits gelten pro Prozess; Proxy-IP und HTTPS im Ziel prüfen. Objekt-IDs, Whitelists und Typprüfungen beschränken DB-Selektoren und Clientdaten. Chatdarstellung nutzt Textknoten, CSP schützt App-Skripte. Das isolierte Minispiel verwendet einen eigenen CSP-Pfad mit Inline-Erlaubnis. Source-Review und vorhandene lokale Regressionen belegen die überprüften Pfade. Kein aktiver Produktionstest.
- **Datenzugriff.** Authentifizierte Konten und Betreiberrollen werden serverseitig unterschieden. Gästesocket liefert aggregierte Zeitfenster statt Inhalt, Absender oder einzelnem Sendezeitpunkt. Private Kalenderdaten werden nach Eigentümer gefiltert, Spielzüge serverseitig validiert. Private Lobby, Schiffe, Zeichenbegriff und Spielzustand haben empfängerabhängige Projektionen.
- **Medien und Moderation.** Voice, Screen-Sharing und Soundboard prüfen Raum, Mitglied und Regelstatus. Der Capture erfordert Nutzeraktion und Browserfreigabe. Signaling autorisiert Zeitfenster und Peer-Ziel. Meldepfade und Admin-Abbruch sind vorhanden. Der reguläre Soundboard-Katalog ist leer. Grenzen sind direkte Peer-Verbindungsdaten, Browser-Autoplay und Relay-Umgebung.
- **Einladung und Abstimmung.** Einmalcodes sind gehasht, Registrierung und Einlösen transaktional. Vor Frist liefert die 8c-Abstimmung nur die eigene Auswahl bei berechtigtem Abruf. Admin erhält keine Zwischenzahlen. Fristprüfung und Update erfolgen serverseitig. Vollständiges und produktives `npm audit` liefen lesend mit Exitcode 0 und je 0 gemeldeten Schwachstellen.

### Historische Datenbank-Zugangsdaten

Der Scan umfasste 83 lokal erreichbare Commits. Eine Zugangsdaten enthaltende historische `.env` wurde in sechs Commits erkannt, frühester erkannter Stand `06b1b43038e31b48b816ac645d42ea7eb3d6648c` vom 15. Juli 2026. Der Commit ist Vorfahr des live gelesenen GitHub-Default-Branches `main` und durch den veröffentlichten Tag `legacy-github-v0.9.0` erreichbar. Weitere Regex-Historientreffer lagen in ehemals eingecheckten Bibliotheksdateien mit Dokumentations- und Treiberbeispielen. Keine anderen produktiven Zugangsdaten sind durch diese Treffer nachgewiesen. Der heutige Live-1.0-Commit enthält eine leere `users.json`, daraus folgt keine Aussage über Daten in früheren Fassungen oder Atlas.

| Feststellung | Status |
| --- | --- |
| Historisch offengelegt | Nachgewiesen. |
| Aktuelle Gültigkeit | Unbekannt. |
| Nachweislich widerrufen | Kein Nachweis vorhanden. |
| Aktuelle Verwendung durch den Produktionsdienst | Unbekannt. |
| Drittzugriff oder Datenabfluss | Keine belastbare Aussage ohne autorisierte Untersuchungsdaten. |

[Wiederherstellung, Rotation und Vorfallverfahren](mongodb-access-recovery-plan.md)

## 6. Datenstruktur und Startschreibvorgänge

Diese Tabelle beschreibt den lokalen Code. Produktionsdokumente, vorhandene Indizes, Rollen, Datenmengen und Serverversion wurden nicht abgefragt.

| Collection | Dokumentform und Indizes |
| --- | --- |
| `users` | ObjectId, eindeutiger Benutzername, Passwortfeld, Legacy-Raw-Token und neuer sparsamer Session-Hash-Index, Ablauf, Blockierungen/Bans, Profil, XP/Chat-Cooldown/passive Abrechnung, optionale XP-Notices mit sparsamem Index, Anzeige- und Soundboardpräferenzen. Session-Ablauf ist Anwendungslogik, kein Benutzer-TTL. |
| `messages` | Alte Einträge bestehen aus Name, Text, Zeit und optional Profilfarbe/Avatar. 2.0 ergänzt Autoren- und Reply-IDs, Mentions, Reaktionen, Revision, Edit/Pin sowie Nachrichtentypen. Textindex auf `msg` mit Sprache `none`, Autor per Name und absteigender ID, sparsamer Autoren-ID-Index. Legacy-IDs/Projektionen und Berechtigungen bei Restore prüfen. |
| `voicerooms` | Raumname, Ersteller, Default, gesperrt, Soundboardstatus. Laufende Mitgliedschaft ist im Prozess. |
| `community_config`, `community_invites`, `community_reports` | Singleton für Betriebsregeln, Einladung mit eindeutigem Hash und Status, Moderationsfall mit Unique-Paar Nachricht/Melder. Invites werden atomar in derselben Transaktion wie das Konto eingelöst. |
| `community_notifications`, `community_notification_preferences` | Empfänger, Typ, Ziel, Dedupe-Schlüssel, Quelle, Zeit und Ablauf. Unique Empfänger/Typ/Ziel/Dedupe, Paging- und Quellenindex, TTL auf `expiresAt` mit 30 Tagen. Präferenzen pro Konto. |
| `class_calendar`, `class_calendar_reminders`, `class_calendar_imports` | Terminstatus, Tag, Zeit und Eigentümer sowie Importquelle. Status/Tag- und Eigentümerindex, eindeutiger sparsamer Quellschlüssel. Reminder pro Termin/Eigentümer eindeutig, zusätzliche Due- und Eigentümerindizes, TTL über `expiresAt`. Importbatch-Index auf absteigendem Zeitpunkt. Import und kalenderbezogene Mehrfachänderungen verwenden Transaktionen. |
| `admin_audit` | Aktion, Akteur, Ziel, Zeitpunkt, Status und Begründung. TTL 90 Tage auf `at`. |
| `jugendwort_events`, `jugendwort_future` | Haupt-Event mit fester ID, Frist, optionaler Finalisierung und Stimmen als Zuordnung von Benutzer-ID zu Kandidat. Zukunftsentwürfe separat. Alte Auswahl im Benutzerobjekt bleibt im Bestand und wird nicht in das 8c-Event kopiert. |
| `release_migrations`, `release_xp_preimages` | Nur bei bewusst aufgerufenem Release-Skript. Ledger mit Migrations-ID und Status, pro betroffenem Konto XP-Vorzustand. Bewusste Aufbewahrung und Zugriffskontrolle für Rückfall. |
| Legacy-Daten | Alte `citystates` und mögliche World-/Economy-Felder in alten Benutzern, darunter frühere Position, Jobs und Inventar, liegen außerhalb der aktiven 2.0-Schreibpfade. Fehlende neue Felder werden von Modellen und Fallbacks abgefangen. |

**Startsequenz mit DB-Wirkung.** `User.init()`, `Message.init()` und die reguläre Mongoose-Modellinitialisierung können Collections und Indizes anlegen. Weitere Init-Aufrufe legen die Indizes der Einladungen, Reports, Admin-Audit-, Inbox-, Kalender-, Reminder- und Importdaten an. Unique-Dubletten oder kollidierende Indexdefinitionen können Readiness verhindern. Vorhandene Dokumente können nach TTL-Indexanlage automatisch auslaufen. Community-Settings werden beim Start gelesen. Voice-Lobby wird per Upsert angelegt, wenn sie fehlt. Jugendwort wird bei Bedarf angelegt und bei abgelaufener Frist auf finalisiert gesetzt, auch beim ersten Start. Kein globaler XP-Reset und keine Löschung aller Legacy-Felder beim Start.

**Hintergrundprozesse unmittelbar danach.** Offene XP-Notices können in Nachrichten und Benachrichtigungen geschrieben und aus dem Nutzerzustand entfernt werden. Dabei kann die Chatbegrenzung alte Nachrichten löschen. Fällige Erinnerungen werden verarbeitet und markiert. Spätere Online-/Voice-Aktivität löst deduplizierte XP-Buchungen aus. Alte Passwörter und Raw-Tokens werden erst auf dem Anmeldepfad bearbeitet. Darum muss das freigegebene Backup vor dem ersten produktiven 2.0-Start liegen. [Bootstrap und Timer](../server.js) · [Altbestand](database-legacy.md)

## 7. XP, Jugendwort und Rückfall

**XP.** Dry-Run, SHA-gebundener Plan über Ziel/Divo-ID/XP-Vorzustände, Anzahl, Plan-Abweichung, transaktionales Ledger und selektive Wiederherstellung sind vorhanden. Divo wird per ObjectId aus der Menge ausgeschlossen. Die nachgelagerte Vergabe muss im Wartungsfenster angehalten bleiben, einschließlich Altprozess und Admin-Eingriffen. Der Rollback verweigert Konflikte bei inzwischen geänderten XP-Feldern und erfordert gegebenenfalls geprüften selektiven Abgleich aus geschütztem Restore. Es gab keinen produktiven Dry-Run oder Reset. [XP-Runbook](release-xp-migration.md) · [Synthetische Migrationstests](../test/release-xp-migration.test.js)

**Jugendwort.** Die feste Frist ist **23. Dezember 2026, 18:00 Uhr MEZ**, entsprechend 17:00 UTC. Produktiv entscheidet MongoDBs `$$NOW`. Atomare Schreibbedingung verhindert spätere Stimmänderungen. Start, 15-Sekunden-Timer und Abruf finalisieren nach Frist. Die Ergebnisse unterstützen Gleichstand und leere Wahl. 1.0 verwendet die alte Stimmform in `users`; die alte Wahl bleibt als Archiv getrennt. Der 8c-Event läuft auf dem bisherigen Live-Code nicht an. Beim ersten 2.0-Start nach Frist schließt ein neu angelegtes Event unmittelbar und zeigt gegebenenfalls ein leeres Ergebnis. Eine Terminverschiebung müsste auch mit dem gespeicherten `closesAt` und der bereits finalisierten Event-ID umgehen. Optionen zur persönlichen Entscheidung sind ein ausreichend langes Fenster vor Frist, ein neuer separat freigegebener Eventtermin oder bewusst dokumentiertes Aussetzen. Sicherheitsfreigaben bleiben Voraussetzung. [Abstimmungscode](../lib/jugendwort.js)

**Rollback.** Der Dienst hat eine identifizierte funktionale Vorgängerrevision, doch aus API-Metadaten folgt keine Zusage, dass das alte Build-Artefakt rückspielbar oder fachlich sicher ist. V1 erkennt bcrypt, erwartet aber Klartext-Sitzungstokens und verwendet einen namensbasierten Admin sowie andere Abstimmungsdaten und World-Features. 2.0-Sitzungen müssten neu angemeldet werden. Keine alten Auth-Tokens aus Backups reaktivieren. Code, Render-Konfiguration, konsistenter DB-Restore und XP-Restore separat planen und testen. DB-Schreibfolgen bleiben bei einem Code-Rollback erhalten. Bei inkompatiblem Altpfad einen sicheren vorab geprüften 2.0-Rückfallstand bereithalten. [Roadmap und Abbruchbedingungen](release-roadmap.md)

## 8. Tatsächlicher Testlauf und Performance

| Prüfung | Ergebnis |
| --- | --- |
| Gesamte vorhandene Suite | **67 bestanden, 0 fehlgeschlagen, 0 übersprungen, 0 abgebrochen, 321,825 s**. Windows, Node 24.21.0, MongoDB 8.0.40, Playwright 1.63.0 mit installiertem Chromium Headless und axe-core. Die Suite koppelt echte Loopback-HTTP-/Socket-Verbindungen mit synthetischen Konten und getrennten Testdatenbanken. |
| Isolation und Wiederholung | Vor Start Loopback-Ziel und schreibbereiten lokalen Replica-Primary geprüft. Prozess-Produktionsvariablen entfernt. Fixtures überschreiben die App-Konfiguration unverändert. Reproduzierbar mit lokaler Loopback-Test-URI in `CUCURI_TEST_MONGO_URI`, `CUCURI_TEST_PLAYWRIGHT_PATH=playwright`, Browserpfad in `CUCURI_TEST_BROWSER_EXECUTABLE` und dem bereits vorhandenen optionalen `CUCURI_AXE_SCRIPT`. Befehl `node --test --test-reporter=tap`. |
| Syntax und Release-Offline | `node scripts/check-syntax.js` prüfte 48 JS-Dateien. `pwsh -NoProfile -File scripts/test-render-release.ps1` meldete acht bestandene Offline-Prüfungen. Kein Remote-Deploy und kein CI-Trigger. |
| Staging, Backup-Werkzeuge und XP | `localhost:3001/healthz` antwortete HTTP 200. `mongodump` und `mongorestore` waren über PATH und bekannte lokale MongoDB-Verzeichnisse nicht auffindbar. Kein externer logical Dump/Restore. Synthetischer transaktionaler XP-Reset und selektive Wiederherstellung liefen in der vorhandenen Suite. |
| Visuell und Accessibility | Neue Browserregression an 1920, 1440, 1024, 820, 390, 320 und 844 × 390 px, mit Tastatur- und Fokusprüfungen, emuliertem Touch und Reduced Motion. axe-core in Login, Chat mit Voice und Einstellungen ohne bestätigten Verstoß, mit offenen Kontrastfällen auf halbtransparenten Flächen. Die 451 Bilder sind vorhandene 8E.7-Aufnahmen, die Galerie ist lesbar. Keine neue Bilder-Serie behauptet. |
| Grenzen | Vorhanden war Chromium. Kein lokal installiertes Firefox/WebKit und keine physischen Geräte wurden für diesen Lauf identifiziert. Native Tastatur, Screenreader, Browserzoom und vollumfänglicher Kontrast bleiben offen. |

[TAP-Protokoll](<C:/Users/divo9/.codex/visualizations/2026/12/11/01a2665a-6929-79f3-8361-848e75273c04/phase9a/Regression.tap>) · [8E.7-Galerie](<C:/Users/divo9/.codex/visualizations/2026/12/11/01a2665a-6929-79f3-8361-848e75273c04/chat-8e7/Vergleich.html>)

**Lokale Last und Runtime.** 30 Clients in drei Räumen, 61,374 s, 87 angenommene und 87 regelkonform abgelehnte Anfragen, 870 erwartete Zustellungen, keine Fehlzustellungen oder Fehler. 641 ms CPU-Zeit bzw. 1,04 % eines Kerns während des Laufs. Server-RSS 119 → 89 MiB zwischen Stichproben, gezählte Socket-Bytes 740.117 empfangen und 7.134 gesendet. Beim Abbau 29 Abgänge und genau eine letzte Zustellung. Zusätzlich bestanden gemischte 10/20/30-Client-Läufe und 15 gleichzeitige Partien. Browserlauf je Breite mit einer WebSocket-Verbindung, 51 Dokument-/Ressourcenanfragen, 318.176 B JS und 118.431 B CSS, kein horizontaler Seitenüberlauf. Median `load` 146 ms lokal. Langläufer in einzelnen Viewports gemessen.

**Workload-Grenzen.** XP-Tick und ausstehende Notices alle fünf Sekunden, Sitzungsvalidierung und Jugendwort-Abschluss alle 15 Sekunden, Kalender-Reminder alle 60 Sekunden. Fälligkeit, Restart, Notifications und Persistenz wurden funktional geprüft. Dauerlast, Datenbank-Queryanzahl, reale Relay-Bandbreite und Produktivkapazität wurden nicht gemessen. 30 simulierte Clients sind keine Hosting-Zusage. Render Free teilt Quoten pro Workspace, schläft laut Anbieter nach Inaktivität ein und kann neu gestartet werden. Socket-, Session-Zwischenspeicher, Rate-Limits, Medienverbindungen und aktive Partien benötigen danach Neuaufbau. Stimmen und andere persistente Daten haben eigene MongoDB-Logik. [Render Free](https://render.com/docs/free)

## 9. Medien- und Online-Staging-Abnahme

Voice lädt ICE-Einstellungen für berechtigte Teilnehmende. Peer-Signaling prüft Mitglied und aktuellen Raum. Gruppenwechsel/Disconnect räumen Teilnehmer, Peers und Streams auf. Screen-Sharing nutzt Browser-Capture mit ausdrücklicher Auswahl und getrennte Medienpfade. Pro Raum ein Stream und maximal vier Zuschauer. Auf zwei lokalen Zuschauern wurden Videoframes, Voice parallel, Mute, Vollbild und Abbruch mit synthetischer Quelle geprüft. Browsersteuerung und Geräteunterstützung bestimmen native Bildschirmquelle und Systemaudio. Mobile Freigabe und Netzwechsel sind nicht bestätigt.

STUN allein kann in restriktiven NATs, Firewalls und Mobilfunknetzen keine zuverlässige Verbindung garantieren. TURN ist für diese Netze relevant, insbesondere bei Gruppengesprächen und je Zuschauer separat übertragener Bildschirmfreigabe. Die bestehenden Planwerte von rund 4–5 Mbit/s Upload bei vier Zuschauern sind kein Messergebnis. Externe ICE-/TURN-Konfiguration und ein mögliches Datenschutz- und Quotenlimit fehlen. [Medienbetrieb](release-2.0.0.md#bildschirmfreigabe-im-betrieb) · [Konkrete Geräte- und Netzmatrix](release-roadmap.md#9c--github-ci-und-geschütztes-online-staging)

Geschütztes Online-Staging ist noch nicht nachgewiesen. Es braucht einen von Produktion getrennten HTTPS-Zugangsschutz auch für Socket.IO, synthetische DB, eigenes Dienstkonto, geschlossene Registrierung und getrennte Origins. Ein Render-Free-Dienst ist grundsätzlich als Testdienst denkbar. Verbleibende Quota und ein geeigneter kostenfreier Zugangsschutz wurden nicht bestätigt. Reservierung eines privaten Dienstes, Atlas-Bereitstellung oder TURN-Vertrag erfordern eine eigene Freigabe. [Online-Staging und Abbruchkriterien](release-roadmap.md#9c--github-ci-und-geschütztes-online-staging)

## 10. Datenschutzprüfung

| Zugriff / Lebenszyklus | Befund und erforderliche Entscheidung |
| --- | --- |
| Gäste | Anonymisierte Chat-Aktivitätsfenster, kein Nachrichteninhalt und keine identifizierenden Kontodaten. Öffentliche Rechtsseiten und Standalone-Minispiel. Zugriff auf eigentliche Klassenfunktionen setzt Konto voraus. |
| Mitglieder | Profilfelder und Anwesenheit anderer Mitglieder, gemeinsame Chats und autorisierte Medien, eigene Benachrichtigungen/Privattermine/Stimme und berechtigte Spielansichten. Namen, Chat und freigegebene Medien können personenbezogen sein. Geschlossene oder einladungsbasierte Registrierung ist für den Klassenzweck angemessen. |
| Administration | Nutzer- und Moderationsdaten, Meldungen, Kalenderfreigaben, Events, administrative Auditdaten. Vor Jugendwortende keine Zwischenzahlen. Private Kalenderinhalte durch getrennte Pfade abschirmen. Berechtigung und Alltagstätigkeit durch die zuständige erwachsene Person klären. |
| Verarbeitung und Aufbewahrung | Benutzername, Passwortfeld, Session-Hash, Profil, Chat, XP, Stimmen, Meldungen, Sperren, Kalender und Settings in DB. Notification-TTL 30 Tage, Admin-Audit 90 Tage, Reminder mit Ablaufdatum. Chat begrenzt über Historienmenge bei bestimmten Schreibpfaden. Informiert werden muss auch über Altbestand, Exporte, Retention der Reports, Relay-Provider und direkte IP-Sichtbarkeit unter Peers. Kein aktives Audio-/Video-Recording im Kandidaten. |
| Löschung | Admin-Kontolöschung löscht Konto und assoziierte Chat-/Inbox-/private Kalenderdaten und entfernt Autorenbindung an bestätigten Terminen. Mehrere Aufräumpfade laufen getrennt. Alt-/Eventstimmen, Reports, Auditdaten und externe Sicherungen verlangen eine gesonderte Beurteilung und ggf. Löschstrategie. Rechteanfragen und Identitätsprüfung durch verantwortliche Stelle organisieren. |
| Rechtsseiten und Vorfall | Vorhanden, aber Verantwortlichkeit, Stand der Registrierung, reale Dienstleister, Aufbewahrung, Kontakt-/Löschprozess und Vorfallkommunikation vor Veröffentlichung aktualisieren. Projektleitung mit verantwortlicher erwachsener Person und ggfs. Schule über Zweck, Hosting und Freigabe entscheiden lassen. Rechtsseiten allein belegen keine Rechtskonformität. |

[Datenschutzseite](../public/datenschutz.html) · [Vorfallplan](mongodb-access-recovery-plan.md#2-offenlegung-eindämmen-und-zugangsdaten-rotieren)

## 11. Dokumentationsabgleich und Reichweite

| Dokument | Befund und Korrektur für spätere Freigabe |
| --- | --- |
| `RELEASE_NOTES.md`, `CHANGELOG.md` | Versionsnummer, Feature-Bestand, leerer Katalog und Recorder-Entfall stimmen mit dem Arbeitsbaum überein. CI-Erwähnung als „lokal vorbereitet“ kennzeichnen, XP-Reset und 8c-Verfügbarkeit als betriebliche Schritte mit Datum und Freigabe. Erhaltene Legacy-Daten nicht als unbegrenzte Aufbewahrung zusichern. |
| `docs/release-2.0.0.md`, `docs/render-setup.md` | Phase-8A-Angabe „Auto-Deploy aktiv“ ist historisch. Live am Auditdatum off/no. Build, Start, Healthcheck und Runtime-Differenzen im Runbook aktualisieren. Die native Tab-Aufnahme aus Phase 8C ist ein historischer manueller Test und kein aktueller Lauf. Code-/Konfigurations-/DB-/XP-Rückfall und Abbruchregeln vervollständigen. |
| `docs/release-xp-migration.md` | Zielschutz und selektiver Restore entsprechen dem Skript. Vor Produktion tatsächlichen Backup-Tarif, Werkzeugversion, Verschlüsselung, Schreibstopp, Divo-ID, Verantwortlichkeit und Rollback-Fenster nachtragen. |
| `docs/global-polishing.md`, `docs/community-multiplayer.md`, `docs/games-hub.md`, `docs/soundboard.md` | 67 frühere Tests und 451 Bilder für 8E.7 bestätigt. 41 Syntaxdateien aus 8D und 65 Tests aus 8E.6 sind historische Zahlen. 9A zählt 48 Dateien und 67 Tests. Entfernte Sounddateien und Generator in der Tabelle sind historische Pfade. Voice-Dokumentation auf die konkret geprüfte lokale Medienquelle und offene TURN-Matrix beziehen. |
| `docs/klassenkalender.md` | JSON-Importpfad und lokale Funktionsweise vorhanden. Keine automatische Schulsystem-Verbindung. Vor einem öffentlichen Push fachlich prüfen, ob der Terminbeispieldatensatz in dieser Form veröffentlicht werden darf. |
| `README.md` | Browsertest verweist auf `playwright-core`, der Workflow und Audit verwenden das direkt deklarierte `playwright`. Zielversion und Windows-Staging klar angeben. |

Der Audit nutzte lokale Codeprüfung, vorhandene synthetische Tests und autorisierte lesende GitHub-/Render-Metadaten. Atlas-Tarif, tatsächliche Live-Node-Version, Datenbankrollen, Datenmengen, Rotations-/Incidentnachweise, produktiver Backup/Rollback, physische Geräte und externe TURN-Relays sind offene Freigabeprüfungen. [Priorisierte Abnahme](release-blockers.md) · [Reihenfolge und Freigaben](release-roadmap.md)

## 12. Folgestand 9B.1

Abschnitte 1 bis 11 dokumentieren die Beobachtungen aus 9A. 9B.1 arbeitet ausschließlich lokal. Die API-Zustände aus 9A wurden für diesen Folgestand nicht erneut abgefragt. Produktive Freigabe bleibt NO-GO.

- Ohne gespeicherten gültigen Modus ist die Registrierung geschlossen. Der Loopback-Launcher erlaubt für die lokale Abnahme ausdrücklich den bisherigen offenen Fallback. Render verlangt Mongo-Konfiguration, gültige Admin-ID und mindestens eine exakte HTTPS-Origin. Der Start prüft dabei keine tatsächlichen produktiven Rollen. Das Render-Offline-Runbook prüft Deployment-Plan, Branch, Free-Tarif, Healthcheck und SHA ohne Netzwerk.
- Die Kontolöschung läuft über eine MongoDB-Transaktion. Abhängige aktive Datensätze werden entfernt oder anonymisiert. Eine erzwungene DB-Validierungsablehnung bestätigt, dass Teiländerungen zurückgerollt werden. Der sichere Wiederanlauf nutzt das synthetische V1-/V2-BSON-Rehearsal. Sichere Aufbewahrung und Behandlung historischer Kopien bleiben eine zustimmungspflichtige Betreiberaufgabe. [Löschung, Altbestand und Wiederherstellung](local-release-hardening.md#registrierung-und-datenschutz)
- Neue gehostete Tokens sind an den Prozess gebunden. Der simulierte Widerrufsschreibfehler, die Abmeldung eines anderen Tabs, ein erneuter Login und die Sperre alter Tokens nach Restart stehen in der Regression. Die frühere 9A-Aussage zur rein prozessgebundenen Rückfalllücke trifft auf das gehostete Profil mit dieser neuen Neustartsperre nicht mehr zu. Bcrypt-Lazy-Migration bleibt für lesbare synthetische Altbestände geprüft.
- Die Zielversion 22.24.x steht jetzt in Manifest und Lockfile. Im CI-/Render-Ziel bleibt 22.24.0 festgelegt. CI führt die Dateiprüfung, Browserregression und den längeren Lasttest aus, sobald sie auf GitHub für einen autorisierten Kandidaten läuft. Der lokale Secret-Scan meldet ausschließlich Regel und Pfad. Branches und Remote-Status blieben in 9B.1 unverändert.
- Der Login-Platzhalter wurde in Chromium auf dem tatsächlich gerenderten Hintergrund bei 320, 844 und 1440 px geprüft. Der berechnete Stichprobenwert stieg von rund 4,60:1 auf 6,65:1. Die Vorher-Rechnung nutzt die frühere Deckkraft auf dem gleichen gemessenen Hintergrund. Das ersetzt keine Abnahme weiterer Zustände, Screenreader, nativer Bedienung oder physischer Geräte. Das dekorative Schließzeichen der Einstellungen wird vom zugänglichen Namen getrennt.
- Der alte unsichere V1-Rücksprung bleibt als Produktionsstrategie gesperrt. Vorbereitet ist ein geprüfter 2.0-Rückfallstand mit erneutem Login und getrenntem gesichertem Restore. Geschütztes Online-Staging und externe TURN-Medienpfade bleiben vorbereitete, noch freizugebende Zielprüfungen. [Render- und Staging-Checklisten](local-release-hardening.md#render-checkliste-zur-späteren-freigabe)

### Zusätzliche lokale Nachweise

| Prüfung | Ergebnis |
| --- | --- |
| Regression unter Node 24.21.0 | 71 Tests bestanden, davon 67 bisherige und vier neue. 0 Fehler, 0 übersprungen in 313,642 s. |
| Build unter Node 22.24.0 | `npm ci --offline --omit=dev` aus bestehendem Cache im getrennten Temp-Projekt, 108 installierte Pakete und sechs erfolgreich geladene Produktionsmodule. npm meldete einen Hinweis auf das nicht freigegebene Installskript von bcrypt, das vorhandene native Modul ließ sich laden. |
| Offline-Prüfungen | 51 JavaScript-Dateien und neun Render-Skriptprüfungen. Der zusätzliche Check vergleicht Blueprint, Workflow, Dienstname und Paketvorgaben. Kein Secret-Prüftreffer im aktuellen Kandidaten. |
| Fehler und Wiederanlauf | Zusätzliche synthetische Startprobe unter Node 22.24.0. Bei absichtlich fehlerhafter Initialisierung HTTP 503, nach Retry HTTP 200 und je genau ein Standard-Voice-Raum und ein Jugendwort-Event. |
| Erster Node-22-Lauf unter paralleler Last | 70 von 71 bestanden. Der vorhandene Readiness-Test wartete vergeblich auf die Portmeldung innerhalb seines 5-Sekunden-Fensters. Derselbe Test bestand danach isoliert mit beiden anderen Readiness-Prüfungen. CI führt die Testdateien jetzt seriell aus. Timeouts und Assertions der bestehenden Tests bleiben bestehen. |
| Endabnahme unter Node 22.24.0 | **72 von 72 bestanden**, 0 fehlgeschlagen, 0 übersprungen, 0 abgebrochen, in 576,091 s. Enthält die ursprünglichen 67 Tests, vier gezielte Regressionen und den langen Lasttest. Die endgültige Variante der Kontolöschung mit pro Abstimmung zufällig getrennter Referenz bestand zusätzlich im gezielten Node-22-Nachtest. |

Die korrigierte erste gemischte Messung lief **300,128 s** mit 30 gleichzeitig gehaltenen synthetischen Konten, zehn Reconnects, 30 Konten mit erfassten XP, sechs zugestellten Kalendererinnerungen sowie kontrolliert vorgespulter Zeit für die Bereinigung einer inaktiven Lobby. 520 gemessene Aktionen einschließlich Reconnects, 0 Fehler. p95 Voice-Signaling 3,3 ms, Spiel 22,5 ms, Kalender 51,5 ms, Inbox 51,3 ms, Chat 154,5 ms und Reconnect 63,7 ms. Erfasst wurden 1.914 relevante DB-Kommandos, 6.636.579 empfangene und 37.002 gesendete Socket-Payload-Bytes. Der Anwendungsprozess verbrauchte 2.391 ms CPU-Zeit, RSS 121 MiB vor Start, 101 MiB am Ende und 104 MiB nach Trennung. Diese Werte betreffen Node 24 und diese lokale Synthetik. Im ursprünglichen Lastversuch waren fünf Spielaktionen durch den fehlenden expliziten Host-Start im Testaufbau abgelehnt worden. Der korrigierte Aufbau startet die Partie und spielt Revanchen. [Lasttest-Protokoll](<C:/Users/divo9/.codex/visualizations/2026/12/11/01a2665a-6929-79f3-8361-848e75273c04/phase9b1/Lasttest-Abnahme.tap>)

Unter der Zielversion Node 22.24.0 lief dieselbe gemischte Probe **301,232 s**. 525 gemessene Aktionen, 30 Clients, zehn Reconnects, XP bei allen 30 Konten, sechs Kalendererinnerungen, bereinigte inaktive Lobby und **0 Fehler**. Die p95-Latenzen betrugen für Voice-Signaling 3,2 ms, Spiel 12,3 ms, Kalender 16,6 ms, Inbox 17,5 ms, Chat 35,0 ms und Reconnect 32,2 ms. Der Treiber meldete 1.930 DB-Kommandos. Socket-Payload summierte sich auf 6.646.363 empfangene und 37.356 gesendete Bytes. Die Messung erfasste 3.047 ms CPU-Zeit des Anwendungsprozesses, 108 MiB RSS vor Last und 87 MiB am Ende sowie nach Trennung. Live-Medien und Produktionskapazität sind eigenständige Prüfungen. [Node-22-TAP](<C:/Users/divo9/.codex/visualizations/2026/12/11/01a2665a-6929-79f3-8361-848e75273c04/phase9b1/Abnahme-Node22.tap>)

### Dateiumfang

| Bereich | In 9B.1 bearbeitet |
| --- | --- |
| Backend | `server.js`, `lib/account-erasure.js`, `lib/community-controls.js`, `lib/session-security.js`, `lib/class-calendar.js`, `lib/notifications.js` |
| Browser | `public/index.html`, `public/script.js`, `public/colors.css`, `public/datenschutz.html` |
| Build und QA | `package.json`, `package-lock.json`, `render.yaml`, `.gitignore`, `.github/workflows/verify.yml`, `scripts/test-render-release.ps1`, `scripts/local-staging.cjs`, `scripts/local-bson-rehearsal.cjs`, `scripts/check-release-secrets.cjs`, `test/community.test.js`, `test/readiness.test.js` |
| Betrieb | `README.md`, `docs/local-release-hardening.md`, `docs/online-staging.nginx.conf.example`, `docs/guest-mode.md`, `docs/render-setup.md`, `docs/release-2.0.0.md` sowie Audit, Readiness-Matrix, Blockerregister und Roadmap |

Das Dateimanifest erfasst Kandidatenpfade mit Arbeitsbaumstatus, Datei-Hash und den geplanten Löschungen. Ignorierte lokale Installationen, Testdaten und Protokolle sind außerhalb des Kandidaten. Der arbeitsbaumgebundene Nachweis ersetzt keinen Commit-SHA. [Release-Dateimanifest](<C:/Users/divo9/.codex/visualizations/2026/12/11/01a2665a-6929-79f3-8361-848e75273c04/phase9b1/Release-Dateimanifest.json>)
