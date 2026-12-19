# Cucuri 2.0.0 · Phase 8E.7

## Änderungen und priorisierte Bestandsaufnahme

| Priorität | Beobachtung im Ausgangsstand | Ergebnis |
| --- | --- | --- |
| Hoch | Das bisherige Schließen-Symbol saß über dem Einstellungstitel. In einem kurzen Admin-Viewport fielen Kategorien aus der sichtbaren Seitenleiste. | Profil und Einstellungen haben eindeutig positionierte Schließen-Buttons und Fokusführung. Die Admin-Seitenleiste scrollt bei geringer Höhe. |
| Hoch | Die Leseposition reagierte in einzelnen Browserläufen auf das Einblenden der Suche und das Nachladen älterer Nachrichten. | Suchpanel und seine Auslöser ändern den Zustand in derselben Scrolltransaktion. Bewegungen der Chatfläche und der Nachrichten beim Erscheinen entfallen. |
| Mittel | Im kurzen Querformat lag der Gastzugang unter dem sichtbaren Rand des Anmeldedialogs. Die Bestätigung zur Bildschirmfreigabe öffnete sich am oberen linken Rand. | Registrierung und Gastzugang sind bei 844 × 390 px ohne Scrollen erreichbar. Der Freigabedialog öffnet zentriert. |
| Mittel | Bei 320 px war das Branding verborgen. Schwebende Voice- und Spiele-Schalter lagen über Nachrichten. | Eine zweizeilige Kopfzeile hält Branding und Hauptnavigation sichtbar. Die beiden Schalter sitzen im Header. Der mobile Voice-Bereich beginnt unterhalb der Kopfzeile. |
| Mittel | Die Namensvorschläge verwendeten einen unzulässigen ARIA-Zustand. Der Voice-Punkt trug einen Namen ohne passende Rolle. | Namensvorschläge verwenden Combobox, Listbox und aktive Option. Der Voice-Verbindungszustand wird als Text vermittelt. |
| Mittel | Eine transitive Entwicklungsabhängigkeit war in der Audit-Datenbank erfasst. | Der Lockfile-Vergleich bestätigt ausschließlich die Aktualisierung von `semver` 7.8.5 auf 7.8.6. `npm audit` meldete null bekannte Schwachstellen. |
| Niedrig | Schriftdefinitionen, Ebenenwerte und alte Voice-Selektoren waren über mehrere Dateien verteilt. | Gemeinsame Definitionen liegen in `colors.css`. Geprüfte Altselektoren und permanente Pulsanimationen wurden entfernt. |

## Designsystem und Nutzung

`public/colors.css` definiert Gaming Yellow `#FACC15`, die bisherigen Hanken-Grotesk-, Prata- und Poppins-Schriften, semantische Oberflächen und Textfarben, Statusfarben, Fokusring und Schatten. Abstände orientieren sich an 4, 8, 12, 16, 24 und 32 px. Dialoge, Header, Suche, Inbox, Kalenderblätter, Soundboard und Chatmenüs referenzieren benannte Ebenen. Die bestehenden Plus- und Warnfarben der Spielfelder bleiben Teil ihres jeweiligen Spielkontexts.

Chat, Kalender und Spiele stehen in einer gemeinsamen Navigation. Der aktuelle Bereich ist gelb markiert. Browserverlauf, Deep Links und bestehende Schutzabfragen für laufende Partien und Kalenderentwürfe greifen beim Wechsel. Mit aktiver Voice-Verbindung öffnen Jugendwort, Rechtsseiten und das Admin Center in einem separaten Tab. Die Hauptnavigation arbeitet in demselben Dokument und verwendet dessen Socket-Verbindung.

