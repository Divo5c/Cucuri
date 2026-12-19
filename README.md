# Cucuri

Deutschsprachige Community-Webapp mit Textchat, WebRTC-Voice, Profilen, Benutzerliste und XP-Fortschritt.

## Lokal starten

1. Node 22.24.x verwenden und `npm ci` ausführen. CI und Render sind auf 22.24.0 festgelegt.
2. `MONGO_URI` auf eine eigene lokale MongoDB und eine isolierte Datenbank setzen.
3. `npm start` ausführen und [Cucuri auf localhost](http://127.0.0.1:3000/) öffnen.

Für die Integrationstests `CUCURI_TEST_MONGO_URI` auf eine lokale MongoDB setzen und `npm test` ausführen. Die Tests verwenden pro Lauf eine eigene Datenbank mit synthetischen Konten.

Für die Browsertests zusätzlich `CUCURI_TEST_PLAYWRIGHT_PATH=playwright` setzen. Bei einer separat installierten Chromium-Binary steht ihr Pfad in `CUCURI_TEST_BROWSER_EXECUTABLE`. Die isolierte Vorschau läuft nach `node scripts/local-staging.cjs` unter [localhost:3001](http://localhost:3001/). Dieser Launcher und `npm test` funktionieren in PowerShell und Linux. Für lokale Admin-Tests außerhalb der Test-Suite `CUCURI_ADMIN_USER_ID` auf die verifizierte MongoDB-ID des Testkontos setzen.

[Anwendung und Schnittstellen](WEBSITE.md) · [Jugendwort der 8c](docs/jugendwort-8c.md) · [Passive XP und Test-Reset](docs/passive-xp.md) · [Gaming-Yellow-Design](docs/Design%20-%20Yellow.md) · [Datenbank-Altbestände](docs/database-legacy.md) · [Render-Betrieb](docs/render-setup.md)

[Sicherheitsbericht](docs/security-stability.md) · [Release-Checkliste und isoliertes Staging](docs/release-2.0.0.md) · [Release Notes](RELEASE_NOTES.md) · [Changelog](CHANGELOG.md)
