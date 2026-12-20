# Klassenkalender 8c

Der Kalender ist unter **/kalender** in der laufenden Cucuri-App eingebunden. Kalender, Chat, Voice und Bildschirmfreigabe verwenden dieselbe Sitzung und Socket.IO-Verbindung. Ein Direktlink hat die Form **/kalender?termin=<ID>**. Termin-ID und Zeitraum werden unabhängig von der Oberfläche serverseitig geprüft.

## Termine und Erinnerungen

- **Zeitzone** Europe/Berlin. Ein Datum ist ein lokaler Kalendertag in der Form YYYY-MM-DD. **day** und **end** sind einschließlich. Ein fehlendes **end** steht für den Starttag. Ein ganztägiger Termin hat weder Start- noch Enduhrzeit.
- **time** und **endTime** sind Uhrzeiten im Format HH:MM. Bei einem Termin über Mitternacht gehört die Enduhrzeit zu **end**. Ein leerer Wert für **endTime** bedeutet unbekannte Endzeit. Die Wochenansicht zeigt dann nur einen Startmarker. Nicht existente Uhrzeiten beim Sommerzeitwechsel werden abgelehnt. Bei doppelten Zeiten im Herbst gilt wie bisher das erste Vorkommen.
- Die älteren Kategorien bleiben gültig. **organization** ergänzt Schulorganisation. Bei Altterminen wird der Ganztägig-Status aus der Startzeit abgeleitet.
- **confirmed**, **pending**, **rejected** und **private** unterscheiden Klassenveröffentlichungen, offene oder abgelehnte Vorschläge und private Termine. Private Termine, ihre Erinnerungen und Änderungen sind lediglich für das jeweilige Konto sichtbar. Fällige private Erinnerungen erscheinen im Kalender. Bei Klassenterminen öffnet eine Erinnerung aus der Inbox den zugehörigen Termin.
- Ganztägige Erinnerungen beziehen sich auf **08:00 Uhr** Berliner Zeit. Tages- und Wochenabstände verwenden lokale Kalendertage. Minuten und Stunden werden vom Startzeitpunkt abgezogen. Bestehende Erinnerungswerte bleiben lesbar. Änderungen am Termin berechnen vorhandene Erinnerungen neu. Die bestehende eindeutige Benachrichtigungszuordnung verhindert wiederholte Zustellungen.

## Schülerportal-Import

Im Administratorkonto die Terminliste über die Listenansicht „L“ aus dem Schülerportal kopieren, in Cucuri einfügen und eine Vorschau erstellen. Einfügen und Dateiauswahl unterstützen Markdown, TSV, eindeutig interpretierbaren Klartext und JSON Version 1. Der Parser verwendet deutsche Datumsüberschriften, das explizit angegebene Jahr sowie die vorhandenen Uhrzeiten. Er verwendet keine Portal-Zugangsdaten und stellt beim Import keine Verbindung zum Schülerportal her.

Pro Vorschau gelten **24 KiB**, **160 Einträge** und ein Vergleichszeitraum von höchstens **400 Tagen**. Datumsüberschriften setzen den lokalen Tag für die nächsten Zeilen. HTML und erkennbare personenbezogene Daten werden abgelehnt. Die verantwortliche Person prüft die Freigabe und Klassenzugehörigkeit jedes ausgewählten Termins. Kategorien werden als Vorschläge angezeigt, wenn sich aus dem Text keine zuverlässige Zuordnung ergibt.

Bei identischen, aufeinanderfolgenden ganztägigen Ferien werden die belegten Tage zusammengefasst. Ein am Listenende abgeschnittener Ferienblock erhält einen Hinweis. Beim Aktualisieren eines passenden Ferienblocks kann ein späterer belegter Zeitraum ergänzt werden. Die App ergänzt keine Ferientage ohne Quelle.

**Importformat** [Synthetische Schultermine für die Abnahme](../test/fixtures/school-calendar.synthetic.json). Der JSON-Kopf enthält **version: 1**, **sourceType: school_portal_manual**, optional **timezone: Europe/Berlin** und **events**. Jedes Ereignis enthält Titel, Datum und Kategorie. Weitere Felder sind einschließliches Enddatum, Ganztägig-Status, Start- und Endzeit, Beschreibung, Ort und **uncertainEnd** für ein noch unbestätigtes Ferienende.

Vorschau und Bestätigung gehören zur verifizierten Admin-ID. Eine Vorschau ist 15 Minuten gültig. Nur ausdrücklich gewählte Zeilen werden gespeichert. Die Bestätigung prüft Konflikte erneut und speichert Termine, Änderungen an Erinnerungen, Ergebniszahlen und den Moderationseintrag in einer MongoDB-Transaktion. Für Bestätigungen ist daher ein Replica Set erforderlich. Bei einer verlorenen Antwort kann dieselbe Bestätigung das bereits gespeicherte Ergebnis zurückgeben.

Importierte Termine speichern Quelle, ersten Importzeitpunkt, Batch-ID und normalisierte Quellschlüssel. Titel, Datum und bekannte Uhrzeiten bilden den Schlüssel. Die Datenbank erzwingt eindeutige Quellschlüssel. Alte Quellvarianten bleiben zugeordnet, damit eine frühere Eingabe keine Duplikate erzeugt. Eine fehlende Zeile in einer späteren Liste löscht keinen Termin. **class_calendar_imports** enthält den Verlauf mit Admin und Ergebniszahlen. Der vollständige eingefügte Text wird nicht dauerhaft abgelegt.

Der eigentliche Kalender und die Vorschau wurden in Chromium auf Desktop- und emulierten Mobilgrößen geprüft. Die produktive Übernahme der JSON-Datei unterliegt der bestehenden Projektfreigabe.

## Späterer Produktionsimport

Die acht ausgewählten Originaltermine verbleiben in der lokal ignorierten Quelldatei `docs/schultermine-8c-dezember-2026.v1.json`. Erst nach Produktions- und Datenfreigabe im Produktions-Admin die Datei im Schultermin-Import öffnen. In der Vorschau alle acht Zeilen sowie Warnungen, das Ferienende und die Klassenzuordnung prüfen. Je Zeile Neu, Duplikat oder Aktualisierung kontrollieren und nur genehmigte Zeilen bestätigen. Anschließend den Importverlauf sowie Monat, Woche und Agenda prüfen. Für Staging ausschließlich synthetische Termine verwenden.
