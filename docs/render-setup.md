# Cucuri Render-Deployment-Setup (Windows)

## Benötigte Environment Variable

| Name | Zweck |
|---|---|
| `RENDER_API_KEY` | Render-API-Token (nur lesend + Deploy-Trigger, keine Secrets daraus ableitbar) |

**Sicher setzen (Windows, kein Commit möglich):**

```powershell
[System.Environment]::SetEnvironmentVariable("RENDER_API_KEY", "<DEIN-TOKEN-HIER>", "User")
```

Danach **neues Terminal** öffnen. Token bekommst du unter: Render-Dashboard → Account Settings → API Keys → New API Key.

**Wichtig für WSL/OpenCode:** Windows-User-Variablen landen NICHT automatisch in WSL. Entweder zusätzlich teilen:

```powershell
[System.Environment]::SetEnvironmentVariable("WSLENV", "RENDER_API_KEY", "User")
```

oder in WSL `~/.bashrc` exportieren (nur auf deinem PC, nie committen).

**Niemals:** Token in `render.yaml`, `DEPLOYMENT.md`, Skripte, Commits, Logs oder Terminal-Screenshots schreiben.

## Sicherer Workflow

1. `.\scripts\render-production-check.ps1` — prüft Git-Branch, Commits, Service, Branch, letzten Deploy. **Deployt nichts.**
2. Nur nach deiner expliziten Freigabe: `.\scripts\render-production-deploy.ps1`
3. Das Deploy-Skript prüft der Reihe nach: Key → Working Tree sauber → Branch `main` → HEAD == `origin/production` → Service `cucuri` → Service-Branch `production` → **fragt `JA` ab** → startet erst dann den Deploy → wartet auf `live` → Healthcheck `GET /` → meldet Ergebnis.
4. Jede fehlgeschlagene Prüfung = `STOPP`, kein Deploy.

## Regeln (verbindlich)

- Kein automatisches Deployen (niemals wegen eines Commits).
- Kein `git add -A`, kein Force-Push, kein Rebase (Skripte enthalten davon nichts).
- `origin/main` wird von keinem Skript angefasst.
- `Design.txt` wird von keinem Skript angefasst.
- MongoDB/Produktionsdaten werden von keinem Skript verändert.

## Manuell deployen (ohne Skripte)

Render-Dashboard → Service `cucuri` → Branch `production` prüfen → Manual Deploy → Deploy latest commit → warten bis Live → `https://<service>.onrender.com/` öffnen.
