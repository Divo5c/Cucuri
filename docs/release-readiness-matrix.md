# Cucuri 2.0.0 · Readiness-Matrix

Stand 19. Dezember 2026. **NO-GO**. Die ersten Abschnitte halten historische Nachweise fest. Der Folgestand 9B.3 führt die aktuelle Bewertung. OFFEN kennzeichnet eine ausstehende Bestätigung, BLOCKIERT eine fehlende Voraussetzung und NICHT BESTANDEN einen konkreten Soll-Ist-Konflikt.

| Bereich · Voraussetzung | Status | Priorität | Nachweis | Atlas-Verwaltung | Separate Freigabe | Nächste Aktion |
| --- | --- | --- | --- | --- | --- | --- |
| Kandidat · Paket und Lockfile 2.0.0 | BESTANDEN | P1 | Manifest/Lockfile | Nein | Nein | Versionsstand im späteren Release-SHA fixieren |
| Kandidat · Feature-Bestand einschließlich leerem Soundboard | BESTANDEN | P1 | Code und lokale Suite | Nein | Nein | Bei persönlicher Abnahme gegenprüfen |
| Kandidat · World/Economy/Trash Recorder entfernt | BESTANDEN | P1 | Diff und aktive App-Pfade | Nein | Nein | Code-Rückfall besonders prüfen |
| Kandidat · Separater Downloadbereich | NICHT ANWENDBAR | P3 | Seit 8C mit Trash Recorder entfernt | Nein | Nein | Entfall im Release-Text beibehalten |
| Kandidat · Sauberer versionierter Release-SHA | NICHT BESTANDEN | P1 · B04 | 99 neue Dateien vor Audit, Live-SHA ist 1.0.0 | Nein | Ja | Manifest und kontrollierter Kandidatenbranch |
| Kandidat · Persönliche Abnahme 8E.7 | OFFEN | P1 · B09 | Lokale Checkliste vorhanden | Nein | Ja | Persönlich bestätigen |
| Tests · Unveränderte Regression | BESTANDEN | P1 | 67/67, 0 übersprungen | Nein | Nein | Auf Release-SHA wiederholen |
| Tests · Syntax und Render-Offline-Prüfung | BESTANDEN | P1 | 48 Dateien, acht Offline-Prüfungen | Nein | Nein | CI-Nachweis ablegen |
| Tests · npm audit gesamt und Produktion | BESTANDEN | P1 | Je 0 Funde und Exitcode 0 | Nein | Nein | Für Release-SHA erneut prüfen |
| Tests · Zielruntime im Zielsystem | OFFEN | P1 · B10 | Audit Node 24, Ziel 22.24.0 | Nein | Für Zielumgebung | Ziel-Node in CI und Staging |
| Tests · Visueller und Tastaturstand | BESTANDEN | P2 | 451 dokumentierte Bilder aus 8E.7 und erneute Browserregression | Nein | Nein | Persönliche Abnahme bleibt separat |
| Tests · Kontrast, Screenreader und native Bedienung | OFFEN | P2 · B11 | axe ohne bestätigte Verstöße, manuelle Lücken | Nein | Abnahme | Testlücken schließen |
| Tests · Geräte und Firefox/Safari | OFFEN | P1 · B06 | Chromium-Simulation | Nein | Staging | Physische Matrix abnehmen |
| Tests · Lokale Socket-Last | BESTANDEN | P2 | 30 Clients, 61,374 s, 870 Zustellungen, 0 Fehler | Nein | Nein | Produktionsnahe Messung separat |
| Tests · Zielkapazität und Neustart unter Last | OFFEN | P2 · B13 | Render-Quoten und DB-Messung am Ziel offen | Nein für Staging | Ja | Cold Start, Logs und Last im Staging |
| Sicherheit · Alte Zugangsdaten autorisiert zugeordnet und widerrufen | BLOCKIERT | P0 · B01 | Öffentliche Git-Historie, kein Widerrufnachweis | Ja | Ja | Altidentität prüfen und widerrufen |
| Sicherheit · Neue minimale Dienstidentität und Netzschutz | BLOCKIERT | P0 · B01 | Live nur Variablenname sichtbar | Ja | Ja | Rotations- und Netzwerkplan abnehmen |
| Sicherheit · Aktueller Kandidat Secret-Erstprüfung | BESTANDEN | P2 | Pfadbasierter Scan, Test-URI und ignorierte lokale Datei | Nein | Nein | Vollständigen Freigabescan durchführen |
| Sicherheit · Incident-Triage | OFFEN | P0 · B01 | Kein Prüfungsergebnis zu Drittzugriff | Ja für Atlas-Nachweise | Rollenklärung | Verantwortliche Person einbinden |
| Sicherheit · Legitime Atlas-Verwaltung | BLOCKIERT | P0 · B01 | MFA-Verlust nach Projektstand, keine verifizierte Alternativrolle | Ja | Kontoinhaber | Offizieller Support oder bestehender Owner |
| Datenschutz · Geschlossene/Einladungsregistrierung | NICHT BESTANDEN | P0 · B03 | 2.0-Default offen, Live-Zielzustand ungeprüft | Indirekt für DB-Ziel | Ja | Beschluss und Nachweis vor Freigabe |
| Datenschutz · Rollen, Löschprozess und Rechtsseiten | OFFEN | P0 · B03 | Teilbereinigung und offene Betreiberentscheidungen | Teilweise | Ja | Verantwortlichkeit und fristgerechte Löschung abnehmen |
| GitHub · Sichtbarkeit, Branches, Schutzstatus erfasst | BESTANDEN | P1 | Remote- und API-Metadaten | Nein | Nein | Fund in Release-Entscheidung einbeziehen |
| GitHub · Geschützte Kandidatenfreigabe und grüne CI | NICHT BESTANDEN | P1 · B04 | Kein Schutz gemeldet, 0 Workflows/Runs | Nein | Ja | Nach Freigabe Review/CI und Schutzregeln |
| Render · Auto-Deploy aus | BESTANDEN | P1 | Autorisiertes GET meldet off/no | Nein | Nein | Vor jedem freigegebenen Push erneut prüfen |
| Render · Live-Build, Start, Health und Variablen | NICHT BESTANDEN | P1 · B05 | Live weicht vom Blueprint ab | Teilweise für Credentials | Ja | Gesicherten Konfigurationswechsel vorbereiten |
| Datenbank · Verifiziertes Produktionsbackup | BLOCKIERT | P0 · B02 | Tarif, Rollen und Sicherung unbekannt | Ja für Atlas-Backup, logisch ggf. nein | Ja | Freigegebene konsistente Sicherung |
| Datenbank · Verifizierter Restore und kompatibler Rückfall | BLOCKIERT | P0 · B02 | Kein Produktions-Restore-Rehearsal | Je nach Verfahren | Ja | In isoliertem gesichertem Ziel erproben |
| Datenbank · Divos Produktions-ID bestätigt | BLOCKIERT | P1 · B05/B07 | Nur synthetisch und im Code geprüft | Nein bei bestehender zugelassener DB-Rolle | Ja | Konto-ID und Ziel zuordnen |
| XP · Transaktion, Idempotenz und Restore lokal | BESTANDEN | P1 | Synthetische Migrationstests | Nein | Nein | Freigegebene Produktionsparameter getrennt halten |
| XP · Freigegebenes Wartungsfenster und finaler Plan | BLOCKIERT | P1 · B07 | Backup, ID, Schreibstopp, Dry-Run fehlen | Je nach Bereitstellung | Ja | Erst nach Backup und ID aufnehmen |
| Jugendwort · Frist, Geheimhaltung und Finalisierung im Code | BESTANDEN | P1 | Code und lokale Regression | Nein | Nein | Tatsächlichen Eventzustand nach separater Freigabe prüfen |
| Jugendwort · Releasefenster vor Frist oder Terminentscheidung | OFFEN | P1 · B08 | 23.12.2026 18:00 MEZ, 1.0 ohne 8c-Event | Nein für Entscheidung | Ja | Termin oder Umgang mit Ablauf beschließen |
| Staging · Lokale Isolation und Healthcheck | BESTANDEN | P1 | Loopback-Primary und localhost HTTP 200 | Nein | Nein | Für persönliche Abnahme verfügbar |
| Staging · Geschützter Online-Dienst | OFFEN | P1 · B06 | Kein bestätigtes getrenntes Online-Staging | Nein für Produktions-Atlas | Ja | Schutz und Quota klären, Synthetik verwenden |
| Voice · Lokales Signaling und zwei Zuschauer | BESTANDEN | P1 | Browser-WebRTC und Socket-Regressionen | Nein | Nein | Externe Netze getrennt prüfen |
| Voice · Externe TURN- und Gerätefreigabe | OFFEN | P1 · B06 | Kein bestätigter Relay-Nachweis | Nein | Ja | Relay über zwei Netze nachweisen |
| Betrieb · Release-Dokumente und Artefaktgrenzen | OFFEN | P2 · B12 | Historische Angaben und aktueller Live-Stand differieren | Nein | Vor Inbetriebnahme | Korrekturen aus Audit übernehmen |

