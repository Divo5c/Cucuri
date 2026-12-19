# Cucuri 2.0.0 · Lokales Release-Hardening

## Registrierung und Datenschutz

Der Server fällt ohne gültigen Eintrag in `community_config` auf `closed` zurück. Ein explizit gespeicherter gültiger Modus bleibt wirksam. Vor einem öffentlichen Start muss die verantwortliche Person den tatsächlichen Modus bestätigen. Im Admin Center `Einladung` oder `Geschlossen` auswählen. Einmalcodes nur nach Prüfung der Klassenzugehörigkeit einzeln über einen geschützten Kanal ausgeben, unverbrauchte Codes bei Bedarf widerrufen und Testeinladungen auslaufen lassen beziehungsweise widerrufen. Den Anmeldepfad eines bestehenden Kontos, Gastvorschau, Ablehnung ohne Einladung, einmalige Einlösung und Moderation in der Zielumgebung prüfen. Das Test-Staging auf Loopback öffnet über den Launcher ausdrücklich nur den lokalen Fallback, sofern kein gespeicherter Modus vorliegt.

### Kontolöschung

| Bereich | Aktive Verarbeitung und Grenze |
| --- | --- |
| Konto, Profil und Sitzung | Transaktion entfernt das Benutzerobjekt mit den Profil- und Sitzungsfeldern. Nach Commit trennt der Prozess die aktiven Kontoverbindungen und entfernt flüchtige Spielteilnahme. Der Admin bestätigt sowohl unveränderliche ID als auch sichtbaren Namen. |
| Chat | Eigene Nachrichten, alte Beiträge ohne Autoren-ID und zugehörige Levelmeldungen entfallen. Reply-, Mention-, Reaktions- und Blockierverweise in anderen Dokumenten werden bereinigt. Fremde Nachrichten bleiben mit ihrem Inhalt erhalten. Fremder Freitext kann weiterhin persönliche Angaben enthalten und muss gegebenenfalls einzeln moderiert werden. |
| Inbox und Kalender | Eigene Einstellungen sowie zugestellte und vom Konto ausgelöste Inbox-Einträge entfallen. Persönliche Erinnerungen und private oder vorgeschlagene Termine werden entfernt. Bestätigte Klassentermine bleiben ohne Kontozuordnung. Importvermerke werden von der löschbaren Akteur-ID getrennt. |
| Abstimmungen | Eine aktive Stimme wird entfernt. Eine abgeschlossene Stimme verbleibt in der Endsumme mit einer neu erzeugten, vom Konto entkoppelten Referenz. Die Kandidatenliste und die Frist bleiben unverändert. Historische Stimmen im Benutzerobjekt fallen mit dem Objekt weg. |
| Moderation und Audit | Fall- und Aktionsmetadaten bleiben für den bestehenden Betriebsablauf erhalten. Betroffene Referenzen und identifizierender Freitext in den direkt zugeordneten Meldungen werden bereinigt. Der bisherige Audit-TTL bleibt wirksam. Indirekte Referenzen in anderen Freitexten gehören zur manuellen Prüfung einer Löschanfrage. |
| Altbestand und Backups | Das Kontoobjekt enthält gegebenenfalls alte World-/Economy-Felder, die mit dem Objekt gelöscht werden. Separate historische Collections, XP-Sicherungsdaten, Git-/Exportkopien und private Backups müssen im freigegebenen Inventar gesondert geprüft werden. Einen Restore vor Freischaltung gegen das Löschprotokoll der verantwortlichen Stelle abgleichen. |

Die aktuell zugeordneten Datenbankänderungen verwenden eine Replica-Set-Transaktion. Bei einem Fehler bleiben Profil und abhängige Daten erhalten und die Aktion kann wiederholt werden. Die Kontakte für Löschanfragen, Betrieb und Vorfälle sowie Zugriff, Aufbewahrung, Moderationsbeweissicherung und Behandlung gesicherter Kopien brauchen eine Entscheidung der verantwortlichen erwachsenen Person beziehungsweise der Schule. Diese Phase setzt keine neue rechtliche Aufbewahrungsfrist.

### Passwortbestände und Sitzungen

Neue Passwörter werden mit bcrypt gespeichert. Sichere vorhandene Hashes bleiben erhalten. Ein erfolgreich geprüfter Login eines Legacy-Kontos konvertiert dessen altes Klartextformat und entfernt das Alt-Token-Feld. Ein späterer Bestandslauf darf ausschließlich Hashformat-Anzahlen liefern und muss in einem freigegebenen Wartungsfenster stattfinden. Sind Altpasswörter möglicherweise offengelegt, genügt das Hashen nicht. Dann Sitzungen widerrufen und nach bestätigter Identität kontrolliert ein neues Passwort ausgeben beziehungsweise ein überprüftes Reset-Verfahren einsetzen. Altpasswörter weder ansehen noch per Nachricht verteilen. Kein Sammelreset beim App-Start.