Die Einstellungen gliedern sich in Darstellung, Audio und Voice, Benachrichtigungen sowie Konto und Privatsphäre. Level-Sichtbarkeit wird am Konto gespeichert. Soundboard-Lautstärke und Stummschaltung sind im bestehenden Panel und in den Einstellungen bedienbar und verwenden dieselbe lokale Speicherung. Kategorien und Ruhemodus öffnen die vorhandenen Inbox-Einstellungen. Profil- und Einstellungsdialoge begrenzen die Tab-Reihenfolge und führen den Fokus beim Schließen zurück.

## Abgleich mit der Spezifikation

| Abschnitt | Nachweis oder Grenze |
| --- | --- |
| 1 Bestandsschutz | Die bestehenden Integrations- und Spieltests prüfen die abgenommenen Funktionen mit isolierten Daten. Soundboard-Katalog leer. |
| 2 Bestandsanalyse | Priorisierte Ausgangsbefunde oben. Der Browserstand vor dem Umbau wurde separat aufgezeichnet. |
| 3 Designsystem | Semantische Tokens, lokale Schriftdefinitionen und benannte Ebenen in `colors.css`. |
| 4 Typografie | Gemeinsame Schriftfamilien und Größen für Formulare, Einstellungen, Status und Rechtsseiten. Spiel- und Abstimmungshierarchien behalten ihre jeweilige Gestaltung. |
| 5 Abstände | Header, Einstellungen, Schließen-Aktionen und Admin-Karten verwenden gemeinsame Stufen. Die kompakte Chatgeometrie wird separat geprüft. |
| 6 Globale Navigation | Hauptnavigation, Deep Links, Zurück und Vorwärts, separate Tabs für eigenständige Seiten bei Voice. Der einzige frühere Download gehörte zum bereits in 8C entfernten Trash Recorder. |
| 7 Header | Branding, aktiver Bereich, Level, Inbox, Profil, Admin und Gastaktionen im responsiven Header. |
| 8 Einstellungen | Anzeige, Audio und Voice, Soundboard, Inbox und Profil. Speicherung über bestehende Kontodaten oder Browserpräferenzen. |
| 9 Interaktion | Sichtbare Zustände und Fokus für Header und Dialoge. Destruktive Admin-Aktionen behalten ihre Kennzeichnung. |
| 10 Icons | Gleichmäßig ausgerichtete Linienicons für Hauptnavigation, Voice und weitere Spiel-Links. |
| 11 Dialoge | Rand- und Fokusprüfung für Chat, Settings, Profil, Inbox, Admin und Voice. Native Bestätigungen und modale Oberflächen nutzen ihre jeweiligen Schließwege. |
| 12 Formulare | Bestehende Anmelde-, Kalender-, Lobby-, Abstimmungs- und Admin-Formulare laufen in den Regressionen. |
| 13 Zustände | Bilder für Suchwartezeit, Fehler, leeres Soundboard und Verbindungsabbruch. |
| 14 Meldungen | Moderationshinweis bleibt im Chat, ist schließbar und wiederholt bei gleichem Text keine Live-Ankündigung. |
| 15 Bewegung | Dekorative Daueranimationen und bewegte Eintrittseffekte im Chat entfernt. Reduced Motion und Spielanimationen sind separat vorhanden. |
| 16 Voice | Header-Auslöser und kürzerer mobiler Drawer. Test mit Voice, Bildschirmfreigabe und Bereichswechseln. |
| 17 Auth und Gast | Login, Registrierung, Logout, Gastvorschau und Sitzungstests verwenden synthetische Konten. |
| 18 Admin | Acht Kategorien, Formulare und Bestätigungsdialoge. Scrollbare Navigation für kurze Viewports. |
| 19 Jugendwort | Render der laufenden Abstimmung und eines Ergebnisses mit synthetischer Stimme. Frist, Kandidaten und Geheimhaltung über bestehende Tests geprüft. |
| 20 Responsive | Chromium bei 1920, 1440, 1024, 820, 390 und 320 px sowie 844 × 390 px. |
| 21 Barrierefreiheit | Tastatur, Fokus, Dialoge, ARIA und axe-core für Login, Chat mit Voice und Einstellungen. |
| 22 Bereinigung | Doppelte Fontdefinitionen und nachweislich ungenutzte Voice-Regeln entfernt. |
| 23 Performance | Ressourcen- und Laufzeitwerte aus Chromium nach drei Navigationszyklen. Zusätzlich Socket-Lastläufe bis 30 Clients. |
| 24 Sicherheit | npm-Audit und bestehende Rechte-, Sitzungs-, Gast- und Datenschutztests. |
| 25 Galerie | Vergleich der gerenderten Zustände, mit zusätzlichen Detailbildern aus Browserregressionen. |
| 26 Regressionen | Vollständiger Lauf einschließlich fünf Multiplayer-Partien in getrennten Browserkontexten, jeweils mit Revanche. |
| 27 Grenzen | Lokale Vorschau und synthetische Konten. Release-Kandidat 2.0.0. |
| 28 Definition of Done | Maßgeblich sind die Prüfergebnisse und die persönliche Abnahme. |
| 29 Bericht | Dieser Bericht enthält die technische Abnahme und die persönliche Checkliste. |