**Abdeckung.** 38 Zeilen, davon 37 anwendbar und 15 bestanden. Das sind **40,5 %** der anwendbaren Prüfungen. Die Quote zählt jede Zeile einfach und misst nur den Nachweisstand. Offene kritische Blocker entscheiden unabhängig davon über die Freigabe.

## Folgestand 9B.1

Die 38 ursprünglichen Voraussetzungen stehen oben als 9A-Nachweis. Die folgenden Prüfpunkte messen die zusätzlich abgeschlossenen lokalen Teilaufgaben. Offene Produktionsprüfungen behalten ihren Status.

| Bereich · Voraussetzung | Status | Priorität | Nachweis | Atlas-Verwaltung | Separate Freigabe | Nächste Aktion |
| --- | --- | --- | --- | --- | --- | --- |
| Lokal · Geschlossener Registrierungsfallback | BESTANDEN | P0 · B03 | Normale Mitgliedsanmeldung und Ablehnung neuer Registrierung in isolierter DB | Nein | Für öffentlichen Betrieb | Effektiven Produktivmodus und Einladungsausgabe bestätigen |
| Lokal · Transaktionale Löschung und Anonymisierung | BESTANDEN | P0 · B03 | Erfolgsprobe und erzwungene DB-Ablehnung ohne Teiländerungen | Nein | Für echte Daten | Verfahren zu Altbestand, Moderation und Backups entscheiden |
| Lokal · Fail-closed Sitzungen und gehostete Pflichtkonfiguration | BESTANDEN | P1 · B05/B14 | Lokale Tests für Widerrufsfehler, Tabs, Restart, Admin-ID und Origin | Nein | Für Konfigurationswechsel | Gehostete Eininstanz-Regeln abnehmen |
| Lokal · BSON-Restore und Wiederanlauf | BESTANDEN | P0 · B02 | Synthetisches V1-/V2-Abbild, frischer Start, 503 → 200 nach Init-Fehler | Nein | Für Produktivbackup | Autorisierten Produktions-Restore gesondert nachweisen |
| Lokal · Kandidatenscan und Freigabeplan | BESTANDEN | P1 · B04/B15 | Dateimanifest, automatischer Scan und CI-Plan | Nein | Für GitHub | Review-Branch, Schutzregeln und exakter CI-SHA |
| Lokal · Node-Ziel und Offline-Build | BESTANDEN | P1 · B10/B16 | 72/72 unter 22.24.0, npm-Cache-Build, sechs Produktionsmodule laden | Nein | Für Render | Zielbuild und freigegebenen Rückfallstand verifizieren |
| Lokal · Gemischte Fünf-Minuten-Last | BESTANDEN | P2 · B13 | 301,232 s unter Node 22, 30 synthetische Clients, keine Fehler, zehn Reconnects, sechs Reminder und Lobby-Bereinigung | Nein | Für Online-Staging | Relay und Hosting unter Zielbedingungen messen |