Für Render sind Sitzungsschlüssel an den einzelnen Prozess gebunden. Nach Neustart ist eine neue Passwortanmeldung nötig. Dieser bewusste Betriebswechsel verhindert, dass ein Token nach fehlgeschlagenem Widerrufsschreibvorgang über einen Neustart hinweg wieder angenommen wird. Normaler Logout sperrt alle Tabs derselben Sitzung sofort im Prozess, versucht die DB-Persistenz erneut und meldet dem Client, ob MongoDB den Widerruf bestätigt hat. Offline löscht der Browser seinen lokalen Token. Die Serversitzung bleibt bis Ablauf, gehostetem Neustart oder einem späteren bestätigten Widerruf gültig. Bei nicht erreichbarer Datenbank werden geschützte Prüfungen abgelehnt. Der gehostete Betrieb ist für eine einzelne Instanz vorgesehen. Mehrinstanziger Betrieb erfordert einen gemeinsamen Sitzungs- und Widerrufsentwurf.

Browser-Tokens bleiben im vorhandenen Session-/Local-Storage und unter der vorhandenen CSP. Produktions-TLS, erlaubte Origins und die geschützte Admin-Cookie-Route im Ziel prüfen. Der Rollback darf alte Klartext-Tokens nicht wieder aktivieren. Lokal bleibt die bisherige Neustartpersistenz verfügbar, außer der optionale Schalter `CUCURI_EXPIRE_SESSIONS_ON_RESTART=true` ist für eine Testsimulation gesetzt.

## Lokale BSON-Probe und sicherer Rückfall

`test/community.test.js` enthält das Rehearsal „synthetisches BSON-Rehearsal“. Es erstellt drei getrennte, temporäre Datenbanken auf Loopback. Das erste Abbild enthält V1-Formen für Konto, Passwort, Alttoken, XP, Nachricht, Jugendwort und alte Welt. Es wird in eine leere Datenbank wiederhergestellt und mit dem aktuellen 2.0-Server geöffnet. Die Probe prüft Passwortupgrade, Ablehnung des Alt-Tokens, unveränderte IDs und XP, den neu initialisierten Jugendwort-Event und Chatbestand. Das zweite BSON-Abbild enthält die 2.0-Strukturen einschließlich Kalender. Es wird erneut in einer leeren Datenbank installiert. Danach prüft die Suite Readiness und die wiederhergestellten Such- und TTL-Indizes. Ein bereits belegtes Restore-Ziel wird abgelehnt. Die Testdateien werden automatisch entfernt.

Für die gezielte Wiederholung bei vorbereitetem Test-Replica-Set `node --test --test-name-pattern 'synthetisches BSON-Rehearsal' test/community.test.js` ausführen. Die Hilfsfunktionen akzeptieren nur Stammnamen mit `cucuri_test_` und eine lokale Mongo-Verbindung. Diese kleine BSON-Probe belegt weder produktive Backup-Rechte noch einen Atlas-Snapshot. Die Produktionsabläufe, Verschlüsselung, Konsistenz und Freigabe stehen im [Backup-Plan](mongodb-access-recovery-plan.md).

Die Prüfung des V1-Rücksprungs basiert auf dem alten Auth-, Admin- und Abstimmungscode und der synthetischen Wiederherstellung seiner Datenformen. Ein V1-Dienst wurde für diese Probe nicht betrieben. V1 kann das 2.0-Sitzungs- und Berechtigungsmodell nicht sicher fortsetzen. Der alternative Rückfallpunkt ist ein geprüfter 2.0-Fix-SHA oder ein 2.0-kompatibler Wiederherstellungsstand mit bestätigten Indexmetadaten und erneuter Anmeldung. Zuerst Sicherung in ein getrenntes geschütztes Ziel wiederherstellen, Daten und nachgelagerte Schreibvorgänge abgleichen, neue Zugangsdaten beibehalten, erst anschließend nach Freigabe umschalten. XP-Restore separat mit Planreferenz und Konfliktprüfung. Details im [Release-Runbook](release-2.0.0.md).

## Render-Checkliste zur späteren Freigabe

