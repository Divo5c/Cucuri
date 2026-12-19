# Cucuri 2.0.0 · MongoDB-Zugriff und Wiederherstellung

Stand 18. Dezember 2026. Zuordnung zu den Release-Blockern [B01, B02 und B03](release-blockers.md).

## Zwei Zugriffsebenen

| Ebene | Berechtigung und Aufgaben | Stand |
| --- | --- | --- |
| Atlas-Verwaltung | Atlas-Identität mit passender Organisations- oder Projektrolle. Cluster, Datenbankbenutzer, Netzwerkregeln, Snapshots, Monitoring, Projektaktivität und Rollen. Bestehende autorisierte Administration genügt für die Projektarbeit unabhängig von der persönlichen MFA-Wiederherstellung. | Persönlicher Zugang laut Projektstand durch verlorene MFA blockiert. Projektrolle, weitere Owner, Tarif, Netzregeln, Snapshots und Logs unbekannt. |
| Datenbank | Separater Datenbankbenutzer, passende Netzwerkfreigabe und TLS. Anwendungs-CRUD und Indexanlage, Backup-Lesen, Restore und transaktionale Migration erfordern getrennt passende Rechte. | In Render existiert der Name `MONGO_URI`. Gültigkeit, Verwendung der historisch offengelegten Identität, Datenbankname und effektive Rollen unbekannt. Keine Produktionsverbindung hergestellt. |