**Aktualisierte lokale Abdeckung.** 22 von 44 anwendbaren Prüfungen sind nachgewiesen (**50,0 %**). Eine der insgesamt 45 Prüfungen ist nicht anwendbar. Die 22 Nachweise sind 15 Ausgangsnachweise aus 9A und sieben neue lokale Teilnachweise. **NO-GO** bleibt wegen der drei offenen P0-Befunde bestehen.

## Folgestand 9B.2

| Bereich · Voraussetzung | Status | Priorität | Nachweis | Atlas-Verwaltung | Separate Freigabe | Nächste Aktion |
| --- | --- | --- | --- | --- | --- | --- |
| Neuer Testcluster · TLS, Ziel, Rolle und Replica Set | BESTANDEN | P1 | Bestätigter SRV-Host, `cucuri`, `readWrite` nur dort, Primary mit drei Mitgliedern und leerer Ausgangsbestand | Nein | Für Produktion | Produktivziel und Netzwerk separat prüfen |
| Neuer Testcluster · Transaktionen, Schema und Indizes | BESTANDEN | P1 | Synthetischer Startbestand, Einladung, Löschung sowie sechs Unique-, Text- und TTL-Indizes geprüft | Nein | Für Produktion | Sauberen Produktions-Namespace und Backup-Restore planen |
| Lokale Atlas-Vorschau · Funktionsprobe und Neustart | BESTANDEN | P1 | Port 3002 mit synthetischen Daten, authentifizierte Funktionen und Persistenz nach Neustart. Port 3001 bleibt isoliert erreichbar. | Nein | Für Online-Staging | Online-Zugangsgrenze und externe Geräteprüfung bleiben offen |

