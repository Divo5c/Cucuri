# Cucuri 2.0.0 · Lokaler Atlas-Integrationstest

## Stand der Vorbereitung

Am 19. Dezember 2026 wurde außerhalb des Repositories im Windows-Benutzerprofil unter `%LOCALAPPDATA%\Cucuri\AtlasTest\atlas-test.env` eine leere Testkonfiguration angelegt. Die Dateiberechtigungen wurden für das aktuelle Windows-Konto und SYSTEM geprüft. Der Projektinhaber trägt den Cluster-Host in `CUCURI_ATLAS_TEST_HOST` und die vollständige Drivers-Verbindungszeichenfolge in `CUCURI_ATLAS_TEST_URI` ein.

Der Projektinhaber bestätigte die hinterlegte Konfiguration am 19. Dezember 2026. Connection String und Kennwörter verbleiben in den geschützten lokalen Dateien. Die Verbindung wurde ausschließlich für den separat hinterlegten neuen Cluster-Host mit dem vorgesehenen Benutzer validiert.

## Start- und Prüfgrenze

`server.js` erlaubt beim regulären lokalen Start ausschließlich Loopback-MongoDB. `scripts/local-staging.cjs` erzwingt zusätzlich eine gekennzeichnete lokale Staging-Datenbank auf Port 3001. Diese Vorschau wurde mit dem bestehenden Loopback-Replikat wieder bereitgestellt. Die Atlas-Vorschau wird ausdrücklich über `scripts/atlas-preview.cjs` gestartet und bindet ausschließlich an Loopback auf Port 3002. Der reguläre Start, das lokale 3001-Datenverzeichnis, die Repository-`.env`, der Render-Blueprint und alle XP-Migrationsskripte bleiben getrennt. Das Admin-Center auf Port 3002 verwendet einen eigenen Cookie-Namen.

## Verbindung und Datenbank

| Prüfung | Beobachtung |
| --- | --- |
| Ziel | Lokal geprüfte Übereinstimmung des separat hinterlegten SRV-Hosts. Der Treiber adressiert explizit `cucuri`, auch wenn der Drivers-String keinen Datenbankpfad enthält. |
| TLS und Benutzer | TLS zwingend mit den Standard-Zertifikatsprüfungen des Treibers. Erfolgreiche Authentifizierung als `cucuri_app`. `connectionStatus` meldete ausschließlich `readWrite` auf `cucuri`. Keine Rechteerweiterung nötig. |
| Replica Set | Schreibbarer Primary und drei gemeldete Mitglieder. Der Server meldete MongoDB **8.0.41** statt der ursprünglich angegebenen 8.0.40. Die synthetische Initialisierung, die Einladungseinlösung und die Kontolöschung verwendeten erfolgreiche Transaktionen. |
| Bestand vor Initialisierung | Null Collections in `cucuri`. Der nachfolgende Startbestand wurde mit einem Marker als synthetisch gekennzeichnet. Bei erneutem Start werden der Marker, die bekannte Collection-Menge und der synthetische Namenspräfix geprüft. |
| Schema | 13 Collections im getesteten Zustand. Geprüft wurden sechs Indizes für eindeutige Benutzernamen und Einladungshashes, Chat-Volltext, eindeutige Kalendererinnerungen sowie Ablauf von Benachrichtigungen und Auditdaten. |
| Verwaltungsangaben | Neuer Cluster `Cucuri-Cluster`, Free, AWS Frankfurt, 512 MB und inaktive automatische Backups nach Angaben des Projektinhabers. Projekt-, Tarif- und IP-Freigaben wurden über den Datenbankbenutzer nicht verwaltet oder separat überprüft. |

## Funktionsabnahme

- Die Registrierung erforderte einen einmalig einlösbaren Einladungscode. Eine Anmeldung ohne Code und die Wiedereinlösung wurden abgelehnt. Login, Token-Wiederanmeldung und persistierter Logout wurden am Testkonto geprüft.
- Ein synthetischer Chatbeitrag wurde gespeichert und erhöhte XP. Die Anwendung lieferte das Level. Ein privater Kalendertermin war für sein Konto sichtbar und für das andere Konto gesperrt.
- Eine private Tic-Tac-Toe-Lobby lieferte eine Inbox-Einladung. Beitritt, Bereitschaft, Start und ein serverseitig angenommener Zug funktionierten.
- Das 8c-Event lieferte zehn Kandidaten und den unveränderten Schlusszeitpunkt am 23. Dezember 2026 um 18:00 Uhr deutscher Zeit. Eine synthetische Stimme wurde gespeichert, ihre Wiederabfrage zeigte die eigene Auswahl. Ein Gastabruf wurde abgelehnt.
- Das Admin Center war für den synthetischen Admin zugänglich und für ein Mitglied gesperrt. Die getrennte Cookie-Kennung wurde am echten HTTP-Pfad geprüft. Nach einem Prozessneustart funktionierten Anmeldung, Chat-Suche und das Lesen von XP, Kalendertermin und Stimmzustand erneut.
- Der gezielte Löschversuch betraf nur das registrierte synthetische Mitglied. Benutzerobjekt, Chatbeitrag, private Kalenderdaten, Inbox und Stimmbezug waren anschließend entfernt. Der synthetische Testadmin und Betriebsmarker bleiben für die Vorschau bestehen. Verbrauchter Testcode, Audit- und Initialisierungsdaten können verbleiben. Es gab keine pauschale Löschung.
- Unter Node 22.24.0 bestanden sechs gezielte lokale Tests für Startschutz und 9B.1 sowie drei Nachtests für Admin-Rollen und Startschutz nach der abschließenden Cookie-Trennung. Chromium prüfte Anmeldung, Testadmin-Rang, Gaming Yellow und Seitenbreite bei 1440 und 390 px. Die Offline-Prüfung prüfte 54 JavaScript-Dateien und meldete im Release-Secret-Scan keine Treffer. Die vollständige 72er-Suite aus 9B.1 war nicht Teil dieses Verbindungsschritts.

