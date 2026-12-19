# Cucuri 2.0.0 · Phase 8D

Phase 8D behält Node.js, Express, Socket.IO, MongoDB und die verifizierte Admin-ID bei. Alle neuen Funktionen verwenden die vorhandene Sitzungsprüfung. Chat, Kalender, Spiele und Voice bleiben in derselben Oberfläche erreichbar. Spielcode wird erst beim Öffnen des Spielebereichs geladen.

## Daten und Schnittstellen

| Bereich | Daten und Berechtigungen | Socket.IO |
| --- | --- | --- |
| Chat 2.0 | Optionale Antwort-ID, stabile Mention-IDs, Reaktionen und Bearbeitungs-/Pinzeit am vorhandenen Nachrichtenobjekt. Der Server löst Antwortziele beim Lesen auf und liefert bei Löschung oder Blockierung einen Platzhalter aus. Pro Konto und Nachricht zählt ein Emoji aus der erlaubten Auswahl. Der Wechsel ist atomar. Bei alten Mehrfachreaktionen zählt der erste gültige gespeicherte Eintrag. Der nächste Reaktionsschreibzugriff normalisiert die Altdaten dieser Nachricht. Chat behält seine Aufbewahrung von bis zu 100 Nachrichten. | `chatMessage` mit bisherigem Textformat oder `{text, replyTo}`, `chatMutate`, `chatTarget`, `chatNames`, `chatPins`, `chatEntryChanged`, `chatPinsChanged` |
| Suche | MongoDB-Volltextindex ohne sprachabhängiges Stemming und ergänzender Index auf Autor und ID. Bis zu acht eingegrenzte Suchbegriffe, 12 Ergebnisse pro Seite, Cursor statt Offset. Berücksichtigt Groß-/Kleinschreibung und Diakritika. Volltextsuche arbeitet mit Wortbegriffen. Autorenfilter kann mit Berliner Datum und Sortierung kombiniert werden. | `chatSearch` |
| Benachrichtigungen | `community_notifications` mit eindeutigem Schlüssel je Empfänger, Ereignistyp, Ziel und Terminvariante. TTL 30 Tage. Der Abruf betrachtet die letzten 200 aktiven Einträge und prüft Zielrechte erneut. `community_notification_preferences` speichert Kategorien, Ruhemodus und Tonoption. Standard ist tonlos. | `notificationList`, `notificationChange`, `notificationSettings`, `notificationsChanged` |
| Kalender | `class_calendar` enthält Berliner Kalendertage, optionale lokale Startzeit, Mehrtagesbereich und Freigabe. Vorschläge sehen nur Ersteller und Administration. Bestätigte Termine sehen Mitglieder. `class_calendar_reminders` hat je Konto und Termin einen eindeutigen Eintrag und Ablaufdatum. Der lokale Start und ein Minutentakt holen fällige Erinnerungen nach, solange der Termin noch läuft. Temporäre Unterbrechungen haben keinen Einfluss auf die Deduplizierung. Zeitangaben in der Sommerzeitlücke werden abgelehnt. Im Herbst gilt bei doppelt vorkommenden Uhrzeiten die erste Instanz. | `calendarList`, `calendarSave`, `calendarReminder`, `calendarChanged` |
| Spiele | Maximal 30 Lobbys pro Prozess und drei Beteiligungen pro Konto. Öffentliche Lobbys sind innerhalb der Klassengemeinschaft sichtbar, private nur für Eingeladene und Teilnehmer. Versionsprüfung verhindert doppelte oder verspätete Züge. Wiederbeitritt per Konto innerhalb von drei Minuten nach Verbindungsverlust. Spielstände sind flüchtig und enden bei einem Prozessneustart. Zustände für Schiffe, Wortauswahl und Ratespiel werden je Teilnehmer projiziert. Zeichnungen werden nicht persistiert. | `gameHub`, `gameView`, `gameCreate`, `gameJoin`, `gameInvite`, `gameAct`, `gameReport`, `gameState`, `gameStroke`, `gameLeft`, `gameHubChanged` |
| Soundboard | Freigegebene Sound-IDs, 5 Sekunden Pause und bis zu 5 Wiedergaben pro Konto in 30 Sekunden, ein Effekt pro Voice-Raum alle 1,55 Sekunden. Die private Vorschau läuft lokal. Favoriten werden pro Konto gespeichert, Lautstärke und Stummschaltung im Browser. [Stand Phase 8E.6](soundboard.md) | `soundboardPlay`, `soundboardSound`, `soundboardState`, `soundboardStop`, `soundboardFavorite`, `soundboardPreferences` |