Damit sind **25 von 47 anwendbaren Prüfungen** nachgewiesen (**53,2 %**). Der Nachweisstand für die drei P0-Befunde aus 9A bleibt unverändert. **NO-GO.** [Atlas-Integrationsbericht](atlas-integration.md)

## Folgestand 9B.3

| Bereich · Voraussetzung | Status | Priorität | Nachweis | Atlas-Verwaltung | Separate Freigabe | Nächste Aktion |
| --- | --- | --- | --- | --- | --- | --- |
| Datenbank · Fresh Start und ID-gebundener Bootstrap lokal | BESTANDEN | P1 · B05 | Leere synthetische DB, Level 1, Ablehnung der zweiten Einrichtung, verifizierte Admin-ID und acht Admin-Bereiche in Chromium | Nein | Für Produktion | Neuen Produktions-Namespace und Divos dortige ID bestätigen |
| Datenschutz · Manuelle Freigabe lokal | BESTANDEN | P0 · B03 | Geschlossener Start, wartendes Konto ohne Sitzung, ID-gebundene Freigabe, anschließend Login | Nein | Für Produktion | Prozess durch verantwortliche erwachsene Person freigeben lassen |
| Jugendwort · Explizite Veröffentlichung und sieben Tage lokal | BESTANDEN | P1 · B08 | Synthetische Parallel-, Neustart- und Fristtests, gleiche Kandidaten und 7c-Archiv | Nein | Für Veröffentlichung | Nach ausdrücklicher Freigabe einmalig starten |
| Staging und CI · Zugriffsschutz und Kandidatenprüfungen lokal | BESTANDEN | P1 · B04/B06 | HTTP-, REST-, WebSocket- und Engine.IO-Prüfungen sowie Syntax-, Secret- und Manifestprüfung | Nein | Für GitHub und Render | Geschütztes Staging und grüne CI am freigegebenen SHA nachweisen |

Die beiden historischen XP-Prüfpunkte sind für den aktuellen Release **NICHT ANWENDBAR**. Alle Konten werden neu erstellt und beginnen auf Level 1. Die frühere Fristentscheidung ist durch die einmalige Publikationsfreigabe ersetzt. Diese Freigabe steht weiterhin **OFFEN**. Divos Produktions-ID bleibt **BLOCKIERT**, bis der neue Bootstrap ausdrücklich freigegeben und ausgeführt wurde. Die tatsächliche Produktionsregistrierung und Datenschutzfreigabe bleiben ein eigenständiges P0-Gate.

