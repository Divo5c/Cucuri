# Cucuri Render-Production-Check (nur lesend, kein Deploy).
# Verwendung: .\scripts\render-production-check.ps1
$ErrorActionPreference = "Stop"

function Fail($msg) { Write-Host "CHECK-FAIL: $msg" -ForegroundColor Red; exit 1 }

# 1. Git Working Tree sauber (Design.txt-Löschung ausgenommen ist NICHT sauber -> melden)
$status = git status --short
if ($status) { Write-Host "Working Tree (muss vor Deploy sauber sein):"; $status | ForEach-Object { Write-Host "  $_" }; }
$branch = (git branch --show-current).Trim()
if ($branch -ne "main") { Fail "Branch ist '$branch', erwartet 'main'" }
Write-Host "Branch: main OK"

# 2. Remote-Stand prüfen (nur lesend)
git fetch origin --quiet
$head = (git rev-parse HEAD).Trim()
$prod = (git rev-parse origin/production).Trim()
Write-Host "HEAD: $head"
Write-Host "origin/production: $prod"
if ($head -ne $prod) { Write-Host "HINWEIS: HEAD != origin/production (Deploy würde alten/neueren Stand nehmen)" -ForegroundColor Yellow }

# 3. Render API (nur wenn Key gesetzt, nur lesend)
$apiKey = $env:RENDER_API_KEY
if ([string]::IsNullOrWhiteSpace($apiKey)) {
    Write-Host "RENDER_API_KEY nicht gesetzt -> API-Prüfung übersprungen (siehe docs/render-setup.md)" -ForegroundColor Yellow
    exit 0
}
$headers = @{ Authorization = "Bearer $apiKey"; Accept = "application/json" }
try {
    $services = Invoke-RestMethod -Uri "https://api.render.com/v1/services?limit=20" -Headers $headers -TimeoutSec 20
} catch { Fail "Render API nicht erreichbar: $($_.Exception.Message)" }
Write-Host "Render API: OK"
$cucuri = @($services | Where-Object { $_.service.name -eq "cucuri" })
if ($cucuri.Count -eq 0) { Fail "Kein Service 'cucuri' gefunden" }
$svc = $cucuri[0].service
Write-Host ("Service: {0} id={1} branch={2} autoDeploy={3} suspended={4}" -f $svc.name, $svc.id, $svc.branch, $svc.autoDeploy, $svc.suspended)
if ($svc.branch -ne "production") { Fail "Service-Branch ist '$($svc.branch)', erwartet 'production'" }
try {
    $deploys = Invoke-RestMethod -Uri ("https://api.render.com/v1/services/{0}/deploys?limit=1" -f $svc.id) -Headers $headers -TimeoutSec 20
    $d = $deploys[0].deploy
    Write-Host ("Letzter Deploy: id={0} commit={1} status={2} updated={3}" -f $d.id, $d.commit.id, $d.status, $d.updatedAt)
} catch { Write-Host "Deploy-Historie nicht lesbar: $($_.Exception.Message)" -ForegroundColor Yellow }
Write-Host "CHECK: OK"