- Dienst, Repository und `production` anhand der bekannten Identität prüfen. Auto-Deploy muss im Dashboard/API weiter `off/no` sein. GitHub- und Staging-Nachweise dem vorgesehenen 40-stelligen Commit-SHA zuordnen.
- Free-Tarif und Region prüfen. Lockfile-Build `npm ci --omit=dev`, `NODE_VERSION=22.24.0`, `npm start`, Plattformport und `/healthz` vor Freigabe abgleichen. HTTP 503 bei fehlender Bereitschaft, HTTP 200 nach DB-Initialisierung. Danach zusätzlich Login, Admin, Gast- und Einladungspfad prüfen.
- `MONGO_URI` erst mit neuem autorisiertem Datenbankzugang und bestätigtem Ziel. `CUCURI_ADMIN_USER_ID` unabhängig als Konto-ID verifizieren. `CORS_ORIGIN` mit exakt freigegebenen HTTPS-Origins belegen. Render-Start endet ohne Pflichtwerte. Der WebSocket-Origin-Check erlaubt im gehosteten Betrieb keine weiteren Browser-Origins. Autorisierung bleibt auch bei Nichtbrowser-Clients erforderlich.
- Einladungs-/Closed-Modus vor Freischaltung prüfen, bestehende Konten und Gastgrenzen abnehmen. Produktionsdienst ohne lokale Staging-/Claim-Schalter betreiben.
- TURN-URLs und TURN-Secret nur als geprüftes Paar konfigurieren. STUN und TURN auf Betreiber-/Datenschutzfreigabe prüfen. Zugriff via HTTP und Socket.IO vor und hinter Proxy testen. Nach Restart erneute Anmeldung testen, inklusive altem Token und Admin-Cookie.
- Ein Konfigurationswechsel kann einen Start auslösen. Backup mit geprüftem Restore vor dem ersten 2.0-Start, Abbruchbedingungen und verfügbare Rückfallrevision vorher bestätigen. Aktuellen Status aus 9A nicht als neue Live-Abfrage behandeln.

## Geschütztes Online-Staging

Der spätere Pfad führt vom Testgerät über einen HTTPS-Zugangsproxy mit individueller Berechtigung und WS-Upgrade zum nicht direkt öffentlich erreichbaren 2.0-Dienst und einer isolierten Datenbank mit separatem Dienstkonto. Proxy-Richtlinien decken alle Seiten, APIs, `/socket.io/` einschließlich Polling und Upgrade sowie statische Dateien ab. Direkte Origin-URL von außen ablehnen. WebSocket-Cookies/Headers, CSRF-/Origin-Grenze, Weitergabe der verifizierten Client-IP und Schutz bei Ablauf der Gate-Sitzung prüfen. Frei zugängliche Render-URL ist kein Schutz. Nur einen vorhandenen und freigegebenen kostenfreien Betriebspfad oder separat genehmigte Infrastruktur verwenden.

Die [Nginx-Vorlage](online-staging.nginx.conf.example) setzt einen vorhandenen Cookie-basierten Identitäts-Gateway mit einem internen Prüfdienst voraus. So bleibt der eigene Bearer-Header der App für APIs verfügbar. Lokal sind weder Gateway noch Proxy aktiviert. Später Konfiguration und direkte Portgrenze mit `nginx -t` sowie positiven und negativen HTTP-/Socket-Tests abnehmen. Der Proxy prüft jeden HTTP-Request und WebSocket-Handshake. Ein bestehender WebSocket braucht für sofortige Gate-Sperren eine explizite Verbindungsbeendigung im vorgesehenen Betriebsmodell.

Separate HTTPS-Origin, nur Synthetik, eigenes Staging-Admin-Konto, eigene DB und eigene TURN-Identität für die späteren Medienprüfungen. Registrierung geschlossen halten, Einladungs-Test erst innerhalb des vorgeschalteten Schutzes einschalten. Auto-Deploy aus. Produktiver URI, Konten, Adressen, Schulchat und Backups gehören nicht in diese Umgebung.

| Testmatrix | Nachweis bei der späteren Abnahme |
| --- | --- |
| Windows/Chromium und Firefox, macOS/Safari, Android Chrome und iOS Safari | Login, Gast/Registrierung, Tastatur/Fokus, physische Tastatur/Touch, Querformat, Dialoge, Screenreader und Zoom. |
| HTTP und WS mit berechtigtem und gesperrtem Testgerät | Direkten Ursprung sperren, Polling/Upgrade/REST am Gate prüfen. Sitzungsaustausch, Logout, Bann, Neustart und erneuter Login. |
| Voice über WLAN und getrenntes Mobilfunk-/Testnetz | Mic-Berechtigung, Nur-Zuhören, Raumgrenzen, Abbruch und Wiederbeitritt. STUN und erzwungenes TURN je getrennt. Relay über ICE-Kandidatenstatistik messen. |
| Bildschirmfreigabe | Chrome, Firefox und Safari jeweils mit ihren unterstützten Capture-Quellen. Zwei Zuschauer, Vollbild, Ende und Netzwechsel. Mobiler Empfang separat, Systemaudio nur soweit browserseitig verfügbar. |
| Neustart und Last | Cold Start, `/healthz`, Login, geplante Reminder, XP-Idempotenz und erwartete Auflösung laufender Partien sowie Medien. Captures/Logs nur aus synthetischem Bestand. |

