# Render-Betrieb für Cucuri

## Plan und Konfiguration

Der Produktions-Blueprint hält den bestehenden Free-Tarif, Region Frankfurt und Branch `production` fest. Build und Start lauten `npm ci --omit=dev` und `npm start`. Der Healthcheck ist `/healthz`. Die Anwendung meldet Bereitschaft nach Datenbankverbindung, verifiziertem Fresh-Start-Admin und Initialisierung ihrer Indizes und Grundzustände. Die Konfiguration des eigenen Online-Stagings steht separat in `render.staging.yaml`. [Einrichtung und externe Testmatrix](online-staging.md)

`autoDeployTrigger: "off"` ist im Blueprint festgelegt. In Phase 9A meldete Render lesend `off/no`, abweichend vom älteren Stand aus Phase 8A. Vor dem ersten freigegebenen Push im Dashboard erneut bestätigen. Build, Start und Healthcheck wichen bei der letzten Abfrage noch vom Blueprint ab. Die Live-Checkliste steht beim [lokalen Hardening](local-release-hardening.md#render-checkliste-zur-späteren-freigabe).

| Name | Zweck |
| --- | --- |
| `NODE_VERSION` | Im Blueprint festgelegte Node-Laufzeit 22.24.0 |
| `PORT` | Render stellt den Webservice-Port bereit |
| `MONGO_URI` | SRV-URI für das bestätigte leere Produktionsziel, mit Datenbank `cucuri` und eigener Dienstidentität `cucuri_prod` |
| `CUCURI_ATLAS_HOST` | Erwarteter SRV-Host, unabhängig von der URI im Atlas-Inventar verifiziert |
| `CUCURI_HOST_PROFILE` | `production` für den Produktionsdienst und `staging` für den getrennten synthetischen Dienst |
| `CORS_ORIGIN` | Exakte freigegebene HTTPS-Origin |
| `CUCURI_ADMIN_USER_ID` | MongoDB-ID des separat bestätigten Divo-Kontos aus dem einmaligen Bootstrap |
| `CUCURI_STUN_URL` | Optionaler STUN-Dienst |
| `CUCURI_TURN_URLS`, `CUCURI_TURN_SECRET` | Optionaler Relay, beide Werte gemeinsam setzen |
| `RENDER_API_KEY` | Nur für den separat freigegebenen Bedienprozess. Umfang auf den beabsichtigten Servicezugriff begrenzen und Werte aus der Kommandozeile, Git und Logs fernhalten |

## Lokale Prüfungen ohne Render

- `./scripts/render-production-check.ps1` zeigt lokalen SHA und Git-Status.
- `./scripts/render-production-deploy.ps1 -ServiceId <Dienst-ID> -CommitSha <40-stelliger-SHA>` gibt den vorgesehenen Request aus. Ohne `-Execute` findet keine Netzwerkverbindung statt.
- `./scripts/test-render-release.ps1` prüft die Sicherheitsbedingungen mit lokalen Beispieldaten.
- Für Entwicklungsabnahme ausschließlich das getrennte Loopback-Staging aus der [Release-Checkliste](release-2.0.0.md) verwenden.

## Freigegebener späterer Betrieb

1. Backups, Admin-ID, Zugangsrotation, Staging-Abnahme und den Wartungszeitpunkt anhand der [Release-Checkliste](release-2.0.0.md) bestätigen.
2. Service-ID im Dashboard und geprüften 40-stelligen Commit-SHA festhalten. `render-production-check.ps1 -CheckRemote -ServiceId <Dienst-ID>` erst nach Freigabe aufrufen. Das Skript liest Dienstkonfiguration, Free-Tarif und Auto-Deploy-Status und verlangt den geprüften Build, Start und Healthcheck.
3. Für einen freigegebenen Deploy entweder im Dashboard den konkreten Commit auswählen oder den lokalen Plan mit `-Execute` anwenden und denselben SHA interaktiv bestätigen. Der Checkout muss sauber sein und der Remote-Branch `production` muss denselben Commit führen. Das Skript überprüft Auto-Deploy erneut, übermittelt exakt den SHA als `commitId` und prüft nachher Render-Status, Commit und Healthcheck.
4. Bei einer mehrdeutigen API-Antwort oder fehlender Deploy-ID zuerst den Dienst im Dashboard prüfen. Keinen weiteren Deploy auslösen, solange der Status des ersten Aufrufs unklar ist.

Für einen Code-Rollback einen freigegebenen 2.0-SHA mit kompatiblem Schema verwenden. Eine Wiederherstellung aus dem Datenbankbackup ist ein getrennt freizugebender Vorgang. [Release-Checkliste](release-2.0.0.md)

[Blueprint-Referenz](https://render.com/docs/blueprint-spec) · [Render Deploy API](https://api-docs.render.com/reference/create-deploy) · [Render-Rollbacks](https://render.com/docs/rollbacks)
