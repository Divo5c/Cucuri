# Cucuri 2.0.0 · Geschütztes Online-Staging und Produktionsstart

Stand 19. Dezember 2026. **Lokale Vorbereitung. Produktionsrelease NO-GO.** Die bestehende lokale Vorschau auf Port 3001 und die synthetische Atlas-Vorschau auf Port 3002 sind separate Dienste.

## Architektur und Zugriffsgrenzen

| Bereich | Staging | Frische Produktion |
| --- | --- | --- |
| Dienst | Neuer Render-Webdienst `cucuri-20-staging` in Frankfurt, Free, Auto-Deploy aus | Bestehender Render-Dienst bleibt bis zur gesonderten Freigabe unverändert |
| Datenbank | Neuer leerer Namespace `cucuri_online_staging`, eigenes Konto `cucuri_staging_app` | Neuer, leerer Namespace `cucuri` auf einem eigenständig geprüften Ziel, eigenes Konto `cucuri_prod` |
| MongoDB-Rolle | Ausschließlich `readWrite` auf dem Staging-Namespace | Ausschließlich `readWrite` auf dem Produktions-Namespace |
| Admin | Synthetisches Konto `StagingAdmin`, ID aus dem Staging-Bootstrap | Divo, ID aus dem Produktions-Bootstrap |
| Registrierung | Initial geschlossen, Modus `approval` nur für synthetische Abnahme öffnen | Initial geschlossen, nach Freigabe Modus `approval` |
| Daten | Nur eindeutig synthetische Einträge | Neue Konten, Chat, Sitzungen, Abstimmung und XP ab Level 1 |

`render.staging.yaml` enthält den getrennten Blueprint. Der Dienst nutzt Node.js 22.24.0, `npm ci --omit=dev`, `npm start`, HTTPS und einen expliziten `CORS_ORIGIN`. Vor Login, statischen Dateien, REST und Engine.IO liegt der serverseitige Staging-Schutz. Seine Passwortprüfung ist ratenbegrenzt und setzt nach Erfolg ein signiertes `Secure`-, `HttpOnly`-, `SameSite=Strict`-Cookie. Das Cookie läuft nach acht Stunden ab und verliert beim Prozesswechsel seine Gültigkeit. Ein darüber aufgebauter Socket wird bei Ablauf getrennt. Cucuri-Sitzungen und Mitgliederrechte werden anschließend wie üblich geprüft. Öffentlich bleibt der Bereitschaftscheck `GET /healthz` mit HTTP 503 bzw. 200.

