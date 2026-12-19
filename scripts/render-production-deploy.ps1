[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$ServiceId,
    [Parameter(Mandatory)][string]$CommitSha,
    [switch]$Execute
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/render-release-tools.ps1"
$plan = New-CucuriDeployPlan -ServiceId $ServiceId -CommitSha $CommitSha
if (-not $Execute) {
    [pscustomobject]@{ mode = 'plan'; method = 'POST'; path = $plan.path; body = $plan.body } | ConvertTo-Json -Depth 4
    return
}

$root = Split-Path -Parent $PSScriptRoot
$revision = git -C $root rev-parse HEAD 2>$null
if ($LASTEXITCODE -ne 0 -or $revision -cne $CommitSha) { throw 'Geprüfter SHA ist nicht der ausgecheckte Commit.' }
$changes = @(git -C $root status --porcelain 2>$null)
if ($LASTEXITCODE -ne 0 -or $changes.Count) { throw 'Release-Checkout ist nicht sauber.' }
$remote = git -C $root remote get-url origin 2>$null
if ($LASTEXITCODE -ne 0 -or ($remote -creplace '\.git$', '') -ine $CucuriRepository) { throw 'GitHub-Remote stimmt nicht überein.' }
$ref = git -C $root ls-remote --exit-code origin refs/heads/production 2>$null
if ($LASTEXITCODE -ne 0 -or @($ref).Count -ne 1 -or ($ref -split '\s+')[0] -cne $CommitSha) {
    throw 'Der freigegebene SHA steht nicht auf dem entfernten Branch production.'
}
$service = Invoke-CucuriRender "services/$ServiceId"
Assert-CucuriRenderService $service $ServiceId
if ((Read-Host "Zum Deploy genau den freigegebenen SHA eingeben ($CommitSha)") -cne $CommitSha) { throw 'Abgebrochen.' }
$service = Invoke-CucuriRender "services/$ServiceId"
Assert-CucuriRenderService $service $ServiceId

$deploy = Invoke-CucuriRender $plan.path -Method Post -Body $plan.body
if ($deploy.id -cnotmatch '^dep-[a-z0-9]+$') {
    throw 'Deploy-ID fehlt. Vor einem neuen Versuch den Dienst im Dashboard prüfen.'
}
$deadline = [DateTime]::UtcNow.AddMinutes(12)
do {
    $current = Invoke-CucuriRender "services/$ServiceId/deploys/$($deploy.id)"
    if ($current.status -in @('build_failed','update_failed','pre_deploy_failed','deactivated','canceled')) {
        throw "Render meldet Deploy-Status $($current.status)."
    }
    if ($current.status -eq 'live') { break }
    Start-Sleep -Seconds 10
} while ([DateTime]::UtcNow -lt $deadline)
if ($current.status -ne 'live' -or $current.commit.id -cne $CommitSha) { throw 'Der freigegebene SHA wurde nicht eindeutig live bestätigt.' }
try {
    $health = Invoke-RestMethod -Uri 'https://cucuri.onrender.com/healthz' -TimeoutSec 30 -MaximumRedirection 0
} catch { throw 'Der produktive Healthcheck ist fehlgeschlagen.' }
if ($health.ready -ne $true) { throw 'Healthcheck meldet keine Datenbankbereitschaft.' }
Write-Output "Live bestätigt: $CommitSha / $($deploy.id)"
