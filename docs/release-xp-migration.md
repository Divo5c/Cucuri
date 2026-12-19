# XP-Migration für Cucuri 2.0.0

Die Migration setzt XP, Chat-Cooldown, passive Buchungsmarke und offene Levelmeldungen aller betroffenen Konten zurück. Das anhand seiner MongoDB-ID verifizierte Divo-Konto bleibt vollständig ausgenommen. Das lokale Skript aus Phase 3 bleibt weiterhin auf seine bisherigen Testziele begrenzt. Dieses Release-Skript wird weder beim Start noch bei einem Deploy ausgeführt.

## Sicherheitsbedingungen

- Ohne `--production` akzeptiert das Skript ausschließlich explizit benannte, isolierte Loopback-Datenbanken mit Präfix `cucuri_test_` oder `cucuri_staging_`.
- Der spätere Atlas-Modus verlangt `--production`, eine TLS-SRV-URI, einen separat bestätigten Atlas-Cluster-Host und den exakten Datenbanknamen in der URI. Der Schreibmodus verlangt zusätzlich die Plan-ID, eine Backup-Referenz und die Bestätigung, dass alle XP-Schreiber gestoppt sind.
- Ein Dry-Run schreibt keine Anwendungsdaten und gibt nur Status, Anzahl und Plan-ID aus. Der Schreibvorgang berechnet den Plan in einer MongoDB-Transaktion neu. Geänderte Konten oder XP führen zum Abbruch. Die geprüfte Grenze ist 1.000 betroffene Konten und ein 8-MiB-Plan.

## Backup, Dry-Run und Ausführung

1. Zielcluster und logische Datenbank unabhängig bestätigen. Divos `_id` anhand des bestehenden Kontos verifizieren. Vor Produktionsarbeiten Genehmigung, Wartungsfenster und bewusst getrennte Migrationsberechtigung festhalten.
2. Einen verschlüsselten Atlas-Snapshot oder eine zum Tarif passende logische Sicherung erstellen. Einen Snapshot beziehungsweise Dump zuerst in einer **anderen, zugriffsbeschränkten Datenbank** wiederherstellen. Kontenanzahl, Divos XP, Stimmen, Einstellungen und erforderliche Indizes kontrollieren. Sicherungen weder nach Staging übernehmen noch in Git oder Chat ablegen.
3. Im freigegebenen Prozess `CUCURI_XP_RELEASE_URI`, `CUCURI_XP_RELEASE_DB`, `CUCURI_XP_RELEASE_DIVO_ID` und für Atlas `CUCURI_XP_RELEASE_HOST` setzen. Secret über den vorgesehenen Secret-Store zuführen. Keine Zugangsdaten als Bash-/PowerShell-Argumente oder in Terminal-Ausgaben.
4. Für einen lokalen Test `node scripts/release-xp-migration.js --dry-run` verwenden. Der später freigegebene Atlas-Aufruf ergänzt `--production`. Sobald alle Schreiber angehalten sind, finalen Dry-Run und Anzahl prüfen.
5. Für den genehmigten Schreiblauf die finale Plan-ID in `CUCURI_XP_RELEASE_PLAN`, die interne Sicherungsreferenz in `CUCURI_XP_RELEASE_BACKUP` und `CUCURI_XP_WRITERS_PAUSED=1` setzen. `--apply` ausführen, im freigegebenen Atlas-Fall erneut mit `--production`. Der dauerhafte Eintrag `release-2.0.0-xp-reset` verhindert eine zweite Ausführung. Divos unveränderte XP und die erwartete Anzahl der zurückgesetzten Konten kontrollieren, bevor XP-Schreiber zurückkehren.

Für einen später genehmigten logischen Export die offiziellen MongoDB Database Tools mit getrennten, zugriffsbeschränkten Konfigurationsdateien für Quelle und Restore-Ziel verwenden. Die Dokumentation zeigt dabei Platzhalter für die geprüften Namen und Pfade.

```text
mongodump --config <quellkonfiguration> --db <quell-datenbank> --gzip --archive=<verschluesselter-speicherpfad>
mongorestore --config <restore-konfiguration> --gzip --archive=<verschluesselter-speicherpfad> --nsInclude "<quell-datenbank>.*" --nsFrom "<quell-datenbank>.*" --nsTo "<isolierte-restore-datenbank>.*" --stopOnError
```

Die Restore-Konfiguration muss auf eine getrennte Umgebung zeigen und Berechtigungen ausschließlich dort besitzen. Den Export bei angehaltenen Schreibern erstellen und den Test-Restore gegen eine neue, leere Zieldatenbank ausführen. [Atlas-Backupoptionen](https://www.mongodb.com/docs/atlas/backup-restore-cluster/) · [mongodump](https://www.mongodb.com/docs/database-tools/mongodump/) · [mongorestore](https://www.mongodb.com/docs/database-tools/mongorestore/)

## Wiederherstellung

`--restore` verwendet dieselbe Plan-ID und Backup-Referenz. Es stellt ausschließlich die zuvor gesicherten XP-Felder wieder her und lässt Divo, Kontoprofile, neue Konten, Chat und Stimmen aus. Sobald ein betroffenes Konto fehlt oder sein XP-Zustand inzwischen geändert wurde, bricht die Wiederherstellung für alle Konten ab. Wiederholte Restore-Aufrufe bleiben wirkungslos. Der Eintrag bleibt nach dem Restore als `restored` bestehen, sodass ein späterer Start keinen neuen Reset auslöst.

Bei konkurrierenden Änderungen die Sicherung in eine separate Datenbank zurückspielen und die betroffenen XP-Felder kontrolliert abgleichen. Die Sicherung muss bis zum Ende des vereinbarten Rückfallfensters zugriffsbeschränkt aufbewahrt werden. Danach entscheidet der Betreiber über die zulässige Löschung der Datenbank-Abbilder und der externen Sicherung.
