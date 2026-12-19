# Cucuri 2.0.0 · Games Hub

## Änderungen in Phase 8E.5

Der Eintrag **Spiele** öffnet `/games` im bestehenden Cucuri-Dokument. Der Header bleibt bedienbar. `?spiel=chess` öffnet die Schachübersicht, `?neu=chess` das Erstellungsformular und `?lobby=<id>` den erlaubten Wiedereinstieg oder eine Beitrittsansicht. Die Navigation verwendet die Browser-Historie. Bei einer laufenden Partie fragt Cucuri vor dem Verlassen der Ansicht nach. Beim Wechsel in einen anderen Cucuri-Bereich läuft die Partie weiter.

Der Hub zeigt Schach als Featured-Spiel, fünf filterbare Spielcover, echte klassenöffentliche Lobbys und die eigenen Wiedereinstiege. Nur angemeldete Klassenmitglieder können Lobbys abrufen. Private Lobbys sehen Teilnehmer und Mitglieder mit gültiger Einladung. Die bestehende Inbox nimmt Einladungen an oder lehnt sie ab und führt beim Beitritt zur Lobby. Gäste behalten ihr bisheriges lokales Minispiel.

Lobbyteilnehmer sehen Host, Kapazität, Spieloptionen, Bereitschaft und Verbindungsstatus. Nur der Host startet und der Server entscheidet, wann der Start verfügbar ist. Optionen werden beim Erstellen gesetzt. Nach dem Ergebnis können Teilnehmer die Lobbybesetzung ansehen, gemeinsam eine Revanche starten oder zum Hub zurückkehren.

| Spiel | Oberfläche |
| --- | --- |
| Schach | Lokale SVG-Figuren, quadratisches Brett mit Koordinaten und eigener Farbe unten, Wahl der Bauernumwandlung, markierte legale Felder, Schach und letzter Zug. Serverbasierte Uhren, geschlagene Figuren und algebraischer Zugverlauf. |
| Vier gewinnt | Blaues 7×6-Brett mit gelben und roten Steinen, Spaltenvorschau, Fallanimation nach dem bestätigten Zug, Gewinnlinie und Remis. |
| Zeichnen & Raten | Zeichenfläche mit Pointer-Eingabe für Maus, Touch und Stift, Farbwahl, Pinselstärke, Radiergummi, Rückgängig und bestätigtes Leeren. Getrennter Ratechat mit Punkten, Rundenzähler, Uhr und Meldefunktion. Wortauswahl und Lösung richten sich nach der Spielerrolle und der Runde. |
| Schiffe versenken | Maritimes 10×10-Raster, Ausrichtung, Vorschau für freie und ungültige Platzierungen, Zufallsflotte und bestätigte Aufstellung. Eigene Flotte und Zielraster lassen sich mobil umschalten. Treffer, Fehlschüsse und versenkte Schiffe sind unterscheidbar. |
| Tic-Tac-Toe | Kompaktes 3×3-Feld mit gestaltetem X und O, Setzanimation und Gewinnlinie. Zugstatus und Remis nutzen den bestehenden Spielzustand. |

Fünf eigenständige SVG-Cover, ein SVG-Figurensatz und sechs kurze synthetisierte WAV-Dateien liegen in `public/game-assets/`. Der Spielton ist im Browser stummschaltbar und regelbar und unterliegt zusätzlich den vorhandenen Cucuri-Soundeinstellungen. Die sechs SVGs belegen zusammen 11.329 Byte, alle zwölf Assets zusammen 56.331 Byte. Die Oberfläche respektiert die Systemeinstellung für reduzierte Bewegung.

## Dateien und Schnittstellen

| Dateien | Aufgabe |
| --- | --- |
| `public/index.html`, `public/script.js`, `public/community-games.js`, `public/games.css` | Seiteneinstieg, verzögertes Laden der Spieloberfläche, Browser-Historie, Lobby, Spielzustände und responsive Darstellung. Die Spiele verwenden die bestehende Socket.IO-Verbindung und den bestehenden Soundmanager. |
| `public/class-calendar.js`, `public/community-search.js`, `public/community-chat.js`, `public/community.css` | Abstimmung der internen Navigation mit dem Kalender, Fokus und Tastaturkürzel sowie Entfernung der bisherigen Spiel-Dialogintegration. |
| `public/game-assets/`, `scripts/generate-game-sounds.js` | Eigene lokale Grafiken und reproduzierbar erzeugte Spieltöne. |
| `server.js`, `lib/game-lobbies.js`, `lib/game-rules.js` | Route und Asset-Freigabe, Lobby- und Verbindungsinformationen, Startberechtigung, Matchnummer sowie sichere Projektion bestehender Regelzustände. |
| `test/community.test.js`, `test/game-rules.test.js` | Browser-, Socket.IO-, Last- und Regeltests. |

