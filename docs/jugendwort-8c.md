# Jugendwort der 8c · 2026/27

Divo startet die Abstimmung erst nach ausdrücklicher Freigabe der Veröffentlichung über **Jugendwort → Abstimmung starten** im Admin Center. Vor dem Start bleibt der Countdown verborgen. Die Abstimmung endet sieben Tage nach der atomar in MongoDB gespeicherten Startzeit. Der Browser zeigt die Frist in deutscher Zeit an.

- `GET /api/jugendwort` liefert angemeldeten Konten Kandidaten, Frist, Serverzeit, Status und das 7c-Archiv. Das Archiv enthält **Trei mit 6 Stimmen**. Die Gastansicht erhält ausschließlich den Anmeldehinweis.
- `GET /api/jugendwort/ballot` liefert einem angemeldeten Konto ausschließlich die eigene Wahl und den Status. Erst nach dem Abschluss enthält die Antwort zusätzlich das aggregierte 8c-Endergebnis. Bei Gleichstand werden alle Erstplatzierten aufgeführt. Bei null Stimmen bleibt die Gewinnerliste leer.
- `PUT /api/jugendwort/ballot` akzeptiert ausschließlich `candidateId`. Eine gültige Anfrage vor der Frist ersetzt die eigene Auswahl. Der Server bezieht die Benutzer-ID aus dem gültigen Bearer-Sitzungstoken. Die bisherigen Ergebnis- und Admin-Routen sind entfernt. Es gibt keine Abstimmungsergebnisse über Socket.IO.

Die Event-ID `jugendwort-8c-cucuri-2` ist der Primärschlüssel in `jugendwort_events`. MongoDB speichert `opensAt` und `closesAt` dauerhaft und jede Stimme unter der verifizierten Benutzer-ID. Gleichzeitig eingehende Änderungen derselben Person ersetzen denselben Eintrag. Der zuletzt in der Datenbank übernommene Schreibvorgang gilt. Ein erneuter Startversuch ändert die Zeitwerte nicht. Frühere Stimmen und historische Felder in `users` verbleiben in ihrem Datenbestand.

MongoDB prüft die Frist bei jeder Änderung anhand seiner Serverzeit. Ein periodischer Abschlusslauf und jede Statusabfrage können den Datensatz bei fälliger Frist abschließen. Abschluss und Stimmabgabe betreffen dasselbe Dokument. Fällt das Hosting aus, gilt die Frist weiter und der erste Abschlusslauf oder Abruf nach dem Neustart stellt den Endzustand her. Der Countdown im Browser dient der Anzeige.

Das Modell ist für die Abstimmung einer Klasse ausgelegt. Der Abschluss veröffentlicht keine Benutzer-IDs. Historische Stimmen bleiben im Eventdatensatz, auch wenn Konten später gelöscht werden. Maßgeblich sind die Regeln zur Aufbewahrung des Abstimmungsbestands. Die Gewinneranimation wird einmal pro Event und Browser gespeichert. Browser-Autoplay kann den Ton unterdrücken. Bei reduzierter Bewegung wird das Endergebnis sofort angezeigt.