## CI und Wartung

Die Node-Zielversion ist 22.24.x, mit 22.24.0 in Render und GitHub Actions. Unter Windows und Linux sind `npm ci`, `npm start`, `node scripts/local-staging.cjs` und `npm test` die gemeinsamen Einstiegspunkte. Die bestehenden systemd-Komfortskripte sind Linux-spezifisch und für den gemeinsamen Workflow optional. Für vollständige Regressionen isoliertes MongoDB-Replica-Set, `CUCURI_TEST_MONGO_URI`, installiertes Playwright Chromium und `CUCURI_TEST_PLAYWRIGHT_PATH=playwright` bereitstellen. Auf Windows alternativ die installierte Chromium-Binary über `CUCURI_TEST_BROWSER_EXECUTABLE` und das vorhandene axe-Skript über `CUCURI_AXE_SCRIPT` setzen.

Die CI prüft die Kandidatendateien vor der Testausführung. `node scripts/check-release-secrets.cjs` meldet nur Dateipfad und Regel, erkennt typische Schlüssel, Credential-URIs und riskante Pfade und hat eng begrenzte synthetische Testausnahmen. Er untersucht die aktuellen tracked und nicht ignorierten neuen Dateien. Historie, generische schwache Passwörter, kodierte Werte und unbekannte Formate sind kein zugesicherter Scanumfang. GitHub-Secret-Scanning/Push-Protection und geschützte Review-Regeln später entsprechend dem autorisierten Tarif einrichten. Erforderliche Gates sind separate Kandidatenrevision, Statuscheck, Review, keine Force-Pushes auf Zielbranches, keine anonymen Ausnahmen und erneut gelesener Auto-Deploy-Status. Kein Push zur CI-Einrichtung in dieser Phase.

Vor Veröffentlichung einzelne Pfade aus dem Manifest auf Veröffentlichbarkeit prüfen. Besonders betroffen sind lokale Pfadbezüge in historischen Prüfberichten, der Schultermin-Importdatensatz, öffentlich vorgesehene Kontaktdaten der Rechtsseiten und interne Audit-Details. Lokale Rohartefakte gehören nicht in den öffentlichen Branch. Ein unauffälliger technischer Secret-Scan ersetzt diese Inhaltsprüfung nicht.

Für die optionale längere lokale Lastprobe `CUCURI_RUN_MIXED_LOAD=1` setzen und `node --test --test-name-pattern '9B.1 gemischte lokale Last' test/community.test.js` ausführen. Die Integrationstest-Fixture verlangt vorher eine isolierte Loopback-Datenbank. Lastzahlen betreffen die lokale Instanz und synthetische Clients.

Mit bereits bereitstehendem isoliertem Replica Set auf Loopback und installiertem Chromium lässt sich der CI-Testumfang einschließlich langer Last lokal wiederholen.

```powershell
$env:CUCURI_TEST_MONGO_URI = 'mongodb://127.0.0.1:41829'
$env:CUCURI_TEST_PLAYWRIGHT_PATH = 'playwright'
$env:CUCURI_RUN_MIXED_LOAD = '1'
node --test --test-concurrency=1 --test-reporter=tap
```

```bash
CUCURI_TEST_MONGO_URI=mongodb://127.0.0.1:41829 \
CUCURI_TEST_PLAYWRIGHT_PATH=playwright \
CUCURI_RUN_MIXED_LOAD=1 \
node --test --test-concurrency=1 --test-reporter=tap
```

In einer separaten Shell startet `node scripts/local-staging.cjs` die synthetische Vorschau auf Port 3001. Dieses Skript lädt die reguläre `.env` nicht und überprüft das lokale Stagingziel.

## Jugendwort und persönliche Freigabe

Der Code enthält weiterhin zehn Kandidaten und **23. Dezember 2026, 18:00 Uhr deutscher Zeit** als festes Ende. Falls die Freigabe zu spät kommt, kann die Projektleitung für ein separates Event beispielsweise sieben Tage ab bestätigter Veröffentlichung oder ein eigenes Kalenderfenster wie den 11. bis 17. Januar 2027 mit Ende um 18:00 Uhr MEZ festlegen. Weitere Optionen sind, den bestehenden Ablauf als beendet zu akzeptieren oder die Wahl auszusetzen. Beim Alternativtermin müssen Event-ID, bereits gespeicherter Friststatus, bestehende Stimmen und die Wahrung der Geheimhaltung vorab festgelegt werden. Die persönliche Abnahme von 8E.7 steht im Abnahmeprotokoll der Projektleitung aus.