`gameHub` liefert Hostname und eigene Teilnahme beziehungsweise Einladung ausschließlich für sichtbare Lobbys. `gameView` bleibt auf berechtigte Teilnehmer beschränkt. `gameState` liefert zusätzlich Host, Bereitschaft, Startberechtigung und Matchnummer. `gamePresence` meldet Verbindungsänderungen ohne eine neue Zugversion. Der Server verwendet weiterhin die bestehenden Regeln und Versionsprüfungen. `chess.js` prüft Schachzüge, Zeitablauf und Spielende. Jeder Spieler erhält eine eigene Projektion für Schiffe und Zeichenbegriffe. Zeichnungen werden in begrenzten Paketen übertragen und für die laufende Partie im Arbeitsspeicher gehalten.

## Betriebsgrenzen

Nach einem vollständigen Serverneustart sind alte Lobbys und Partien beendet. Beim Aufruf ihrer Adresse erklärt Cucuri den verlorenen Spielstand. Bei einem vorübergehenden Verbindungsabbruch kann ein Mitglied innerhalb des bestehenden Drei-Minuten-Fensters wieder einsteigen. Die Seite erhält die URL beim Verbindungsabbruch und lädt die erlaubte Lobby nach erneuter Anmeldung.

Die lokale Browserprüfung verwendet Chromium mit getrennten authentifizierten Kontexten und simuliert Touch sowie mobile Bildschirmgrößen. Für den Bereichswechsel bei Screen Sharing verwendet der Test eine synthetische Browser-Videoquelle. Physische Geräte, Eingabestift, Safari, Firefox, der native Bildschirmwahldialog und externe TURN-Netze sind mit diesem Lauf nicht abgedeckt. Die kurzen Lastmessungen betreffen den Cucuri-Prozess mit lokalen Socket-Clients. Sie umfassen keine physische Geräte-, Produktions- oder Dauerlast.

## Abnahme

- **59 bestanden, 0 fehlgeschlagen, 0 übersprungen.** Der vollständige Lauf mit Node 22.24.0, isoliertem MongoDB-Replica-Set und Chromium dauerte rund 3 min 24 s. 47 JavaScript-Dateien wurden syntaktisch überprüft.
- **Fünf vollständige Partien in getrennten Chromium-Kontexten.** Tic-Tac-Toe und Vier gewinnt endeten mit einer Gewinnreihe, Schiffe versenken mit versenkter Flotte, Schach mit Schachmatt und Zeichnen & Raten nach vier Runden. Für jedes Spiel starteten beide Teilnehmer danach eine Revanche. Ein weiterer Schachlauf prüfte eine private Einladung, die Bauernumwandlung und den erneuten Einstieg nach Trennung.
- **Visuelle Prüfung bei 1920, 1440, 1024, 820, 390 und 320 px.** Die Galerie enthält 23 Vorher- und 34 Nachher-Aufnahmen, darunter die Zeichenfläche im Querformat. Mobile Ansichten aller Spiele wurden gerendert.
- **Lokales Staging.** `/games`, der Healthcheck und Stichproben der lokalen SVG- und WAV-Dateien antworteten erfolgreich. Die Vorschau läuft mit der isolierten Testdatenbank. [Games Hub auf localhost](http://localhost:3001/games)

## Lokaler Lastlauf

30 authentifizierte Socket-Clients spielten parallel acht Tic-Tac-Toe- und sieben Vier-gewinnt-Partien bis zum Ergebnis. Das Messfenster begann nach der Anmeldung und enthielt die Erstellung und Besetzung der Lobbys, Bereitschaft, Start, Zustandsabrufe und alle Züge.

| Dauer | Server-CPU | Server-RSS | Server → Clients | Clients → Server |
| ---: | ---: | ---: | ---: | ---: |
| 207 ms | 312 ms CPU-Zeit | 96 → 101 MiB | 1.326.318 Byte | 19.858 Byte |

Die CPU-Zeit summiert Threads des App-Prozesses. 312 ms in 207 ms Messdauer entsprechen rund 1,51 logischen Kernen in dieser kurzen Spitze. Die Bytezahlen erfassen Engine.IO-Nutzdaten ohne TCP-, HTTP- oder WebRTC-Verkehr. Der RSS-Wert enthält weder MongoDB noch Chromium. Die Messung belegt den parallelen lokalen Ablauf, während die Auslastung auf dem Hosting-Tarif offen bleibt.
