# Gastmodus und Klassen-Zugang

Ohne gültige Sitzung erscheint die Anmeldemaske. „Als Gast fortfahren“ öffnet die Chat-Oberfläche als Vorschau. Lokale Sound-Einstellungen, Minispiel, Impressum und Datenschutz sind dort zugänglich. Chat, private Lobby, Profile, Voice, XP, Administration, Download und Jugendwort-Daten setzen eine verifizierte Anmeldung voraus.

## Öffentliche und private Daten

- Ein Gast-Socket erhält `guestActivity` mit höchstens acht Platzhaltern. Ein abgeschlossenes 15-Sekunden-Zeitfenster mit bestätigter Chat-Aktivität zählt höchstens einmal. Veröffentlichte Daten enthalten ausschließlich die Anzahl aktiver Zeitfenster im letzten Zwei-Minuten-Fenster. Vorgeschichte und einzelne Sendezeitpunkte werden für die Vorschau nicht nachgeladen.
- Eine validierte Anmeldung schaltet denselben Socket in den Mitgliederkanal. Beim Logout oder Widerruf beendet die Verbindung Voice und kehrt in den öffentlichen Socket-Kanal zurück. Der Browser leert private DOM-Inhalte und seinen Laufzeitzustand und zeigt die Anmeldemaske. Passwort-Login mit Tokenrotation, Logout und Banns entziehen betroffenen Verbindungen den Zugriff serverseitig. Externe Tokenänderungen in MongoDB werden im Mitgliederkanal periodisch geprüft.
- Voice-Signale werden ausschließlich zwischen Mitgliedern im gleichen Voice-Raum weitergeleitet. Die Voice-Konfiguration wird über den Mitglieder-Socket ausgeliefert. Die statische Auslieferung beschränkt sich auf definierte öffentliche Dateien. Download- und Jugendwort-Routen prüfen das Bearer-Token.
- IP-basierte Grenzen für API- und Downloadanfragen, Socket-Handshakes und Gastpakete ergänzen die bestehenden Login- und Registrierungslimits. Zeitfenster, Limits und Socket-Zustand liegen im Arbeitsspeicher einer Instanz. Im Render-Betrieb setzt die IP-Auswertung einen einzigen vertrauenswürdigen Reverse-Proxy direkt vor der Anwendung voraus.

## Registrierung auf berechtigte Mitglieder begrenzen

Ohne gespeicherten gültigen Modus ist die Registrierung geschlossen. Im Admin Center lässt sie sich auf Einladungen umstellen. Die lokale Vorschau kann für synthetische Konten ausdrücklich geöffnet werden. Phase 8B bindet den Verbrauch einer Einladung atomar an die Kontoerstellung. Für die Freigabe sind folgende Schritte offen:

1. Die verantwortliche Stelle legt fest, wer für die Klasse zugelassen ist und wie Einladungen verteilt werden.
2. Der Admin erzeugt einmalig verwendbare Einladungen und verteilt sie vertraulich. Cucuri speichert Prüfabdruck und Einlösestatus. Offene Codes können widerrufen werden.
3. Bestehende Konten erhalten vor dem Umschalten eine Übergangsregel. Widerruf, neu ausgestellte Einladungen und die Behandlung alter Konten brauchen einen festgelegten Moderationsprozess.

[Admin Center](admin-center.md) · [Release-Checkliste](release-2.0.0.md)