## Geänderte Dateien in Phase 8E.7

- `public/index.html`, `public/script.js`, `public/style.css`, `public/colors.css`
- `public/community-chat.js`, `public/community-search.js`, `public/community-notifications.js`, `public/community-games.js`, `public/moderation.js`, `public/soundboard.js`
- `public/community.css`, `public/calendar.css`, `public/games.css`, `public/soundboard.css`, `public/admin/admin.css`, `public/Jugendwort/jw-style.css`, `public/legal.css`
- `test/community.test.js`, `package-lock.json`, `docs/global-polishing.md`

## Browser- und Accessibility-Abnahme

Chromium renderte 1920, 1440, 1024, 820, 390 und 320 px jeweils mit 850 px Höhe. Hinzu kommt 844 × 390 px im Querformat. Die schmalen Viewports und das Querformat simulieren Touch. Geprüft wurden gerenderte Aufnahmen mit geschlossenem und geöffnetem Header-Kontext, Kontodialogen, Kalender, Spielbrettern, kurzem Admin-Viewport und der leeren Soundboard-Ansicht. Fehlermeldung, Suchwartezeit, Verbindungsabbruch und Freigabebestätigung stammen aus Browseraktionen mit synthetischen Testdaten.

Die Tastaturtests prüfen Strg+K und Escape in der Suche, Tab und Shift+Tab im Einstellungsdialog sowie die Fokusrückgabe an den Profilauslöser. Die Browserläufe verwenden Reduced Motion. Eine zusätzliche Prüfung bei 720 × 450 CSS-Pixeln bestätigte die Erreichbarkeit der Kontoeinstellungen ohne horizontalen Seitenüberlauf. Das ist eine Reflow-Prüfung mit der Fläche eines 1440 × 900 Viewports bei 200 % Zoom. Nativen Browserzoom und die mobile Bildschirmtastatur deckt dieser Lauf nicht ab.

axe-core meldete **0 bestätigte Verstöße** im Login, im Chat mit aktiver Voice-Verbindung und in den Einstellungen. Eine separate Prüfung direkt am geöffneten Einstellungsdialog meldete 16 bestandene Regeln und ebenfalls 0 Verstöße. Für halbtransparente Hintergründe blieb die automatische Bewertung von `color-contrast` teilweise offen. Die Sichtprüfung umfasste Text, Fokus, Schaltflächen und den zugänglichen Namen „Einstellungen schließen“ des ×-Buttons, den der seitenweite Lauf zur manuellen Prüfung markierte. Die Kontrastprüfung jedes Farbzustands und eine vollständige WCAG-Abnahme stehen aus.

## Performance-Vergleich

