# Changelog

## 2.0.0 · Release-Kandidat

### Neu

- Gaming-Yellow-Farbidentität, lokal gehostete Schriften und gemeinsame Farbtokens.
- Passive serverseitige Online-, Chat- und Voice-XP mit Cooldown und gekennzeichneten Levelmeldungen.
- Geschützte Jugendwort-Abstimmung der 8c. Der freigegebene Start eröffnet einmalig sieben Tage, in denen Mitglieder ihre eigene Stimme ändern können. Das Ergebnis erscheint nach Fristende. Das 7c-Archiv und veröffentlichbare Folgeevents bleiben erhalten.
- Bewusst wählbare Gastvorschau mit zeitlich gebündelten, anonymen Chat-Platzhaltern.
- Admin Center mit acht Kategorien, persistenter Moderation, Verwaltung von Voice-Räumen, Einladungen, Wartung und einem 90-Tage-Audit-Log.
- Meldung von Chatnachrichten und persönliche Chat- und Voice-Blockierung.
- Chat-Datumstrenner nach Berliner Kalendertag und Nachladen älterer Nachrichten aus dem vorhandenen Verlauf.
- Bildschirmfreigabe in Voice-Räumen mit Vorschau, Vollbild, optionalem Systemaudio und bis zu vier gleichzeitigen Zuschauern. Meldungen und das Beenden durch Moderatoren laufen über die bestehende Moderation.
- Chat 2.0 mit Antworten, Reaktionen, Bearbeiten, Löschen, Mentions und moderierten Pins. Die serverseitige Suche filtert nach Text, Autor und Berliner Kalendertag.
- Persönliches Benachrichtigungscenter mit einstellbaren Kategorien und tonlosem Standard. Klassenkalender mit Vorschlägen, Moderationsfreigaben und persönlichen Erinnerungen.
- Authentifizierte Multiplayer-Lobbys für Tic-Tac-Toe, Vier gewinnt, Schiffe versenken, Schach und Zeichnen & Raten. Das eigenständige Minispiel bleibt erreichbar.
- In Voice integriertes Soundboard mit leerem Startkatalog, eigener Lautstärke und Stummschaltung. Die technische Grundlage unterstützt private Vorschau, Raumwiedergabe und Sperren für Raum und Konto.
- Geschützter einmaliger Divo-Bootstrap auf einer leeren Datenbank und manuelle Freigabe neuer Konten.
- Getrennte Render-Staging-Konfiguration mit HTTPS-Zugangsschutz für Seiten, API und Socket.IO.
- GitHub Actions für Syntax, isolierte MongoDB- und Chromium-Regressionen, Secret-Scan, Dateimanifest und Abhängigkeitsprüfung.

### Geändert

- Login als Startzustand, Rückkehr zur Anmeldemaske bei Logout oder Sitzungsablauf, Anmeldung aus einer gültigen gespeicherten Sitzung.
- Lounge und Voice bleiben die zentralen Bereiche der Community. Impressum und Datenschutz stehen im Seitenfuß.
- Server prüft Adminrechte anhand der MongoDB-Benutzer-ID. Sitzungs-Tokens sind gehasht, zeitlich begrenzt und widerrufbar.
- Der Produktionsstart verwendet eine leere Datenbank. Konten, Chat, XP, Sitzungen und Stimmen aus dem alten Betrieb werden nicht übernommen.
- Jugendsprache, Chat, Profile, persönliche Lobby-Daten und Signaling werden entsprechend der jeweiligen Rolle ausgeliefert.
- Render-Blueprint behält den bestehenden Free-Tarif bei, sieht einen Lockfile-Build und `/healthz` vor und hält Auto-Deploy aus. Der lokale Deploy-Plan verwendet exakt einen freigegebenen SHA.
- Das Admin Center steuert Chat-Pins, Kalenderfreigaben, Spielmeldungen, aktive Lobbys und die sechs neuen Funktionsschalter.

### Behoben

- Einladungen werden bei einem abgebrochenen Konto-Schreibvorgang in derselben MongoDB-Transaktion zurückgesetzt.
- Doppelte Einlösung bei parallelen Registrierungen wird verhindert.
- Healthcheck wartet auf die Initialisierung von Datenbank, benötigten Indizes und Grundzustand.
- Lokaler Anwendungsstart blockiert entfernte Datenbank-URIs vor dem Verbindungsversuch.
- Sicherheitsupdates für die produktiven Abhängigkeiten aus Phase 6 bleiben enthalten.

### Entfernt

- Trash Recorder einschließlich Download, Programmdatei und Download-Route.
- Virtuelle Welt, Karten, Charaktere, NPCs, Jobs, Shops, Inventar und Wirtschaft aus der aktiven Oberfläche.
- Altes separates Admin-Panel im Chat. Frühere Socket-Clients verwenden für unterstützte Aktionen dieselben Rechte und Bestätigungen wie die neue Administration.
- Öffentlicher Standard-TURN-Zugang. Eigener TURN bleibt konfigurierbar.

## 1.0 · Vorheriger Stand

Die bisherige Cucuri-Version verband die Community-Lobby mit der virtuellen Welt, Wirtschaftssystemen und einer kleineren Administration. Die 2.0-Versionshistorie beginnt mit dem Release-Kandidaten. Frühere Entwicklungsstände bleiben in der Git-Historie nachvollziehbar.
