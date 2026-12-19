# Cucuri 2.0 – Phase 6

Stand 12. Dezember 2026. Geprüft wurde der lokale Arbeitsstand nach Phase 1–5 einschließlich der Korrektur des Gastmodus. Die Fortsetzung hat die begonnenen Änderungen an Sitzungen, Rollen und Levelmeldungen übernommen, den unvollständigen npm-Installationsversuch korrigiert und die betroffenen Pfade lokal überprüft.

## Befunde und Freigabe

| Priorität | Befund | Status |
| --- | --- | --- |
| Critical | Eine frühere `.env` mit einer MongoDB-Verbindungszeichenfolge samt Benutzerkennung und Passwort ist in der lokalen Historie nachweisbar, erstmals in `3c277f677e87`. Weitere Treffer sind in lokalen Reflogs vorhanden. | Rotationsstatus und Nutzung des alten Kontos konnten lokal nicht festgestellt werden. Die Freigabe setzt eine bestätigte Rotation und einen bestätigten Widerruf des alten Zugangs voraus. |
| Critical | Der alte Lockfile meldete Critical-Befunde für MongoDB-Treiber, Mongoose und proxy-addr. Hinzu kamen High-Befunde unter anderem in Engine.IO, ws und body-parser. | Lockfile aktualisiert. Socket.IO 4.8.4, Engine.IO 6.6.13, ws 8.23.2, Express 4.22.3, Mongoose 9.13.4 und MongoDB-Treiber 7.9.1. `npm audit` meldete vor der Änderung 11 betroffene Paketbefunde und danach null, auch mit `--omit=dev`. |
| High | Der Benutzername allein gewährte Adminrechte. Sitzungen hatten kein Ablaufdatum und Token standen im Klartext in MongoDB. | Adminrechte sind an die konfigurierte MongoDB-`_id` gebunden. Aktive Sitzungen speichern einen SHA-256-Prüfabdruck und ein festes Ablaufdatum. Alte Roh-Token sind ungültig. Ein neuer Passwort-Login entfernt das alte Tokenfeld des betroffenen Kontos. |
| High | Die WebSocket-Origin wurde bei der Aushandlung nicht geprüft. Alte Render-Laufzeit und öffentliche TURN-Zugangsdaten blieben in der Konfiguration. | Origin am Transport geprüft, HTTP-Sicherheitsheader und Paketgrößenlimit gesetzt. Render-Blueprint auf Node 22.24.0 gestellt. Öffentliche Relay-Standardkonfiguration durch optionalen eigenen TURN mit kurzlebigen Zugangsdaten ersetzt. |
| High | Offene Registrierung gibt auch Außenstehenden Zugriff auf Mitgliederprofile, Chat und Voice. Melden und individuelles Blockieren fehlen. | Registrierung bleibt wie beauftragt geöffnet. Die Projektleitung entscheidet vor einer breiteren Öffnung über Klassenzugang, Moderationsverantwortung und einen Kontaktweg für Meldungen. |
| Medium | Ein erfolgter XP-Aufstieg konnte seine Systemmeldung beim Datenbankfehler verlieren. Ein vorübergehender Fehler beim passiven XP-Schreiben verlor den bereits abgerechneten Zeitabschnitt. | XP und ausstehende Levelmeldung werden atomar im Kontodokument aktualisiert. Wiederzustellung über stabile Meldungs-ID und Upsert. Passive XP behalten pro verarbeitetem Zeitraum einen Buchungsschlüssel für Wiederholungen im laufenden Prozess. |
| Medium | Voice-Beitritte, ICE-Warteschlangen und Audio-Ressourcen konnten bei Abbruch länger bestehen. Falsche Signalformen wurden weitergereicht. | SDP und ICE begrenzt und validiert. Weiterleitung nur zwischen zulässigen aktiven Sockets desselben Raums. Abbruch bereinigt Mikrofon-Tracks, Peer-Verbindungen, Audio-Kontext, Listener und Timer. |
| Medium | Alte Passwörter können im verbleibenden Datenbestand im Klartext liegen. Browser halten Sitzungsschlüssel in Browser-Speichern. | Neue Passwörter verwenden bcrypt. Nach erfolgreicher Anmeldung wird ein altes Klartextpasswort atomar in einen Hash überführt. Altbestand und Browserarchitektur sind im Releaseplan berücksichtigt. |
| Medium | Reverse-Proxy-Annahmen und instanzlokale Sperren und Präsenzdaten begrenzen die Aussagekraft bei horizontaler Skalierung. | Verbindungs-, Login- und Paketlimits, schnellere Lobby-Profilzuordnung und begrenzte Abfragen. Vor einer zweiten Instanz ist ein gemeinsam genutzter Zustand für Rate-Limits, Präsenz und XP fällig. |
| Low | Browserbedienung und Datenschutzhinweise waren teilweise ungenau. Eine alte CSS-Sicherung war weder referenziert noch ausgeliefert. | Eingabefelder und Statusmeldungen sind zugänglich benannt. Datenschutz beschreibt offene Registrierung, Token, WebRTC und lokale Pegelanzeige. Die unbenutzte Sicherung wurde entfernt. |

