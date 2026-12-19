# Cucuri 2.0.0 · Soundboard in Voice

## Veröffentlichungsstand

Die reguläre Soundbibliothek ist leer. Das Soundboard zeigt eine Wellenform und den Text **„Noch keine Sounds“**. Suche, Kategorien, Favoriten und die Wiedergabemodi werden bei leerem Katalog ausgeblendet. Lautstärke und Stummschaltung bleiben einstellbar. Die zehn früheren synthetischen MP3-Dateien und ihr Generator wurden entfernt. Die frühere Galerie mit gefüllter Bibliothek dokumentiert einen Zwischenstand.

Die Wellenform neben der Bildschirmfreigabe öffnet das Soundboard in Chat, Kalender und Games Hub. Auf Desktop öffnet es sich neben der Voice-Steuerung, mobil am unteren Bildschirmrand. Escape schließt das Panel und setzt den Fokus bei sichtbarem Auslöser zurück. Das mobile Panel berücksichtigt reduzierte Bewegung und die Safe Areas.

## Katalog und Wiedergabe

Die regulären Einträge stehen in [lib/soundboard-catalog.js](../lib/soundboard-catalog.js). Ein Eintrag definiert eine eindeutige ID, den Anzeigenamen, die Kategorie und den lokalen Dateinamen. Farbe und SVG-Pfad für das Motiv sind optional. Der Server prüft IDs und Dateinamen beim Start. Der Browser erhält die Metadaten nach der Anmeldung. Karten, Suche und Kategorien entstehen aus diesen Metadaten. Die Kategorien „Alle“ und „Favoriten“ ergänzen die Kategorien der vorhandenen Einträge. Das spätere Hinzufügen echter Effekte ist eine separate Aufgabe. Für neue Einträge gilt die bestehende Effektdauer von höchstens 1,55 Sekunden.

Der Server verwendet für Medienabruf, Raumwiedergabe und Favoriten denselben Katalog. Der Browser lädt eine Datei erst zur Wiedergabe. Die Medienroute akzeptiert ausschließlich eingetragene IDs und löst den lokalen Dateinamen serverseitig auf. Der Browser kann die Datei eine Stunde im HTTP-Cache halten. Entfernte IDs und alte Dateipfade liefern HTTP 404. Alte gespeicherte Favoriten werden beim Anzeigen gefiltert.

**Im Raum** sendet die freigegebene Sound-ID über die bestehende Socket.IO-Verbindung. Der Server liest Konto und Raum aus der aktuellen, geprüften Voice-Mitgliedschaft. Raum- und Kontoregeln werden beim Beitritt geladen. Änderungen aus dem Admin Center erreichen aktive Mitgliedschaften. Pro zugelassenem Ereignis sendet der Server höchstens an eine Verbindung je Konto im selben Raum. Für den Absender hat die auslösende Verbindung Vorrang. Die bestehende Sperrliste wird in beiden Richtungen berücksichtigt.

**Nur ich** spielt ausschließlich im aktuellen Browser und verwendet keinen gemeinsamen Raum-Cooldown. Preview und Raumwiedergabe nutzen ein lokales HTML-Audioelement. Nach Gebrauch gibt der Client das Element frei. Raum, Beitrittsversion, Ereignisnummer und Ablaufzeit verhindern veraltete oder doppelte Wiedergaben. Mikrofon- und Bildschirmtracks bleiben getrennt. Bei geteilter Tab- oder Systemausgabe entscheidet der Browser, welche lokal hörbaren Audioquellen er erfasst.

Die Favoriten liegen privat im vorhandenen Benutzerobjekt. Änderungen sind atomar und tragen eine Versionsnummer für mehrere Tabs. Lautstärke und Stummschaltung verwenden den kontobezogenen Browserschlüssel. Neue Profile starten bei 40 Prozent. Vorhandene Werte werden übernommen und zwischen Tabs desselben Browserprofils synchronisiert. Die globale Soundfreigabe und Masterlautstärke gelten weiterhin.

## Limits und Moderation

| Grenze | Regel |
| --- | --- |
| Persönliche Raumwiedergabe | 5 Sekunden Abstand und höchstens 5 erfolgreiche Wiedergaben in einem rollierenden 30-Sekunden-Fenster |
| Voice-Raum | Ein bestätigter Effekt pro 1,55 Sekunden |
| Spielanfragen | Zusätzlich höchstens 36 Socket-Anfragen je Konto pro Minute sowie das bestehende Paketlimit |
| Private Vorschau | Lokal frühestens alle 400 ms mit höchstens einem aktiven Effekt |