**Aktuelle Abdeckung.** 28 von 49 anwendbaren Prüfungen nachgewiesen (**57,1 %**). Gegenüber 9B.2 entfallen zwei anwendbare XP-Prüfungen, davon eine zuvor bestanden. Vier lokale Nachweise kommen hinzu. Insgesamt sind 52 Prüfpunkte dokumentiert, davon drei aktuell nicht anwendbar. Die offenen P0-Befunde aus 9A bleiben bestehen. [Einrichtung, Testmatrix und Freigabegrenzen](online-staging.md)

## Folgestand 9B.4

Render bestätigte erneut den Produktionsbranch `production`, Free, Frankfurt und Auto-Deploy aus. Die Sicherheitsprüfung des öffentlichen Review-Kandidaten ersetzt private Betreiberangaben durch Staging-Hinweise und nutzt ausschließlich einen synthetischen Kalenderdatensatz. Die geplante Atlas-Dienstidentität und der Namespace sind fest getrennt. Die Matrix wertet tatsächliches Online-Staging und externe Geräte erst nach der Abnahme. [Prüf- und Einrichtungsdetails](online-staging.md)

## Aktuelle Einordnung 9C

| Prüfpunkt | Priorität | Stand und Freigabegrenze |
| --- | --- | --- |
| B01 · Alt-Atlas und historische Secrets | P0 | **BLOCKIERT.** Wiederhergestellter Owner-Zugang und Widerruf sind unbelegt. Der Fresh Start sichert die Altumgebung nicht ab. |
| B02 · Altbestand, Backups und Restore | P0 | **BLOCKIERT.** Entscheidung zum Altbestand und freigegebener Produktions-Restore-Nachweis fehlen. Synthetisches Restore ist historisch belegt. |
| B03 · Verantwortlichkeit und Rechtsseiten | P0 | **BLOCKIERT.** Persönliche Designabnahme liegt vor. Datenschutzfreigabe durch die verantwortliche erwachsene Person und produktive Betreiberangaben stehen aus. |
| B04/B15 · Release-SHA, CI, Branchschutz und Secret-Management | P1/P3 | CI am bisherigen Review-SHA und Kandidatenscan belegt. Produktions-Branchschutz, Freigabe des finalen SHA und Secret-Ablage im Produktivziel separat nachweisen. |
| B05/B10/B16 · Produktion, Divo und Node | P1/P3 | Staging-Profil und Node-Ziel erprobt. Produktivrolle, produktive Divo-ID, exakte HTTPS-Origin, Secret-Store und sicherer Rückfallstand fehlen. |
| B06/B11/B13 · Staging, Geräte und Kapazität | P1/P2 | Geschütztes Online-Staging am Ausgangs-SHA `e03225c` und lokale Browserregression bestätigt. Physische Geräte, Firefox/Safari, manuelle Accessibility, zwei getrennte Netze, externer TURN und Kapazität im Ziel bleiben offen. |
| B07/B14 · XP- und Kontenmigration | P1/P2 | Migration entfällt wegen frischer Konten. Altbestand bleibt gesondert geregelt. Sitzungswiderruf und Neustart weiter im Ziel prüfen. |
| B08/B09 · Jugendwort und Abnahme | P1 | Persönliche Designabnahme laut Projektleitung abgeschlossen. Die offizielle Sieben-Tage-Abstimmung erfordert eine neue Freigabe. |
| B12 · Operatives Runbook | P2 | [Produktionsablauf](production-cutover-9c.md) ergänzt. Vor dem Cutover Werte und Zuständigkeiten am Ziel bestätigen. |

**Produktion bleibt NO-GO.** Die Staging-Funktionsprüfung und der CI-Nachweis für die Kalenderbeschriftung werden getrennt vom historischen Gesamtstand geführt.