Für Wiederholungen nimmt `scripts/test-atlas-preview.cjs` den Modus `before` oder `after`, den Pfad zur geschützten Konfiguration und den Pfad zur einmaligen synthetischen Testzustandsdatei entgegen. Zwischen den Modi wird die Anwendung neu gestartet. Vor einem neuen Lauf ist für `before` ein neuer lokaler Zustandsdateipfad zu wählen.

## Sicherheitsprüfung

Die Zugangsdaten stehen in der ACL-geschützten Datei außerhalb des Repositories. Der zusätzliche synthetische Admin erhält lokal erzeugte Zugangsdaten in `atlas-preview-login.json` im selben geschützten Ordner. Dieses Konto hat eine separate ID, einen synthetischen Namen und eine eigene Rangbezeichnung. Start- und Prüfskripte geben nur fest definierte Resultate oder Fehlerklassen aus. Der Kandidat wurde mit dem vorhandenen lokalen Secret-Scan geprüft.

Port 3001 blieb am isolierten lokalen Replikat. Port 3002 ist ausschließlich eine lokale Testvorschau. Der neue Atlas-Cluster ist bis zu einer separat geprüften Produktionsinitialisierung ausschließlich für synthetische Daten vorgesehen.

## Backup und späterer Übergang

Für ein manuelles Free-Tier-Backup eignen sich die MongoDB Database Tools. `mongodump` auf die Anwendungsdatenbank begrenzen und während des Dumps alle Anwendungsschreiber anhalten, da Free `--oplog` und `--oplogReplay` nicht unterstützt. Archiv und Werkzeugkonfiguration verschlüsselt, zugriffsbeschränkt und außerhalb von Git ablegen. Credentials über eine geschützte Tool-Konfigurationsdatei zuführen. Keine Rollen aus `admin` exportieren. Der Restore erfolgt mit einer dafür berechtigten Identität in ein separates leeres Ziel. BSON-Typen, Dokumentzahlen und Indizes prüfen. Ein tatsächlicher Atlas-Dump oder -Restore wurde in dieser Phase nicht ausgeführt. Atlas beschreibt automatische Free-Snapshots als optionales kostenpflichtiges Preview-Angebot. [Free-Tarifgrenzen](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/) · [Free Cluster Backups](https://www.mongodb.com/docs/atlas/backup/cloud-backup/free-cluster-backup/) · [Restore-Berechtigungen](https://www.mongodb.com/docs/database-tools/mongorestore/mongorestore-behavior-access-usage/)

Vor einem späteren Produktivstart die Testvorschau beenden und synthetische Konten, Sitzungen, Meldungen, Einladungen, Votes, Admin-Audit und Marker inventarisieren. Einen separat autorisierten, nachweislich leeren Produktions-Namespace mit eigenen Zugangsdaten und verifizierter produktiver Admin-ID vorbereiten. Falls derselbe Datenbankname wiederverwendet werden soll, braucht es eine einzeln freigegebene Liste synthetischer Datensätze, eine Sicherung und eine Nachkontrolle. Anonymisierte oder verbliebene Teststimmen sind dabei zu berücksichtigen. Keine echten Klassendaten in diese bestehende Testvorschau übernehmen.

## Dateien und Release-Status

- `scripts/atlas-test.cjs` prüft Ziel, Verbindung, Rollen und Ausgangsbestand.
- `scripts/atlas-preview.cjs` initialisiert den synthetischen Bestand und startet die getrennte Vorschau.
- `scripts/test-atlas-preview.cjs` prüft den Funktionspfad und den Neustart.
- `server.js` und `lib/admin-center.js` unterstützen den expliziten Startpfad und trennen den Admin-Cookie.
- Dieser Bericht und die Readiness-Matrix ergänzen ausschließlich lokal oder am neuen Testcluster erbrachte Nachweise.

**NO-GO bleibt bestehen.** Der fehlende Zugang zum alten Atlas-Konto und der unbestätigte Widerruf historisch offengelegter Zugangsdaten bleiben getrennte Release-Blocker. Der neue Testcluster bestätigt weder produktive Datenbereinigung und Sicherung noch einen Render-Netzpfad, einen produktiven Admin oder geschütztes Online-Staging.