Ungültige IDs und abgelehnte Raumversuche verbrauchen keine persönliche Wiedergabepause. Tabs, Raumwechsel und Wiederverbindungen ändern die kontobezogenen Limits nicht. Nach einem Prozessneustart beginnen die flüchtigen Wiedergabelimits neu. Die bestehende ID-basierte Administration verwaltet Funktionsschalter, Raum- und Kontosperren über ihre protokollierten Aktionen. Eine Voice-Sperre beendet die Voice-Mitgliedschaft. Eine Kontosperre für das Soundboard kann den gerade gesendeten Effekt im jeweiligen Raum beenden. Mitglieder können das gesamte Soundboard stummschalten.

## Abnahmekriterien

- Regulärer Katalog und Bibliothek sind leer. Das Panel zeigt „Noch keine Sounds“ und behält die Lautstärkeeinstellungen. Es erzeugt keine Audioabrufe. Alte IDs, Test-IDs und Favoritenzugriffe auf entfernte Sounds werden abgelehnt. Kein Voice-Teilnehmer erhält dabei ein Playback-Ereignis.
- Die Oberfläche bleibt bei 1920, 1440, 1024, 820, 390 und 320 px sowie im mobilen Querformat bedienbar. Escape, Voice-Verbindung und Einstellungen funktionieren auch mit leerem Katalog.
- Tests mit gefüllter Bibliothek kopieren eine vorhandene WAV-Datei aus dem Spielebereich in ein temporäres Verzeichnis außerhalb von public. Nur der jeweilige isolierte Testserver lädt diesen Katalog. Der Test räumt die Dateien auf. Vorschau, Audiofortschritt im Browser, Favoriten, Moderation, Cooldowns und der 60-Sekunden-Lasttest verwenden diese Testdaten.
- Chromium prüft Browserwiedergabe und lokale WebRTC-Pfade mit synthetischen Medienquellen. Physische Geräte, externe TURN-Netze und akustische Ausgabe über Lautsprecher oder Kopfhörer sind separat abzunehmen.

## Prüfergebnisse

Der vollständige Regressionslauf mit Node 22.24.0 und isolierter MongoDB meldete **65 bestanden, 0 fehlgeschlagen und 0 übersprungen**. Er dauerte rund 3 min 23 s. Die beiden neuen Prüfungen bestätigten den leeren regulären Katalog über HTTP, Socket.IO und Chromium. In Chromium blieben beim Öffnen, Verstellen der Lautstärke und Schließen die Voice-Verbindung aktiv und die Anzahl der Soundboard-Audioabrufe bei null. Alle acht Aufnahmen der leeren Oberfläche wurden visuell geprüft.

Im laufenden Staging lieferte der Healthcheck Bereitschaft. Alte und temporäre Sound-URLs lieferten jeweils HTTP 404. Nach der Regression waren keine temporären Soundboard-Testverzeichnisse mehr vorhanden. [Lokales Staging](http://localhost:3001/)

## Lastmessung mit temporärem Katalog

30 authentifizierte Socket-Clients nutzten drei Voice-Räume. In 61,235 Sekunden akzeptierte der Server 87 Wiedergaben und lehnte 87 konkurrierende Anfragen ab. Alle 870 Zustellungen erreichten den vorgesehenen Raum. Nach dem Austritt von 29 Clients erreichte eine weitere Wiedergabe genau das noch im Raum verbleibende Konto.

Der Prozess verbrauchte 359 ms CPU-Zeit, im Mittel 0,59 Prozent eines logischen Kerns. Der RSS lag zu Beginn bei 104 MiB und am Ende bei 73 MiB. Über Engine.IO gingen 578.897 Byte vom Server zu den Clients und 7.134 Byte zurück. Die Messung erfasst Socket-Nutzdaten ohne Audio-Downloads oder WebRTC-Verkehr. Die Kapazität des Produktionshostings bleibt offen.

## Dateien

| Dateien | Aufgabe |
| --- | --- |
| public/index.html, public/soundboard.js, public/soundboard.css | Voice-Auslöser, leeres Panel, dynamische Bibliothek, Suche, Filter und Audiozustand |
| lib/soundboard-catalog.js, lib/soundboard.js, server.js | Katalog, Medienroute, Berechtigungen, Limits und Favoriten |
| test/community.test.js, test/soundboard.test.js | Leerer Veröffentlichungskatalog, temporäre Audiodateien, Browser-, Socket- und Lastregressionen |
| public/audio/soundboard/, scripts/generate-soundboard.js | Entfernte Soundboard-Dateien und entfernter Generator |