Die Admin-Aktionen verwenden weiterhin `POST /api/admin/actions`. Hinzu kommen `chat.pin`, `calendar.moderate`, `games.end`, `voice.soundboard` und `system.feature`. Der Admin-Abruf `GET /api/admin/state` liefert Kalenderfreigaben, Spielmetadaten und Soundboard-Regeln. `GET /api/access` und `communityFeatures` liefern den Zustand der Funktionsschalter. Die sechs Schalter liegen in der vorhandenen `community_config`. Die serverseitigen Einstiegspunkte prüfen die Schalter auch bei direkt gesendeten Socket-Ereignissen.

Für Socket-Anfragen mit Rückmeldung ruft der Client die Methode mit Payload und Ack auf. Fehlerantworten enthalten `error` als UI-Text. Mitgliederidentität, Rollen, Zähler und Zeit kommen vom Server.

| Anfrage | Eingabefelder |
| --- | --- |
| `chatTarget`, `chatNames`, `chatMutate` | `id`, `prefix` bzw. `id, action` mit `edit/delete/react/pin` und passendem `text`, `emoji, active` oder `pinned`. |
| `chatSearch` | `term, author, from, to, order, cursor`. Datumsfilter als `YYYY-MM-DD`, Sortierung `new/old`. |
| `notificationList/Change/Settings` | Optionaler `cursor`, `id, action` mit `read/all/remove` bzw. `sound, quiet, categories`. |
| `calendarList/Save/Reminder` | `from, to` oder `target`; `id, action, title, category, subject, day, end, time, details`; `id, offset` mit `1/0/null`. |
| `gameCreate/Join/View/Invite` | `type, title, private, seconds, minutes, hints`; Lobby-`id`; bzw. `id, username` für eine Einladung. |
| `gameAct`, `gameReport` | `id, version, action` und die für den Zug erlaubten Felder; `id, kind, reason` und bei einem Tipp der `guess`-Index. Vollständige Spielstände sind beim Wiederbeitritt verfügbar. Während des Zeichnens verteilt `gameStroke` nur den neuen Strich mit Zustandsversion. |
| `soundboardPlay` | `sound` als freigegebene ID aus dem Katalog. Raum und Absender stammen aus der Voice-Mitgliedschaft. Der reguläre Katalog ist derzeit leer. |

## Spiele und Betriebsgrenzen

- **Tic-Tac-Toe und Vier gewinnt:** Der Server prüft Reihenfolgen, freie Felder beziehungsweise Spalten, Gewinnlinien und volle Bretter.
- **Schiffe versenken:** Zwei private Flotten, Platzierung und Rotation, optionale Zufallsflotte, bestätigte Aufstellung und getrennte Trefferansichten.
- **Schach:** Serverseitige Zugvalidierung über `chess.js`, legale Zielfelder je Spieler, Umwandlungswahl, Remisangebote, Anspruch durch drei Wiederholungen bzw. 50 Züge, automatische fünf Wiederholungen bzw. 75 Züge und Zeitmodi ohne Limit sowie 5/10/15 Minuten. Der Server zählt Zeit und entscheidet über den Spielausgang.
- **Zeichnen & Raten:** Kuratierte deutsche Wörter, private Auswahl, zwei Umläufe, serverseitig bewertete Antworten, Punkte und begrenzte Zeichen- und Tippdaten. Richtige Antworten werden nur als Erfolg markiert und erscheinen nicht als Tipp im öffentlichen Rateverlauf. Die Lösung wird am Rundenende enthüllt.

Es gibt keinen externen Worker. Ein schlafender Server kann Erinnerungen erst nach dem Aufwachen ausliefern. Laufende Partien sind an einen einzelnen Prozess gebunden. Ein vollständiger Neustart beendet sie. Ein beendetes oder inaktives Spiel wird automatisch aus dem Arbeitsspeicher entfernt. Lastmessungen auf einem lokalen Host belegen keine Eignung des Render-Free-Tarifs. Native mobile Browser, externe TURN-Strecken und ein Langzeit-Lastlauf sind separat abzunehmen.

## Nachweise der lokalen Abnahme

