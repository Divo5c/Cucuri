# Cucuri Render-Production-Deploy (nur nach expliziter Freigabe).
# Verwendung: .\scripts\render-production-deploy.ps1
# Bricht bei JEDER fehlgeschlagenen Prüfung mit STOPP ab, ohne zu deployen.
$ErrorActionPreference = "Stop"

function Fail($msg) { Write-Host "STOPP: $msg" -ForegroundColor Red; exit 1 }
function Require-Key {
    if ([string]::IsNullOrWhiteSpace($env:RENDER_API_KEY)) { Fail "RENDER_API_KEY ist nicht gesetzt (siehe docs/render-setup.md)" }
    return $env:RENDER_API_KEY
}

# 1. Key vorhanden?
$apiKey = Require-Key
$headers = @{ Authorization = "Bearer $apiKey"; Accept = "application/json"; "Content-Type" = "application/json" }

# 2. Working Tree sauber?
$status = git status --short
if ($status) { Fail ("Working Tree nicht sauber:`n" + ($status -join "`n")) }
Write-Host "Working Tree: sauber OK"

# 3. Branch main?
if (((git branch --show-current).Trim()) -ne "main") { Fail "Nicht auf Branch main" }
Write-Host "Branch: main OK"

# 4. origin/production erreichbar + Ziel-Commit eindeutig?
git fetch origin --quiet
$head = (git rev-parse HEAD).Trim()
$prod = (git rev-parse origin/production).Trim()
if ($head -ne $prod) { Fail "HEAD ($head) != origin/production ($prod)" }
Write-Host "Ziel-Commit: $head OK"

# 5./6. Service + Branch prüfen
try {
    $services = Invoke-RestMethod -Uri "https://api.render.com/v1/services?limit=20" -Headers $headers -TimeoutSec 20
} catch { Fail "Render API Fehler: $($_.Exception.Message)" }
$cucuri = @($services | Where-Object { $_.service.name -eq "cucuri" })
if ($cucuri.Count -eq 0) { Fail "Service 'cucuri' nicht gefunden" }
$svc = $cucuri[0].service
if ($svc.branch -ne "production") { Fail "Service-Branch '$($svc.branch)' != 'production'" }
Write-Host ("Service: {0} ({1}) Branch production OK" -f $svc.name, $svc.id)

# 7. Explizite Bestätigung
Write-Host ""
Write-Host ("Deploye Commit {0} auf Service {1} (production)?" -f $head, $svc.name) -ForegroundColor Yellow
$answer = Read-Host "Wirklich deployen? (JA zum Bestätigen)"
if ($answer -ne "JA") { Fail "Abgebrochen (kein JA)" }

# 8./9. Deploy starten + ID erfassen
try {
    $dep = Invoke-RestMethod -Method Post -Uri ("https://api.render.com/v1/services/{0}/deploys" -f $svc.id) -Headers $headers -Body (@{ clearCache = $false } | ConvertTo-Json) -TimeoutSec 30
} catch { Fail "Deploy-Start fehlgeschlagen: $($_.Exception.Message)" }
$depId = $dep.deploy.id
Write-Host "Deploy gestartet: $depId"

# 10. Auf Abschluss warten (max ~10 Min)
$deadline = (Get-Date).AddMinutes(10)
do {
    Start-Sleep -Seconds 20
    try {
        $st = Invoke-RestMethod -Uri ("https://api.render.com/v1/services/{0}/deploys/{1}" -f $svc.id, $depId) -Headers $headers -TimeoutSec 20
    } catch { Write-Host "Status-Abfrage Fehler, warte weiter..." -ForegroundColor Yellow; continue }
    $status = $st.deploy.status
    Write-Host "Status: $status"
} while (($status -notin @("live", "deactivated", "failed", "canceled")) -and ((Get-Date) -lt $deadline))
if ($status -ne "live") { Fail "Deploy endete mit Status: $status" }

# 11./12. Finaler Status + Healthcheck
$url = $svc.serviceDetails.url
if ([string]::IsNullOrWhiteSpace($url)) { Fail "Keine Service-URL bekannt" }
try {
    $r = Invoke-WebRequest -Uri "$url/" -TimeoutSec 30 -UseBasicParsing
    if ($r.StatusCode -ne 200) { Fail "Healthcheck HTTP $($r.StatusCode)" }
} catch { Fail "Healthcheck fehlgeschlagen: $($_.Exception.Message)" }
Write-Host "FINAL_STATUS: LIVE ($url) Commit $head"
