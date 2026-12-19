# Datenbank-Altbestände

Phase 2 hat die aktive Anwendung umgestellt. Bestehende Datenbestände bleiben aufbewahrt. Der Server führt zur Umstellung keine Schreibmigration, keinen XP-Reset und keine automatische Bereinigung aus.

| Datenbestand | Früherer Inhalt | Spätere Prüfung nach Freigabe |
| --- | --- | --- |
| `users.coins` | Kontostand | Feld bei betroffenen Altdokumenten prüfen. |
| `users.inventory` | Artikel und Mengen | Feld bei betroffenen Altdokumenten prüfen. |
| `users.lastWorldPos` | Koordinaten, Zone, Raum und Ebene | Feld bei betroffenen Altdokumenten prüfen. |
| `users.hunger`, `users.hungerUpdatedAt`, `users.bitten` | Hungerstatus, Aktualisierungszeit und Status des Weltereignisses | Felder bei betroffenen Altdokumenten prüfen. |
| `citystates` | Finanzierungsstand und personenbezogene Projektbeiträge | Collection und etwaige Backups anhand der Aufbewahrungsregeln prüfen. |

`users.xp` bleibt produktiv. Die Levelberechnung und Rangschwellen bleiben bestehen. Die Collections `users`, `messages` und `voicerooms` werden weiterhin aktiv verwendet. Laufende Aufträge, Positionsmeldungen und Bodenobjekte lagen im Arbeitsspeicher und brauchen keine Datenbankmigration.

Die Projektleitung entscheidet vor einer späteren Bereinigung über betroffene Umgebungen, Datenaufbewahrung, Backups, Freigabe und Wiederherstellung. Es wurde kein Produktionsbestand abgefragt.
