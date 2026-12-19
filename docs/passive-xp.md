# Passive XP und Test-Reset

## Vergabe und Levelkurve

| Aktivität | Automatische Vergabe |
| --- | --- |
| Online | 1 XP pro voller Minute mit mindestens einer angemeldeten Verbindung. |
| Chat | 3 XP für eine vom Server angenommene und gespeicherte Nachricht. Zwischen zwei Chat-Gutschriften desselben Kontos liegen mindestens 60 Sekunden. |
| Voice | Zusätzlich 2 XP pro voller Minute mit mindestens zwei verschiedenen angemeldeten Konten im selben Voice-Raum. Die Teilnahme am Raum genügt, einschließlich Nur-Zuhören. |
| Offline | Keine XP. |

`Level = 1 + floor(max(0, kumulierte XP) / 150)`. Die nächste Schwelle vom aktuellen Level liegt bei `Level × 150 XP`. Die bisherige Kurve und die Rangschwellen bleiben bestehen. Ohne Reset entsprechen gespeicherte XP weiterhin genau denselben Leveln. Ein Level benötigt 150 Minuten reine Anwesenheit, 50 Minuten in qualifiziertem Voice inklusive Online-XP oder rechnerisch rund 25 Minuten bei fortlaufender Maximalrate von 6 XP pro Minute.

Die MongoDB-Benutzer-ID verbindet alle Tabs und Socket-Verbindungen eines Kontos. Der Server zählt Online- und Voice-Zeit separat mit einer monotonen Uhr. Verschwindet die letzte Verbindung oder fällt die Voice-Teilnahme unter zwei Konten, endet der jeweilige Zeitabschnitt. Angefangene Minuten dieses Abschnitts verfallen. Regulär schreibt der Timer alle fünf Sekunden fällige volle Minuten. Verbindungswechsel rechnen bis zum Zeitpunkt des Wechsels ab. Nach einem Neustart bleiben bereits geschriebene XP und der Chat-Cooldown erhalten. Laufende Zeitabschnitte beginnen erst mit neuer Anmeldung beziehungsweise Voice-Teilnahme. Eine einzelne Instanz ist für die Zeitmessung vorgesehen.

Chat-Cooldown und Gutschrift werden in einer MongoDB-Operation geprüft und geschrieben. Administrative XP-Änderungen und automatische Gutschriften verwenden atomare Updates. Die bestehenden Chat-Schutzregeln begrenzen Wiederholungen und Nachrichtenbursts. Kein Client-Event vergibt XP direkt. Die Voice-Vergabe verwendet ausschließlich die serverseitige Raumzugehörigkeit. Audio wird dafür weder ausgewertet noch aufgezeichnet.

Ein Levelaufstieg erzeugt eine typisierte Systemmeldung und einen Soundauftrag für höchstens einen aktiven Tab des betreffenden Kontos. Stumm- und Lautstärkeeinstellungen bleiben maßgeblich. Der Verlauf spielt keine Aufstiegsgeräusche ab. Dieselbe atomare XP-Änderung hinterlegt die ausstehende Meldung mit stabiler ID. Der Server schreibt diese ID einmal in den Verlauf und versucht fehlgeschlagene Zustellungen erneut. Bei einer unklaren Schreibbestätigung werden im laufenden Prozess auch passive XP mit demselben Buchungsschlüssel wiederholt.

## Einmaligen Reset in einer isolierten Testdatenbank ausführen

Für den geplanten Release-Reset gilt die separate [Migrationsanleitung für 2.0.0](release-xp-migration.md). Die nachfolgende Anleitung beschreibt den Test-Reset aus Phase 3.

Der Reset läuft ausschließlich über [das separate Skript](../scripts/reset-phase3-xp.js). Es lädt keine `.env`, ist in Start und Deployment nicht verdrahtet und akzeptiert nur explizit benannte Testdatenbanken auf Loopback. Produktionsdaten bleiben außerhalb dieser Ausführung. Das Divo-Konto wird über die vorab verifizierte MongoDB-`_id` geschützt. Das Skript prüft zusätzlich, dass diese ID in der Zieldatenbank zum einzigen exakten Benutzernamen `Divo` gehört.

1. Zielnamen und Umgebung prüfen, den Testserver stoppen und ein Backup der Zieldatenbank erstellen, etwa mit `mongodump` für genau diese Testdatenbank. Die Wiederherstellbarkeit mit `mongorestore` in einer **anderen** isolierten Testdatenbank prüfen. Sicherungen können Konto- und Chatdaten enthalten. Zugriff beschränken und Sicherungen aus Git fernhalten.
2. Im lokalen Testbestand den Nutzer `Divo` prüfen und ausschließlich dessen `_id` übernehmen. Keine XP-Werte, Passwörter oder Login-Tokens ausgeben.
3. `CUCURI_XP_RESET_MONGO_URI` und `CUCURI_XP_RESET_DIVO_ID` in der lokalen Prozessumgebung setzen. `node scripts/reset-phase3-xp.js --dry-run` ausführen und die Zahl der betroffenen Testkonten mit dem Testbestand abgleichen.
4. `node scripts/reset-phase3-xp.js --apply` einmal ausführen. Das Skript setzt andere Konten auf 0 XP, entfernt ihren alten Chat-Cooldown und verifiziert, dass Divos XP exakt erhalten blieben.
5. Den Dry-Run erneut ausführen und `alreadyApplied` prüfen. Im isolierten Testbetrieb mit einem zurückgesetzten Konto Level 1 und mit dem geschützten Konto den bisherigen Stand prüfen. Bei einem Teilfehler den Testserver ausgeschaltet lassen und denselben Lauf mit derselben Schutz-ID fortsetzen. Markierungen verhindern, dass bereits bearbeitete Konten erneut zurückgesetzt werden. Nach Abschluss schützt der Migrationsnachweis auch spätere XP und neu hinzugekommene Konten.