Gleiche lokale Route, synthetische Chatdaten, Chromium, Reduced Motion und sieben frische Browserkontexte pro Stand. Die Browser-Performance-API liefert die Navigationsevents, die Anfragen zur selben Origin und die kodierten Response-Größen ohne Header. CDP misst DOM-Knoten, JavaScript-Listener und Heap nach drei Wechseln Chat → Kalender → Games Hub → Chat. Angegeben sind Mediane über die sieben Viewports. Browser-Fonts und Bilder können abhängig vom Viewport variieren.

| Messgröße | Vorher | Nachher |
| --- | ---: | ---: |
| Dokument- und Ressourcenanfragen | 51 | 51 |
| JavaScript | 312.478 B | 318.176 B |
| CSS | 115.801 B | 118.431 B |
| Medien und Schriften | 271.873 B | 271.873 B |
| DOMContentLoaded | 68 ms | 68 ms |
| `load` | 78 ms | 74 ms |
| Script-Ausführungszeit | 41 ms | 43 ms |
| DOM-Knoten | 3.313 | 3.384 |
| JavaScript-Listener | 575 | 584 |
| Belegter JavaScript-Heap | 4,89 MiB | 4,50 MiB |

Der zusätzliche Header und die Einstellungen erhöhen die kodierte JS- und CSS-Größe zusammen um 8.328 B. Die Browserläufe sahen an allen Breiten jeweils einen WebSocket und keinen horizontalen Seitenüberlauf. Im letzten Lauf meldete der Observer weder Long Tasks noch Layoutverschiebungen ohne vorherige Eingabe. Ein früherer Nachher-Lauf unter paralleler Testlast hatte 135 ms `load` im Median. Einzelne lokale Ladezeiten belegen daher keinen dauerhaften Performancegewinn.

Ein zusätzliches synthetisches Mitglied registrierte sich direkt im lokalen Staging. Nach 1, 4 und 8 Navigationszyklen und jeweils einem Garbage-Collection-Lauf blieben WebSocket-Anzahl (1), DOM-Knoten (2.383) und Listener (323) konstant. Der belegte JS-Heap lag bei 2,36 → 2,49 → 2,52 MiB. Das ist eine Stichprobe über acht Zyklen.

## Last- und Regressionstests

- **67 von 67 Tests bestanden**, darunter die bisherigen 65 und die zwei neuen Browserregressionen. Keine übersprungenen, abgebrochenen oder fehlgeschlagenen Fälle. Der letzte vollständige Lauf dauerte 232,3 s. Syntaxprüfung für 48 JavaScript-Dateien erfolgreich. `git diff --check` meldete keine Whitespace-Fehler. Der Abhängigkeitsaudit meldete 0 bekannte Schwachstellen. [TAP-Protokoll](<C:/Users/divo9/.codex/visualizations/2026/12/11/01a2665a-6929-79f3-8361-848e75273c04/chat-8e7/Regression-abnahme.tap>)
- Klassenchat, Datumstrenner, alte Nachrichten, Kontextmenü, Pins, Reaktionen, Suche, Inbox, Kalender und Schulimport liefen mit echten HTTP- und Socket.IO-Verbindungen gegen isolierte Testdatenbanken. Login, Gastgrenzen, Sitzung, Rollen, Moderation, passive XP, Jugendwort und Admin Center liefen in derselben Suite.
- Schach, Vier gewinnt, Schiffe versenken, Zeichnen & Raten und Tic-Tac-Toe wurden in zwei getrennten authentifizierten Chromium-Kontexten bis zum Ergebnis und zur Revanche getestet. Ergänzend liefen 15 gleichzeitige Partien mit 30 Socket-Clients.
- Die Lastprüfung mit **30 Clients in drei Voice-Räumen** lief **61,192 s**. 87 Anfragen wurden akzeptiert und 87 gemäß den Regeln abgewiesen. Die Tests zählten 870 erwartete Zustellungen, 0 Fehlzustellungen und 0 Fehler. Nach dem Austritt von 29 Clients erreichte die letzte Zustellung genau den verbleibenden Client. Der Serverprozess verbrauchte 235 ms CPU-Zeit, entsprechend 0,38 % eines Kerns im Messzeitraum. Der RSS sank zwischen den Stichproben von 119 auf 90 MiB. Kurze gemischte Lastläufe mit 10, 20 und 30 Clients bestanden ebenfalls. Diese Werte betreffen lokale Signalisierung und Ereignisse, ohne externe Medienpfade oder Render-Last.
- Die Bildschirmfreigabe-Regression prüfte zwei Zuschauer, Videoframes, Voice neben der Freigabe, Stummschaltung, Vollbild und Abbruch in Chromium auf demselben Rechner. Der Test erzeugt Bild und Ton synthetisch und nutzt den echten browserseitigen WebRTC-Pfad. Für die Navigation blieb der laufende Videotrack bei Chat-, Kalender- und Spiele-Wechseln aktiv. Ein nativer Auswahl- oder Hardwaretest war kein Bestandteil dieses Laufs.
- Der reguläre Soundboard-Katalog blieb leer. Die Wiedergabe- und Moderationstests verwenden einen isolierten Testeffekt. Die alte Medienroute für `bell.mp3` lieferte im normalen lokalen Staging HTTP 404.