[Atlas-Rollen und Organisationen](https://www.mongodb.com/docs/atlas/organizations-projects/) · [Datenbankbenutzer und Clusterbeschränkung](https://www.mongodb.com/docs/atlas/security-add-mongodb-users/)

## 1. Autorisierten Zugang wiederherstellen

1. Der Kontoinhaber meldet sich über die offizielle Atlas-Anmeldeseite mit seinem eigenen Konto an. Falls eingerichtet, verwendet er eine zweite angebotene MFA-Methode wie einen Sicherheitsschlüssel oder verifizierte E-Mail. Ein regulärer Passwort-Reset ersetzt den zweiten Faktor nicht.
2. Sind alle Methoden verloren, öffnet der Kontoinhaber den offiziellen MongoDB-Support-Chat über die Anmeldeseite. Eigentums- oder Identitätsnachweise gehen ausschließlich über dessen offiziellen geschützten Kanal. Passwörter, MFA-Codes und Recovery-Codes gehören weder in den Audit noch in den Chat.
3. Parallel prüft eine verantwortliche erwachsene Person, ob bereits ein autorisierter Project oder Organization Owner für das konkrete Projekt existiert. Diese Person kann mit ihrer eigenen Identität Rolle und Zugriff bestätigen und gegebenenfalls das berechtigte Konto wieder einladen. Ansprechpartner, Zuständigkeit und Backup-MFA intern festhalten.
4. Nach Wiederzugang zwei unabhängige MFA-Methoden hinterlegen. Überprüfen, wer Zugriff auf Projekt, Cluster und Render hat. Für den Release die benötigten Rollen und Zuständigkeiten intern bestätigen. [Atlas-FAQ zur Wiederherstellung](https://www.mongodb.com/docs/atlas/reference/faq/access/) · [Offizieller Kontakt](https://www.mongodb.com/company/contact) · [MFA-Methoden](https://www.mongodb.com/docs/atlas/security-multi-factor-authentication/)

## 2. Offenlegung eindämmen und Zugangsdaten rotieren

1. Mit Projekt-Owner und verantwortlicher erwachsener Person den Umfang prüfen. Historisch identifizierte Datenbankidentität im autorisierten Atlas-Inventar zuordnen. Weitere Dienste, Deploy-Konfiguration, Netzwerkfreigaben, bekannte Kopien und verfügbare Atlas-Aktivitäts- und Datenbanklogs prüfen. Veränderungen, unbekannte Anmeldungen, Datenabflüsse und Grenzen der Logs dokumentieren. Eine öffentliche Offenlegung ist belegt. Ob ein Dritter tatsächlich Zugriff hatte, bleibt offen.
2. Bei konkreten Hinweisen auf laufenden Missbrauch den alten Zugriff sofort durch die autorisierte Betriebsverantwortung eindämmen oder widerrufen, auch bei vorübergehender Nichtverfügbarkeit. Beweise und Zeitpunkte geschützt sichern. Verantwortliche erwachsene Person und gegebenenfalls Schule bzw. Datenschutzbeauftragte einbinden. Die verantwortliche Stelle bewertet Melde- und Informationspflichten nach Art. 33/34 DSGVO unter Beachtung der gegebenenfalls geltenden 72-Stunden-Frist. [Atlas-Protokollierung](https://www.mongodb.com/docs/atlas/architecture/current/logging/) · [DSGVO im EU-Amtsblatt](https://eur-lex.europa.eu/eli/reg/2016/679/oj/deu)
3. Im normalen geplanten Wechsel einen neuen, benannten, auf Cluster und Anwendungsdatenbank begrenzten Dienstnutzer mit separatem Secret bereitstellen. Seine Rechte anhand der tatsächlich benötigten Operationen einschließlich Startindizes prüfen. Backup- und Migrationsrechte separat und zeitlich begrenzt vergeben. Netzwerk so eng wie mit dem bestätigten Render-Ausgangspfad möglich begrenzen. TLS und exakte Zielumgebung verifizieren.
4. Nach separater Freigabe den neuen Wert im richtigen Render-Secret-Store hinterlegen. Vor dem Wirksamwerden prüfen, ob eine Konfigurationsänderung den alten Code neu startet oder einen Build auslöst. Den Wechsel mit dem bestehenden freigegebenen Code und einem expliziten Wartungsfenster verifizieren. Die freigegebene Funktionsprobe bestätigt Datenbankzugriff und Dienstbereitschaft mit vorgesehenem Testkonto. Werte bleiben aus Terminalausgaben und Protokollen heraus.
5. Den offengelegten Datenbankbenutzer deaktivieren oder löschen, betroffene weitere Zugangsdaten einzeln rotieren und Status im Atlas-Inventar dokumentieren. Kein Test mit dem offengelegten Wert. Beim Rückfall bleibt ausschließlich eine neue, autorisierte Identität in Verwendung.
6. Git-Historienbereinigung optional gesondert freigeben. Alle Branches, Tags, Forks, Klone, Caches und die Release-Kommunikation einplanen. Eine Bereinigung macht bereits offengelegte Zugangsdaten allein nicht wieder sicher.

## 3. Sicherung und Wiederherstellung

| Methode | Eignung und Voraussetzungen |
| --- | --- |
| Atlas-Snapshot | Projektberechtigung, bestätigter Tarif und Snapshot-Zugang. Zeitstempel und Wiederherstellbarkeit prüfen. Flex hat laut Atlas-Dokumentation automatische Snapshots. Ein kostenloser M0-Snapshot darf ohne Tarifnachweis nicht vorausgesetzt werden. Das beschriebene M0-Preview-Angebot ist optional und kostenpflichtig. |
| Logischer BSON-Dump | Offizielle Database Tools, enger Lesebenutzer und separat berechtigtes Restore-Ziel. Auf Free/Flex sind Oplog-Optionen eingeschränkt. Konsistenz über einen vereinbarten Schreibstopp einschließlich Timer, Altinstanz, Admin-Aktionen und laufender Sitzungen absichern. Restore inklusive Indexmetadaten testen. |
| Collection-spezifischer Export | Für einen genehmigten gezielten Abgleich. Bei JSON/CSV bleiben Indizes, Rollen und vollständige BSON-Semantik über einen separaten Plan abzudecken. |
| Vollständiger Restore | Neue, leere und besonders geschützte Zielumgebung. MongoDB-Version und Feature Compatibility prüfen. Quelle betreibt den Dienst erst nach geprüftem Ziel und freigegebenem Cutover weiter oder wird kontrolliert stillgelegt. |

[Backup-Methoden](https://www.mongodb.com/docs/atlas/backup-restore-cluster/) · [Free-Tarifgrenzen und Werkzeuge](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/) · [Offizielle Database Tools](https://www.mongodb.com/docs/database-tools/)

Genehmigung, Wartungsfenster, Quell- und Zielprüfung sowie Verantwortliche vor jedem Produktionsauftrag festhalten. Verschlüsselten Zielpfad und dokumentierte Schlüsselverwahrung verwenden, Zugriff auf ausdrücklich Berechtigte begrenzen, Integritätswert und Sicherungsreferenz intern festhalten. Quell- und Ziel-Collections, BSON-Typen und IDs, Counts, Unique-/TTL-/Text-Indizes sowie Stichproben prüfen. Schutz bei Wiederherstellung aufrechterhalten. Etwaige Echtdaten-Restore-Kopien verbleiben in einer gesonderten zugriffsbeschränkten Umgebung. Online-Staging nutzt ausschließlich synthetische Daten. Aufbewahrungsfrist und Löschdatum vorab mit der verantwortlichen Person festlegen, mindestens für das vereinbarte Rollback-Fenster. Temporärkopien nach Bestätigung sicher löschen und Zugriffe widerrufen.

## 4. Fallback auf ein neues autorisiertes Projekt

Ein Wechsel kommt nur mit separater Freigabe und gesichertem Quellzugang oder autorisiert nutzbarem Backup infrage. Kapazität, Transaktionen auf einem Replica Set, Datenbankversionen, Free-Quota, Durchsatz und gegebenenfalls Textindex-Kompatibilität vorab bestätigen. Ohne belegte Exportberechtigung und konsistente Sicherung bleibt die Mitnahme der Bestandsdaten offen. Ein Neustart ohne Daten wäre eine gesonderte Produkt- und Datenschutzentscheidung.

IDs exakt erhalten. Die Benutzer-IDs verknüpfen Adminrolle, XP, Kalender, Benachrichtigungen, Einladungen im Betrieb und Stimmen. Passwort-Hashes und benutzte Legacy-Felder kontrolliert übertragen. Chat, Moderation, Kalender, XP und beide Jugendwort-Datenformen prüfen. Alte Sitzungen beim Cutover gezielt widerrufen und erneuten Login vorsehen. Nach Restore Indizes, TTL-Zeitpunkte, Votes, Links zwischen Collections, Divos unveränderte ID und XP sowie Schreiboperationen unter Transaktion bestätigen. Der [technische Audit](release-readiness-audit.md) dokumentiert das lokale Schema.

Der Umzug sichert den alten Cluster nicht automatisch ab. Alter Datenbestand, Netzwerkzugang und offengelegte Zugangsdaten müssen weiter abgesichert oder autorisiert stillgelegt werden. Wenn das nicht gelingt, bleibt ein Release- und Datenschutzblocker bestehen.