Render Free kann nach Inaktivität schlafen. Im Workspace unter **Billing** die verbleibenden Instanzstunden, Pipeline-Minuten und das Datentransfer-Kontingent prüfen. Der vorhandene Dienst nutzt denselben Tarif. Ein erschöpftes gemeinsames Kontingent kann bestehende Dienste treffen. Ausgehende CIDR-Bereiche werden je Region geteilt. Nur die für den konkreten Dienst in **Connect → Outbound** ausgewiesenen Bereiche autorisieren, den Datenbankbenutzer auf seinen Namespace begrenzen und Ablauf oder Widerruf festhalten. Falls die IP-Freigabe nicht vertretbar ist oder das kostenlose Kontingent fehlt, Einrichtung anhalten. [Render Free](https://render.com/docs/free) · [Ausgehende IP-Adressen](https://render.com/docs/outbound-ip-addresses) · [Render Health Checks](https://render.com/docs/health-checks)

## Phase 9B.4 und manuelle Einrichtung

- Der bestehende Render-Dienst wurde lesend geprüft. Er verwendet `production`, Frankfurt, Free und Auto-Deploy `off`. Die neuen GitHub-Prüfungen laufen beim Push auf `codex/cucuri-2.0-review`. Der bestehende Dienst bleibt auf seiner bisherigen Branch.
- Private Betreiberangaben und der tatsächliche Schulkalender liegen außerhalb des Release-Manifests. Die Rechtsseiten enthalten Hinweise für die Testumgebung. Vor Produktion sind die freigegebenen verantwortlichen Angaben einzutragen. Importregressionen verwenden ausschließlich das synthetische [Kalenderfixture](../test/fixtures/school-calendar.synthetic.json).
- Die offizielle 8c-Veröffentlichung ist im Online-Staging auch für den Testadmin gesperrt. Der lokale Test steuert Start, Ende und Neustart mit einer Testuhr. Online bleibt die offizielle 8c-Ansicht im Wartezustand. Für einen separat gekennzeichneten Online-Test kann ein **zukünftiger synthetischer Abstimmungsentwurf** mit kurzem Terminfenster veröffentlicht werden.

1. Im **neuen synthetischen Atlas-Projekt** unter **Security → Database & Network Access → Database Users → Add New Database User** die Passwortauthentifizierung wählen. `cucuri_staging_app` anlegen und nur `readWrite` auf `cucuri_online_staging` zuweisen. Den Zugriff auf den vorgesehenen Cluster begrenzen. Den Namespace leer lassen. Der Bootstrap legt die ersten Collections an. Die bisherige Datenbank und deren Benutzer bleiben getrennt. [Atlas-Datenbankbenutzer](https://www.mongodb.com/docs/atlas/security-add-mongodb-users/)
2. Unter **IP Access List** für den Bootstrap nur die eigene aktuelle IP zeitlich begrenzt hinzufügen. Später ausschließlich die konkreten Render-CIDRs des neuen Dienstes ergänzen. Keine globale Regel hinzufügen. Die Atlas-SRV-URI mit `/cucuri_online_staging` in der geschützten Bootstrap-Datei außerhalb von Git hinterlegen. Keine Werte in den Chat übernehmen. [Atlas-Netzliste](https://www.mongodb.com/docs/atlas/security/ip-access-list/)
3. Nach bestätigtem Gratis-Kontingent und grünem CI-SHA in Render einen eigenen **Web Service** mit dem vorhandenen GitHub-Repository und Review-Branch einrichten. Name `cucuri-20-staging`, Region **Frankfurt**, Typ **Free**, Runtime **Node**, Build `npm ci --omit=dev`, Start `npm start`, Health `/healthz`, Auto-Deploy **Off**. Keine zusätzlichen kostenpflichtigen Ressourcen auswählen. Die tatsächliche HTTPS-Origin des neuen Dienstes für `CORS_ORIGIN` verwenden. [Render Web Service](https://render.com/docs/your-first-deploy)
4. `NODE_VERSION=22.24.0` und `CUCURI_HOST_PROFILE=staging` setzen. `MONGO_URI`, den separat überprüften `CUCURI_ATLAS_HOST`, `CUCURI_ADMIN_USER_ID` aus dem Staging-Bootstrap sowie ein einzigartiges `CUCURI_STAGING_GATE_PASSWORD` mit mindestens 24 Zeichen im Render-Dashboard hinterlegen. Nach dem Eintragen und der regionalen IP-Freigabe den verifizierten Review-SHA manuell bereitstellen. Die Staging-Adresse anhand des Render-Dashboards bestätigen.

## Einrichtung nach Freigabe

1. Review-Branch `codex/cucuri-2.0-review` und Branch-Basis prüfen. Den Kandidaten erst nach Freigabe committen und pushen. PR gegen die vereinbarte Zielbranch öffnen. Die Schutzregeln verlangen Review und den erfolgreichen Job `verify` für den exakten SHA. Bei Fehlern oder übersprungenen Tests blockieren Merge und Deploy bis zur Korrektur und erneuten Abnahme.
2. Separates synthetisches Atlas-Ziel festlegen. Der bereits von Phase 9B.2 genutzte Namespace `cucuri` enthält Testdaten und ist als Produktivziel ungeeignet. Den Staging-Namespace und den beschriebenen Benutzer erstellen. Den erwarteten SRV-Host unabhängig von der URI im Atlas-Inventar nachsehen. Keine globale Atlas-IP-Freigabe anlegen. Zeitlich begrenzten administrativen Bootstrap-Zugang anschließend widerrufen oder entfernen.
3. Einen getrennten Render-Webdienst auf Free vorbereiten und die Werte aus `render.staging.yaml` übernehmen. Vor dem ersten Deploy den Branch, Auto-Deploy aus, das freie Kontingent und die Netzgrenzen bestätigen. `MONGO_URI`, `CUCURI_ATLAS_HOST`, `CUCURI_ADMIN_USER_ID`, exakte HTTPS-Origin (`CORS_ORIGIN`) und ein zufälliges Staging-Zugangspasswort mit mindestens 24 Zeichen im Render-Secret-Store setzen. Render stellt `PORT` bereit. Keine Werte ins Repository kopieren.
4. Bootstrap wie unten mit dem Profil `staging` ausführen und die erzeugte ID dem Staging-Dienst übergeben. Den geprüften Commit-SHA manuell bereitstellen. Health, Staging-Login, REST und WebSocket vor sowie nach Freigabe prüfen. Cold Start, Logs, Serverneustart und den einzigen vorgesehenen App-Prozess verifizieren.
5. Externe Testmatrix mit synthetischen Konten ausführen. Für TURN einen bereits zugelassenen Relay verwenden, sofern verfügbar. `CUCURI_TURN_URLS` und `CUCURI_TURN_SECRET` nur gemeinsam setzen. Relay-Nutzung über ICE-Statistiken bestätigen. Der bestehende Produktionsdienst bleibt unverändert. [Render Deploys](https://render.com/docs/deploys)

## Bootstrap und Freigabe des Produktionsstarts

1. Neues Zielinventar und leeren Namespace separat gegen Atlas prüfen. Zugriffsrolle und Netzliste freigeben. Solange Zugangsdaten des Altsystems ungeklärt sind, bleibt der öffentliche Release gesperrt. Die alte Datenbank bleibt erhalten. Der 9B.2-Testbestand bleibt im Testziel.
2. Vor dem App-Start eine zugriffsgeschützte absolute Datei außerhalb des Repositories anlegen. Nur die ausführende Person erhält Leserechte. Die Konfigurationsschlüssel lauten `CUCURI_BOOTSTRAP_URI`, `CUCURI_BOOTSTRAP_HOST`, `CUCURI_BOOTSTRAP_PROFILE` und `CUCURI_BOOTSTRAP_PASSWORD`. Die MongoDB-SRV-URI muss den vorgesehenen Datenbanknamen explizit enthalten. `CUCURI_BOOTSTRAP_HOST` wird separat aus dem Atlas-Inventar übertragen. Das Profil ist `production` oder `staging`. Ein unabhängiges starkes Kontopasswort mit mindestens 16 Zeichen setzen. Keine produktiven Werte in Tests verwenden.
3. Nur nach Freigabe `node scripts/bootstrap-fresh-start.cjs "<absoluter-geschützter-Dateipfad>" --confirmed-atlas-bootstrap` einmal ausführen. Der Bootstrap prüft SRV, Benutzer, Datenbank, TLS, minimale Rolle und schreibbereites Replica Set. Er verweigert vorhandene Collections. Eine Transaktion legt Konto, geschlossene Registrierung und die einmalige Markierung an. Die ausgegebene Konto-ID im Secret-Store als `CUCURI_ADMIN_USER_ID` hinterlegen und unabhängig mit Ziel und Bootstrap-Profil abgleichen. Geschützte Bootstrap-Datei anschließend nach dem üblichen Secret-Verfahren aus dem Zugriff nehmen. Das Skript hat einen separaten `--local-test`-Modus für leere Loopback-Datenbanken mit Präfix `cucuri_test_`.
4. Den geprüften SHA mit dem Profil `production` und den passenden Datenbankvariablen bereitstellen. Der Dienst startet erst mit passender Marker-ID. Danach richtet er Collections, Unique-, TTL- und Suchindizes ein und initialisiert App-Einstellungen. Stichproben auf einzelne Admin-ID, geschlossene Registrierung, Level 1 und leere fachliche Bestände durchführen. Das feste 7c-Archiv bleibt Bestandteil der App.
5. Nach Freigabe in **System → Registrierung** den Modus **Manuelle Freigabe** wählen. Anfragen im **Benutzer**-Bereich prüfen und einzeln bestätigen. Ein wartendes Konto erhält keine Sitzung. Die Zustimmung einer verantwortlichen erwachsenen Person, Klassenprüfung, Aufbewahrung, Löschabläufe und Rechtsseiten vor dem Echtbetrieb abnehmen.
6. Nur nach ausdrücklicher Veröffentlichungsfreigabe in **Jugendwort** einmal **Abstimmung starten** bestätigen. MongoDB speichert `opensAt` und `closesAt` atomar mit sieben Tagen Abstand. Ein Prozesswechsel ändert diese Daten nicht. Der Admin kontrolliert beide Zeitwerte. Die eigene Auswahl ist bis zum Ablauf änderbar.
7. Geprüfte Backup- und Restore-Probe mit isoliertem Ziel und freigegebenem Vorgehen durchführen. Auf Free bei gestoppten Schreibvorgängen einen logischen Export mit `mongodump` und einen Restore mit `mongorestore` einplanen. Free unterstützt dabei weder `--oplog` noch `--oplogReplay`. Das Archiv verschlüsselt ablegen und Zugriff, Prüfsummen sowie Aufbewahrungsfrist protokollieren. Die App-Rolle bleibt auf `readWrite` beschränkt. Vor Rückfall Registrierung schließen und Schreibzugriffe stoppen. Erst nach geprüfter Schema-Kompatibilität auf einen früher freigegebenen 2.0-SHA zurückspringen. Andernfalls Wartung fortsetzen oder nach Freigabe ein geprüftes Restore verwenden. Den alten V1-Dienst und dessen Zugangsdaten getrennt behandeln. [Atlas Free-Grenzen](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/) · [Lokale BSON-Probe](local-release-hardening.md#lokale-bson-probe-und-sicherer-rückfall)

## Lokale Nachweise

- Die vollständige Regression unter Node.js 22.24.0 mit Loopback-Replica-Set und Chromium bestand mit **74 von 74 Tests**, ohne Fehler oder übersprungene Tests. Der gemischte Lasttest lief 302,7 Sekunden mit 30 synthetischen Clients, zehn Reconnects und null Fehlern.
- Der tatsächliche Bootstrap-CLI legte im Loopback-Replica-Set ausschließlich den synthetischen `StagingAdmin` an. Das Produktionsprofil akzeptierte diese ID nicht. Die Wiederholung brach ab und die Registrierung blieb geschlossen.
- Die laufende Anwendung im Render-Staging-Profil lieferte `/healthz` nach Initialisierung, schützte Seite und REST und erstellte die benötigten Indizes. Ein Testadapter leitete die Datenbankverbindung dafür ausschließlich auf Loopback. Die Socket-Regression prüfte zusätzlich Engine.IO-Polling und echte WebSocket-Upgrades mit und ohne Staging-Cookie.
- Im isolierten Chromium-Lauf wurden alle acht Admin-Kategorien mit einer frisch erzeugten Divo-Test-ID bei sieben Bildschirmbreiten zwischen 320 und 1920 Pixeln geöffnet. Ebenfalls geprüft wurden der unpublizierte Abstimmungsstatus, der Bestätigungsdialog sowie ein lesbarer Entwurfstitel.
- Node 22.24.0 installierte die Produktionsabhängigkeiten aus dem lokalen Lockfile und npm-Cache. Alle sechs direkten Produktionsmodule ließen sich laden.
- Der gezielte Nachlauf bestand mit fünf von fünf Tests. 59 JavaScript-Dateien wurden syntaktisch geprüft, das Release-Manifest umfasst 153 Dateien und der Secret-Scan meldete null Treffer. Neun lokale Render-Prüfungen bestanden. GitHub Actions, der Registry-Audit und ein tatsächlicher Render-Deploy stehen aus.

## Externe Abnahmematrix

| Ziel | Durchzuführende Abnahme | Status |
| --- | --- | --- |
| Windows Chrome | Alle Fachabläufe, Medien, Fenster/Tab/Bildschirm, Desktop und schmale Ansicht | Offen, lokales Playwright-Chromium separat geprüft |
| Windows Edge | Gleiche Abnahme einschließlich nativer Freigabe und Systemaudio | Offen |
| Firefox | Vollständige Fachabläufe, Voice, Bildschirmfreigabe und Browsergrenzen | Offen |
| Physisches Android | Fachabläufe, Touch und Layout, Sperrbildschirm, Wiedereinstieg, Voice und Stream-Wiedergabe | Offen |
| iPhone/Safari | Gleiche mobile Abnahme einschließlich nativer Mediengrenzen und iOS-Berechtigungen | Offen, Geräteverfügbarkeit ungeklärt |
| Zwei getrennte Netze | Reconnect, UDP/TCP/TLS nach Relay-Konfiguration, Relay-only, Bild und Voice gleichzeitig, Netzwechsel | Offen, kein externer TURN-Nachweis |

Auf jeder Zeile Registrierung → Freigabe → Login → Logout prüfen, Gastmodus, Chat und Suche, Benachrichtigungen, Kalender, Tic-Tac-Toe, Vier gewinnt, Schiffe versenken, Schach, Zeichnen & Raten, Voice, Bildschirmfreigabe sofern unterstützt, das leere Soundboard, Admin Center, Kontolöschung, Reconnect und responsive Bedienung abnehmen. Bei Fehlern Umgebung, getesteten SHA, Browser, Schritte und Status ohne Secrets oder personenbezogene Daten festhalten.

### Persönliche Abnahme nach Bereitstellung

- [ ] Adresse im privaten Browserfenster öffnen. Die Staging-Sperre muss vor Login und Gastmodus erscheinen. `/healthz` antwortet öffentlich ausschließlich mit Bereitschaft.
- [ ] Mit einem Testkonto die manuelle Registrierung, erste abgelehnte Anmeldung, Freigabe, Login, Logout und Kontolöschung nachvollziehen. Danach als Gast nur die anonymisierte Vorschau prüfen.
- [ ] Je einen synthetischen Beitrag, Suchtreffer, Levelstand und Termin nach Neustart kontrollieren. Benachrichtigungen, alle fünf Spiele, Admin Center und leeres Soundboard öffnen.
- [ ] Windows Chrome, Edge und Firefox testen. Für Android und iPhone/Safari zusätzlich Touch, schmale Ansichten, Rotation sowie Wiedereinstieg nach Hintergrundbetrieb prüfen.
- [ ] Zwei Konten in verschiedenen Netzen verwenden, etwa WLAN und Mobilfunk. Mikrofonfreigabe verweigern und danach gewähren, Voice und Bildschirmfreigabe testen. Den verwendeten ICE-Kandidaten für TURN als `relay` dokumentieren und bei Netzwechsel erneut prüfen.
- [ ] Im offiziellen Jugendwort-Bereich den Wartezustand ohne Countdown prüfen. Eine zeitgesteuerte Ergebnisprobe nur mit einem ausdrücklich synthetischen Folgeevent durchführen.

## Blocker und Freigabepunkt

Offen sind der alte Atlas-Zugang und Widerruf historischer Zugangsdaten, das geregelte Verfahren zum Altbestand einschließlich Sicherung und Wiederanlauf, die Datenschutzfreigabe, der externe Nachweis und Divos tatsächliche Produktions-ID. Die [Readiness-Matrix](release-readiness-matrix.md) trennt lokale Nachweise von diesen Freigaben. Die Freigabe 9B.4 gilt für den Review-Branch und das geschützte synthetische Staging. Produktionsstart und offizieller Abstimmungsstart benötigen jeweils eine eigene Freigabe.