## Galerie und Staging

Die Galerie enthält **177 Vorher- und 274 Nachher-Aufnahmen**. Sie gruppiert vergleichbare Ansichten und enthält ergänzende Aufnahmen, etwa die Einstellungsgruppen bei 320 px und alle acht Admin-Bereiche an sieben Viewports. Der Downloadbereich entfiel bereits mit dem Trash Recorder in Phase 8C und hat daher keine eigene Aufnahme. [Vorher-Nachher-Galerie](<C:/Users/divo9/.codex/visualizations/2026/12/11/01a2665a-6929-79f3-8361-848e75273c04/chat-8e7/Vergleich.html>)

Das lokale Staging verwendet eine isolierte MongoDB auf Loopback. Healthcheck, Kalender und Games Hub lieferten HTTP 200. Registrierung und anschließende Anmeldung wurden mit einem synthetischen Mitglied geprüft. [Lokales Staging](http://localhost:3001/)

## Persönliche Abnahme

- [ ] Im ausgeloggten Querformat Anmeldung, Registrierung und „Als Gast fortfahren“ ohne Scrollen erreichen. Danach einen bestehenden Login erneut öffnen.
- [ ] Auf Desktop und Mobil zwischen Chat, Kalender und Spielen wechseln. Aktiven Link, Browser-Zurück und Browser-Vorwärts prüfen.
- [ ] Einstellungen per Tastatur öffnen und schließen. Level-Sichtbarkeit und Soundboard-Lautstärke einstellen und nach erneutem Laden vergleichen.
- [ ] Voice beitreten und eine Bildschirmfreigabe starten. Einen Hauptbereich und Jugendwort öffnen. Den laufenden Voice-Raum und die Freigabe prüfen.
- [ ] Chat-Suche bei einer älteren Nachricht öffnen und schließen. Beim Nachladen älterer Nachrichten die Leseposition beobachten.
- [ ] Im kurzen Querformat alle Admin-Kategorien erreichen. Im Voice-Raum das Panel „Noch keine Sounds“ öffnen.

Die persönliche Abnahme, physische Mobilgeräte, Safari und Firefox, reale Bildschirmtastaturen, eine Prüfung mit Screenreader und externe TURN-Verbindungen stehen aus. Für eine Produktionsfreigabe sind außerdem das geschützte Staging, Atlas-Zugang und Backup mit Wiederherstellungsprüfung, Rotation historisch offengelegter Zugangsdaten, die verifizierte produktive Admin-ID sowie die Registrierungspolitik offen. Der produktive XP-Reset braucht eine eigene Freigabe. Der Status von Render und Auto-Deploy wurde in dieser lokalen Phase nicht abgefragt. [Release-Checkliste](release-2.0.0.md)