- **44 Regressionstests bestanden, 0 fehlgeschlagen, 0 übersprungen.** Vollständiger Lauf unter Node 22.24.0 mit lokalem MongoDB-Replica-Set und Chromium. Der spätere Kalender-Nachtest bestand ebenfalls. Er prüft Nachholen nach Neustart und Wiederholschutz nach einem weiteren Neustart.
- **Browser:** Alle fünf Spiele wurden zwischen zwei Browserkontexten bis zum Ergebnis gespielt, jeweils mit einer schmalen Touch-Ansicht als zweitem Kontext. Layoutprüfung bei 1920, 1440, 1024, 820, 390 und 320 px. Die Browserprüfung deckte unter anderem Suchmarkierung, Kalenderformular, Ansichtswechsel, Zeichnen per Pointer, berechtigte Trefferansicht und privaten Spielzustand ab. Leere und besetzte Voice-Räume, gleichzeitige Zuschauer und Soundboard während Voice und Screen Sharing wurden mit lokalen WebRTC-Verbindungen und einer synthetischen Testquelle geprüft.
- **Sicherheit und Betrieb:** Echte HTTP- und Socket-Tests für Gäste, Mitglieder, Admin, Sperren, blockierte Inhalte, konkurrierende und verspätete Spielaktionen sowie einen serverseitigen Soundboard-Kill-Switch. 41 JavaScript-Dateien syntaktisch geprüft. Vollständiges und produktives `npm audit` meldeten jeweils 0 Schwachstellen. Staging unter [localhost:3001](http://localhost:3001/) lieferte HTTP 200, die Version 2.0.0 nach synthetischem Admin-Login und Antwortdaten über fünf geschützte Socket-Abrufe.

| Simulierte Clients | Messfenster | CPU eines logischen Kerns | Server-RSS vorher → nachher | Engine.IO-Daten Server → Clients / Clients → Server |
| ---: | ---: | ---: | ---: | ---: |
| 10 | 780 ms | 20 % | 85 → 93 MiB | 173.429 / 4.824 Byte |
| 20 | 828 ms | 30 % | 93 → 99 MiB | 383.367 / 8.874 Byte |
| 30 | 893 ms | 31 % | 96 → 102 MiB | 800.526 / 12.925 Byte |

Die Stichprobe misst fünf kurze Abfragewellen mit Chatnachrichten, Voice-Raumbeitritten und parallelen Lobbys. Die angegebenen Bytes stammen aus Engine.IO-Paketdaten auf Clientseite, ohne HTTP-/TCP-Overhead. RSS bezieht sich auf den App-Prozess, nicht auf MongoDB oder Chromium. Eine dauerhafte Spiel-, Zeichnungs- oder Medienlast und langfristiger Speicherverbrauch wurden damit nicht gemessen. In diesem kurzen Szenario war die Menge an Server-Nutzdaten bei 30 Clients der deutlichste Anstieg.

Vor der Produktionsfreigabe bleiben die Atlas-Aufgaben aus dem Release-Runbook, die tatsächliche Render-Auto-Deploy-Einstellung, CI, geschütztes Staging und die Abnahme auf physischen Geräten offen. Der neueste Code wurde lokal in Chromium verifiziert. Firefox, Safari/WebKit, native Mobilbrowser und externe Medienpfade wurden in Phase 8D nicht geprüft.

## Dateien und Lizenzen

- Backend: [server.js](../server.js), [Chat](../lib/chat-community.js), [Suche](../lib/chat-search.js), [gemeinsame Socket-Prüfung](../lib/community-rpc.js), [Benachrichtigungen](../lib/notifications.js), [Kalender](../lib/class-calendar.js), [Berliner Zeit](../lib/berlin-calendar.js), [Spielregeln](../lib/game-rules.js), [Lobbys](../lib/game-lobbies.js), [Soundboard](../lib/soundboard.js), [Community-Konfiguration](../lib/community-controls.js), [Admin Center](../lib/admin-center.js), [Admin-Audit](../lib/admin-audit.js).
- Frontend: [index.html](../public/index.html), [Hauptclient](../public/script.js), [Community-CSS](../public/community.css), [Chat](../public/community-chat.js), [Suche](../public/community-search.js), [Benachrichtigungen](../public/community-notifications.js), [Kalender](../public/class-calendar.js), [Spiele](../public/community-games.js), [Soundboard](../public/soundboard.js), [Admin-Client](../public/admin/admin.js), [Datenschutzhinweise](../public/datenschutz.html).
- Tests: [Socket-, Browser- und Lastregressionen](../test/community.test.js), [Spielregeln](../test/game-rules.test.js).
- Paketdaten: [package.json](../package.json) und [package-lock.json](../package-lock.json). `chess.js` 1.4.0 ist BSD-2-Clause-lizenziert. Figuren verwenden Unicode-Zeichen aus der lokalen Systemschrift, ohne Bilddateien aus einem fremden Spiel. [Lizenz von chess.js](https://github.com/jhlywa/chess.js/blob/v1.4.0/LICENSE)
- Der [reguläre Soundboard-Katalog](../lib/soundboard-catalog.js) ist leer. Die Wiedergabetests verwenden temporäre Dateien. [Abnahme und Architektur](soundboard.md)
- Betrieb: [Release-Runbook](release-2.0.0.md), [Release Notes](../RELEASE_NOTES.md), [Changelog](../CHANGELOG.md). Produktionsfreigabe und Versionsnummer bleiben unverändert.