Quellen zur Einordnung der Versionen und Deployment-Felder. [Socket.IO Security](https://github.com/socketio/socket.io/security), [MongoDB-Treiber-Update](https://github.com/advisories/GHSA-qmhq-mh7j-xr7c), [Node-Sicherheitsupdates Dezember 2026](https://nodejs.org/en/blog/vulnerability/december-2026-security-releases), [Render Blueprint](https://render.com/docs/blueprint-spec).

## Zugriffsinventar

| Oberfläche | Prüfung und Regeln |
| --- | --- |
| Öffentliche HTTP-Dateien | Startseite, freigegebene Skripte und Assets, Jugendwort-Hülle, Minispiel und Rechtsseiten aus einer expliziten Zulassungsliste. `GET /healthz` gibt nur den Verbindungsstatus an. |
| Geschützte HTTP-Routen | `GET /api/jugendwort`, `GET /api/jugendwort/ballot`, `PUT /api/jugendwort/ballot` sowie Downloads verlangen ein gültiges, aktives Bearer-Token. Die Abstimmungsroutes bestätigen den Zugriff erneut vor der Ausgabe beziehungsweise vor der Stimmabgabe. |
| Öffentlicher Socket | `register`, `login`, `loginWithToken`, `logout`, Transport und öffentliches `guestActivity`. Vorschau enthält nur die Anzahl aktiver Zeitfenster. Geschützte Events beantworten Gastanfragen mit `authRequired`. |
| Mitglieds-Socket | `getProfile`, `saveProfile`, `setLevelVisibility`, `chatMessage`, `getVoiceRooms`, `joinVoiceRoom`, `leaveVoiceRoom`, `offer`, `answer`, `iceCandidate`, `voiceMuteState`. Schreibzugriffe auf persönliche Einstellungen sind an die eigene ID und gültige Sitzung gebunden. Profile sind für andere angemeldete Mitglieder sichtbar. |
| Admin-Socket | `adminDeleteUser`, `adminXp`, `adminToggleBan`, `adminRenameUser`, `adminClearChat`, `adminDeleteMessage` prüfen serverseitig die Admin-ID und zusätzlich die aktuelle Sitzung in MongoDB. |
| Trennung der Antworten | Chatverlauf, Lobby, private Profile, Voice-Konfiguration, XP und Moderation gehen an Mitglieder oder den berechtigten anfragenden Socket. Signaling geht an den Zielsocket im selben Raum. Die Abstimmung liefert laufend nur die eigene Stimme. Gewinner und aggregierte Zahlen stehen erst nach Abschluss bereit. |

Passwort-Login erneuert die Sitzung. Der Browser kann den Schlüssel für zwölf Stunden im Tab oder für sieben Tage dauerhaft speichern. Logout, Passwort-Login, Bann und Umbenennung beenden passende Verbindungen derselben Instanz. Beim normalen Ablauf beendet ein Timer den aktiven Mitgliedssocket. Eine extern gesetzte Kontosperre wird bei HTTP-Anfragen, geschützten Schreibvorgängen und Admin-Funktionen direkt abgefragt. Für den passiven Empfang am Socket prüft der Server aktive Sitzungen zusätzlich alle 15 Sekunden.

## Rotation des historischen Datenbankzugangs

1. Nach Freigabe den betroffenen Datenbankbenutzer vertraulich dem Atlas-Projekt zuordnen. Account-Rollen, Netzwerkfreigaben, vorhandene Aktivitätsprotokolle, Exportzugriffe und betroffene Umgebungen prüfen. Die Datenzeichenfolge weder in Tickets noch in Logs oder Screenshots übernehmen.
2. Einen neuen Dienstbenutzer mit neuem Zufallsgeheimnis und minimalen Rechten für genau die Cucuri-Datenbank anlegen. Den Netzwerkzugang auf dokumentierte Render-Egress-Adressen oder einen privaten Pfad begrenzen. Einen isolierten Wiederherstellungstest und einen Test der neuen Rechte durchführen.
3. Das Geheimnis in Render ausschließlich als Secret `MONGO_URI` austauschen. Den freigegebenen Wechsel mit Healthcheck, neuen und bestehenden Sitzungen, Chat, Voice, Abstimmung und einem synthetischen Testkonto prüfen. Bei einem Fehler nur auf eine freigegebene, frisch ausgegebene Zugangskonfiguration zurückfallen.
4. Alten Atlas-Dienstbenutzer widerrufen oder löschen und den Widerruf im Atlas-Betriebsprotokoll bestätigen. Andere Kopien der alten Zugangsdaten in lokalen Konfigurationen, Skriptartefakten, Logs oder Passwortspeichern ersetzen. Alle Verbraucher und weitere möglicherweise betroffene Geheimnisse inventarisieren.
5. Repository- und Hosting-Verantwortliche über den Fund informieren. Nach Rotation getrennt entscheiden, ob alte Referenzen, Klone, Caches oder Providerkopien bereinigt werden müssen. Diese Phase hat die Git-Historie nicht verändert und keine Produktionszugänge verwendet.

## Release-Checkliste

- [ ] Rotation und Widerruf des historischen MongoDB-Zugangs sind bestätigt. Datensicherung, Restore und Konsequenzen eines möglichen früheren Zugriffs sind bewertet.
- [ ] `CUCURI_ADMIN_USER_ID` ist anhand des bestehenden Divo-Kontos in der Zielumgebung verifiziert und in der Betriebsumgebung gesetzt. Ohne die Variable sind Admin-Funktionen gesperrt. Alte Client-Sitzungen müssen sich nach dem Wechsel einmal neu anmelden.
- [ ] Node 22.24.0 oder eine freigegebene neuere Sicherheitsversion, `npm ci --omit=dev`, `npm audit`, `/healthz`, exakte `CORS_ORIGIN`, Bind-Adresse und Render-Einstellungen geprüft. Automatische Deploys sind ausgeschaltet. Die vertrauenswürdige Proxy-Kette und aus ihr abgeleitete Client-IP wurden in einer genehmigten Staging-Umgebung geprüft.
- [ ] MongoDB-Version, eindeutiger Benutzername-Index, Token-Hash-Index und Index für ausstehende Levelmeldungen überprüft. Bestand alter Klartextpasswörter anhand einer freigegebenen Zählabfrage ermittelt. Umgang mit Altpasswörtern und alten Klartext-Tokenfeldern festgelegt.
- [ ] Ablaufende und gesperrte Sitzungen, dauerhaft gespeicherte Anmeldungen, Logout mehrerer Tabs und Admin-Zugriff in Staging getestet.
- [ ] TURN-Konfiguration und Anbieterentscheidung festgelegt. Bei einem eigenen coturn sind `CUCURI_TURN_URLS` und `CUCURI_TURN_SECRET` gemeinsam zu setzen. Eine Testverbindung über Relay in einem restriktiven Netz und mit Safari auf einem realen Gerät bestätigt.
- [ ] Klassen-Zugang, Umgang mit Minderjährigen, Moderationskontakt, Aufbewahrung von Chat, Abstimmungsdaten und Sicherungen sowie Hosting- und ICE-Dienstleister mit der Projektleitung abgestimmt. Einladungsoption siehe [Gastmodus](guest-mode.md).
- [ ] Nur nach Freigabe bereitstellen. Healthcheck, betriebliche Logs und erneute Anmeldungen nach dem Wechsel kontrollieren und Verantwortliche für Rückfall und Incident-Bearbeitung benennen.

## Grenzen der Nachweise

Die Gastdaten lassen kurze Zeitfenster mit Aktivität erkennen. In einer sehr kleinen Gruppe ist eine indirekte Zuordnung durch externes Zusatzwissen möglich. Ein Mitglied sieht die übrigen angemeldeten Profile und kann im selben Voice-Raum über WebRTC Verbindungsdaten anderer Teilnehmender erfahren. Persönliches Blockieren, Meldungen, individuelles Stummschalten anderer Personen und Zwei-Faktor-Authentifizierung sind offen. Die vorhandene Stummschaltung betrifft das eigene Mikrofon. Admin-Banns und eine zeitweise Spam-Sperre stehen zur Verfügung.

Versagt die Datenbank beim Logout, sperrt die laufende Instanz den Schlüssel sofort und wiederholt den Datenbank-Widerruf. Beim gleichzeitigen harten Prozessabbruch vor dem erfolgreichen Widerruf kann die Datenbank die Sitzung bis zum Ablauf noch als gültig ansehen. Aufgelaufene passive XP bleiben bei Neustart nur erhalten, soweit sie bereits persistiert wurden. Eine persistierte Levelmeldung steht nach Wiederherstellung im Chatverlauf. Ein Abbruch im schmalen Fenster zwischen erfolgreichem Einfügen und Live-Sendung kann die Live-Ausgabe überspringen. Der Chatverlauf bleibt die dauerhafte Quelle.

Die Jugendwort-Frist wird mit MongoDB-`$$NOW` unmittelbar in der Schreibbedingung geprüft. Wenn Anwendung und Datenbank ausfallen, wird der Abschluss bei der nächsten verfügbaren Prüfung nachgeholt. Die MongoDB-Abstimmung dokumentiert keine nachträgliche Löschpolitik für bereits ausgezählte Stimmen. Ein Widerruf der Sitzung und ein bereits autorisierter Stimm-Schreibvorgang in getrennten Collections haben keine gemeinsame Transaktion. Für Chat- und Anwesenheitsverkehr wurde eine einzelne Instanz angenommen. Ein länger andauernder Lasttest, echte Hosting-Ausfälle, Proxy- und Atlas-Konfiguration sowie reale Geräte und externer TURN wurden nicht geprüft.

## Durchgeführte Tests

| Prüfung | Ergebnis |
| --- | --- |
| Automatisierte Suite mit Node 22.24.0, isolierter Loopback-MongoDB und synthetischen Konten | 19 bestanden, 0 Fehler, 0 übersprungen. |
| HTTP und Socket.IO | Geschützte Abstimmungsdaten und Downloads, Sicherheitsheader, abgelehnte fremde Origin, keine privaten Events im Gastkanal, Rate-Limits, Sitzungshash und -ablauf, Alt-Token, Logout, Rollenbindung, Bann paralleler Tabs. |
| Chat und XP | Typisierte Systemmeldungen, Textdarstellung von HTML-artigen Zeichen, Spamgrenzen, Cooldown, Offline-Verhalten, Sitzungen mit mehreren Tabs, wiederholbare passive Buchungen und eine einmalig persistierte Levelmeldung nach simuliertem Schreibfehler und Neustart. |
| Voice | Raumwechsel, Signaling-Grenzen, Peer-Entfernung beim Unterbrechen der Verbindung, erneuter Beitritt. In Chromium Nachweis empfangener RTP-Audiopakete von einem zweiten Browser mit Testmikrofon, Nur-Zuhören ohne Sendetrack sowie Aufräumen nach Trennung. |
| Gleichzeitige Verbindungen | Acht Mitglieder und zwölf Gäste verbunden, Mitglieder in zwei Voice-Räumen. Alle Mitglieder erhielten die Nachricht. Alle Gäste erhielten ausschließlich ihre anonymen Platzhalterdaten. |
| Desktop, Tablet, Mobil | Chromium mit 1440 × 900, 820 × 850 und 390 × 844. Login, Registrierung, Gastansicht, gültige und ungültige gespeicherte Sitzung, Logout, sichtbare Voice-Bedienung sowie keine Mikrofonanfrage im Gastmodus. |
| Jugendwort und Testmigration | Abstimmungsfrist mit kontrollierter Uhr, gleichzeitige Stimmabgabe, geheime Zwischenstände, Gleichstand, Ergebnis ohne Stimmen und Neustart. XP-Testmigration im Dry-Run und nach Schreibvorgang geprüft, Divo-XP und Wiederholschutz bestätigt. |
| Abhängigkeiten, Deployment-Dateien, Vorschau | Vollständiger und produktiver npm-Audit je null Befunde. JavaScript- und PowerShell-Syntaxprüfung sowie `git diff --check`. `/healthz` der Phase-6-Vorschau auf localhost:3001 liefert bereit, Jugendwort ohne Sitzung liefert HTTP 401. |
| MongoDB-Startfehler | In einem ergänzenden Test lieferte `/healthz` beim simulierten ersten Verbindungsfehler HTTP 503. Nach dem automatischen Wiederanlauf gegen lokale MongoDB lieferte der Healthcheck HTTP 200. |

Der kurze Paralleltest ist ein Funktionscheck und keine Kapazitätsmessung. Render- und Atlas-Konfiguration, echte Netzausfälle, öffentliche TURN-Verbindungen, Safari und reale Mobilgeräte wurden nicht geprüft. Die Render-Skripte wurden nur geparst. Kein Commit, Push, Deployment, Zugriff auf Produktionsdaten oder Eingriff in die Git-Historie.

## Geänderte Dateien in Phase 6

- Server, Sessions, XP und Abstimmung · [server.js](../server.js), [lib/session-security.js](../lib/session-security.js), [lib/activity-xp.js](../lib/activity-xp.js), [lib/jugendwort.js](../lib/jugendwort.js), [scripts/reset-phase3-xp.js](../scripts/reset-phase3-xp.js)
- Browser und Datenschutz · [public/index.html](../public/index.html), [public/script.js](../public/script.js), [public/datenschutz.html](../public/datenschutz.html). Die unreferenzierte Datei `public/Jugendwort/jw-style.css.pre-spaceedu.bak` wurde entfernt.
- Abhängigkeiten und Betrieb · [package.json](../package.json), [package-lock.json](../package-lock.json), [.gitignore](../.gitignore), [render.yaml](../render.yaml), [scripts/render-production-check.ps1](../scripts/render-production-check.ps1), [scripts/render-production-deploy.ps1](../scripts/render-production-deploy.ps1)
- Tests · [test/community.test.js](../test/community.test.js), [test/activity-xp.test.js](../test/activity-xp.test.js)
- Dokumentation · [README.md](../README.md), [WEBSITE.md](../WEBSITE.md), [docs/render-setup.md](render-setup.md), [docs/passive-xp.md](passive-xp.md), dieser Bericht

**Release-Urteil:** Der lokale Arbeitsstand ist für die weitere Abnahme geeignet. Die öffentliche Freigabe bleibt bis zur bestätigten Rotation, der Einrichtung der Admin-ID, der Staging-Prüfung und der Entscheidung zum offenen Klassenzugang ausstehend.
