# Cucuri 2.0 – Admin Center

Phase 7 ersetzt das frühere Admin-Panel durch ein eigenständiges Dashboard im Gaming-Yellow-Design. In der lokalen Vorschau öffnet Divo [die Anmeldung](http://localhost:3001/) und danach **Admin** im Chat-Header. Der Server prüft die konfigurierte MongoDB-ID. Für die bestehende Vorschau bleiben lokale Konten und Divos ID erhalten.

## Funktionsumfang

| Bereich | Funktionen |
| --- | --- |
| Übersicht | Registrierte und aktuell angemeldete Konten, Voice-Teilnehmende, gespeicherte Nachrichten, gesperrte Konten, Server, Datenbank, Laufzeit, Version, Jugendwort-Status und letzte Admin-Aktionen. Die Anzeigen basieren auf dem aktiven Server und der verbundenen Datenbank. |
| Benutzer | Suche, Sortierung nach Name und XP, Filter für Online-, Offline- und Sperrstatus, Kontodetails, Umbenennen, zeitweise und dauerhafte Sperren mit Grund, Entsperrung, Sitzungen beenden, XP ändern und endgültig löschen. Die Löschung erfordert eine Bestätigung und den exakten Kontonamen. |
| Chat | Gespeicherten Verlauf durchsuchen, Einträge oder den bestätigten Gesamtverlauf löschen, Slowmode, Chatsperre, personenbezogene Schreibsperre, goldene Ankündigungen und Bearbeiten oder Verwerfen von Meldungen. In der Community können Mitglieder Nachrichten melden und im Profil Chat und Voice eines anderen Kontos gemeinsam blockieren. |
| Voice | Räume erstellen, umbenennen, sperren, leeren, entsperren und löschen. Aktive Teilnehmer werden pro Konto zusammengefasst. Einzeln entfernen oder temporär ausschließen. Die Standardlobby ist vor Löschung geschützt. Mitglieder wechseln über die Raumauswahl. |
| Level | Konten suchen, aktuelle XP und Level ansehen, XP hinzufügen, abziehen oder setzen und ein Level direkt einstellen. Die Formel für das Setzen lautet `(Ziellevel − 1) × 150 XP`. Die passive Vergabe und bestehende Levelkurve bleiben gültig. |
| Jugendwort | Die laufende Abstimmung der 8c endet unverändert am 23. Dezember 2026 um 18:00 Uhr deutscher Zeit. Kandidaten, Countdown, 7c-Archiv und das offizielle Ergebnis werden nach den jeweiligen Sichtbarkeitsregeln angezeigt. Zukünftige Abstimmungen können als Entwurf bearbeitet und ausdrücklich veröffentlicht werden. Sie erscheinen dann auf der Jugendwort-Seite, und im Chat steht eine offizielle Ankündigung. Veröffentlichte Kandidaten und Fristen bleiben verbindlich. |
| System | Wartungsmodus mit Nachricht und optionaler voraussichtlicher Endzeit. Registrierung geöffnet, geschlossen oder mit einmaligem Einladungscode. Codeausgabe bei Erstellung, Widerruf unbenutzter Codes und lesbare technische Zustände. |
| Admin-Protokoll | Persistentes Protokoll mit Zeitpunkt, Aktion, Ziel, Veränderung, optionalem Grund und Ergebnis. Durchsuchbar und filterbar über die Aufbewahrungsfrist von 90 Tagen. |

## Architektur und Zugriff

- Die Admin-Seite und ihre Assets prüfen eine kurzlebige HttpOnly-Navigationsfreigabe. Daten und Änderungen prüfen für jede Anfrage das reguläre Session-Token und die konfigurierte Admin-ID. Der Name „Divo“ verleiht keine Rechte. Für alte Socket-Clients führen die vorhandenen Admin-Events in dieselben Aktions- und Audit-Pfade mit denselben Bestätigungsregeln. [Admin Center](../lib/admin-center.js) · [Server](../server.js)
- Der Community-Server prüft Wartung, Registrierungsmodus, Slowmode, Schreibsperren, Kontosperren und Voice-Sperren in den jeweiligen Zugriffspfaden. Beim Aktivieren der Wartung bleiben Admin-Sitzungen erhalten. Die Wartungsseite hat einen Zugang zur Admin-Anmeldung. Die optionale Endzeit ist eine Schätzung, die Wartung wird bewusst durch den Admin beendet. [Persistente Community-Einstellungen](../lib/community-controls.js)
- Der Wartungs-, Registrierungs- und Chatmodus liegt in `community_config`. Sperren und persönliche Blockierungen liegen bei den Konten, Raumstatus bei den Voice-Räumen. Meldungen und Einladungen haben eigene Collections. Einladungscodes werden gehasht, und die Einlösung erfolgt über eine atomare Zustandsänderung. [Sitzungs- und Sperrprüfung](../lib/session-security.js)
- Aktuelle und zukünftige Abstimmungen sind getrennt. Stimmabgabe und Abstimmungsfrist werden atomar im Event geprüft. Die Admin-Ansicht liest die laufende 8c-Abstimmung ohne individuelle Auswahl. Zukunftsereignisse liefern während der Abstimmung nur die eigene Stimme an Mitglieder. [Aktuelle Abstimmung](../lib/jugendwort.js) · [Zukünftige Abstimmungen](../lib/future-polls.js)
- Audit-Einträge beginnen vor der Aktion und erhalten nach Abschluss ein Ergebnis. Das Dashboard bietet ausschließlich Lesezugriff auf das Protokoll. Ein TTL-Index entfernt Einträge nach 90 Tagen. [Audit-Log](../lib/admin-audit.js)

## Lokal testen

Die Suite läuft mit einer isolierten Loopback-MongoDB und Node 22.24.0. Für die Browserprüfung den in der README beschriebenen Playwright-Pfad setzen. Mit `CUCURI_TEST_ADMIN_SCREENSHOTS` werden die Vergleichsbilder in einem existierenden Ausgabeordner gespeichert. Die Screenshots verwenden synthetische Konten und tatsächlich erzeugte Testdaten. [Testkonfiguration](../README.md) · [Regressionstests](../test/community.test.js)

**Ergebnis der Abnahme.** 21 Tests bestanden, keine Fehler und keine übersprungenen Tests. HTTP-Antworten und Socket.IO-Daten wurden unter anderem für Rollenprüfung, nicht autorisierte Admin-Anfragen, Kontoschutz, auslaufende und dauerhafte Sperren, Sitzungswiderruf, Blockierung, Meldung, Slowmode, Voice-Raumwechsel, XP und Level, Wartung, Registrierungsmodi und gleichzeitige Einlösung eines Codes geprüft. Die Abstimmungstests prüfen geheime Stimmen, unveränderliche veröffentlichte Events und Ergebnisse nach der Frist. Die Neustartprüfung bestätigt Wartung, Registrierungsstatus und Chatregeln. In Chromium wurden alle acht Ansichten bei 1440, 820 und 320 Pixel Breite auf Bedienbarkeit und horizontale Überläufe geprüft. Die Screenshots dokumentieren acht Desktop-Ansichten sowie je drei Tablet- und Mobilansichten.

Die lokale Vorschau nutzt eine isolierte Datenbank. Produktionsdaten wurden nicht aufgerufen oder verändert. Kein XP-Reset der Vorschau, kein Commit, Push, Deployment oder Release. Der isolierte Regressionstest für das bestehende XP-Reset-Skript verwendet ausschließlich eigene Testkonten.

## Grenzen

- Laufzeitzustände wie Anwesenheit, Slowmode-Abstände und Voice-Raumteilnahme werden auf einer Serverinstanz verwaltet. Dauerhafte Einstellungen bleiben nach einem Neustart erhalten. Ein verteiltes Setup mit mehreren Instanzen und Last unter Produktionsbedingungen wurde nicht geprüft.
- Seit Phase 8B teilen Einladungsverbrauch und Kontoerstellung eine MongoDB-Transaktion. Ein abgebrochener Schreibvorgang lässt den Code wieder zur Einlösung offen. Der Einladungsmodus verlangt eine transaktionsfähige MongoDB. Auf einem Standalone bleiben offene und geschlossene Registrierung verfügbar.
- Bei einem Prozess- oder Datenbankausfall während einer Admin-Aktion kann der zugehörige Eintrag als „Ausgang offen“ stehen bleiben. Moderationsaktionen, die mehrere Collections betreffen, sollten dann zuerst anhand des Protokolls und der Zielobjekte kontrolliert werden.
- Blockieren blendet Chatnachrichten des Kontos aus und schaltet dessen Audio im eigenen Browser stumm. Dadurch werden keine technisch bereits bestehenden Direktverbindungen anderer Gesprächsteilnehmer verändert. Historische Chatdaten vor Einführung der Autor-ID verwenden für die Zuordnung den damaligen Benutzernamen.
- Die Browserprüfung nutzt Chromium in Desktop-, Tablet- und Mobilgrößen. Eine Prüfung auf physischen Geräten, mit Safari, produktiver Infrastruktur oder externem TURN gehört nicht zu Phase 7.

## Dateien

- Dashboard · [HTML](../public/admin/index.html), [CSS](../public/admin/admin.css), [JavaScript](../public/admin/admin.js)
- Server · [server.js](../server.js), [admin-center.js](../lib/admin-center.js), [admin-audit.js](../lib/admin-audit.js), [community-controls.js](../lib/community-controls.js), [session-security.js](../lib/session-security.js), [jugendwort.js](../lib/jugendwort.js), [future-polls.js](../lib/future-polls.js)
- Community · [index.html](../public/index.html), [script.js](../public/script.js), [moderation.js](../public/moderation.js), [style.css](../public/style.css), [maintenance.html](../public/maintenance.html), [Jugendwort-Oberfläche](../public/Jugendwort/index.html), [Jugendwort-Client](../public/Jugendwort/jw-script.js), [Datenschutz](../public/datenschutz.html)
- Tests und Doku · [community.test.js](../test/community.test.js), [Betriebsübersicht](../WEBSITE.md), dieser Bericht
