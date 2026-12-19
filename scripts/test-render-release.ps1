$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/render-release-tools.ps1"
$sha = '0123456789abcdef0123456789abcdef01234567'
$id = 'srv-fixture'
$checks = 0

function Assert-True([bool]$Condition, [string]$Message) {
    if (-not $Condition) { throw $Message }
    $script:checks++
}
function Assert-Rejected([scriptblock]$Action, [string]$Expected) {
    try { & $Action } catch {
        Assert-True ($_.Exception.Message -like "*$Expected*") "Unerwarteter Ablehnungsgrund."
        return
    }
    throw "Erwartete Ablehnung: $Expected"
}

$json = & "$PSScriptRoot/render-production-deploy.ps1" -ServiceId $id -CommitSha $sha | ConvertFrom-Json
Assert-True ($json.mode -eq 'plan' -and $json.body.commitId -ceq $sha -and
    $json.body.clearCache -ceq 'do_not_clear' -and $json.path -ceq "services/$id/deploys") 'Dry-Run weicht vom geprüften SHA ab.'
Assert-Rejected { New-CucuriDeployPlan -ServiceId $id -CommitSha 'latest' } 'Commit-SHA'
Assert-Rejected { New-CucuriDeployPlan -ServiceId '../other' -CommitSha $sha } 'Service-ID'
$service = @{
    id = $id; name = 'Cucuri'; repo = $CucuriRepository; branch = 'production'; autoDeploy = 'no'; autoDeployTrigger = 'off'
    serviceDetails = @{
        plan = 'free'; healthCheckPath = '/healthz'; url = 'https://cucuri.onrender.com'
        envSpecificDetails = @{ buildCommand = 'npm ci --omit=dev'; startCommand = 'npm start' }
    }
}
Assert-CucuriRenderService $service $id
Assert-True $true 'Sichere Service-Konfiguration wurde abgelehnt.'
$service.autoDeployTrigger = 'commit'
Assert-Rejected { Assert-CucuriRenderService $service $id } 'Auto-Deploy'
$service.autoDeployTrigger = 'off'
$service.branch = 'main'
Assert-Rejected { Assert-CucuriRenderService $service $id } 'Branch'
$service.branch = 'production'
$service.serviceDetails.plan = 'starter'
Assert-Rejected { Assert-CucuriRenderService $service $id } 'Free-Blueprint'
$service.serviceDetails.plan = 'free'
$service.serviceDetails.url = 'https://example.invalid'
Assert-Rejected { Assert-CucuriRenderService $service $id } 'Healthcheck-Ziel'
$blueprint = Get-Content -Raw (Join-Path $PSScriptRoot '../render.yaml')
$manifest = Get-Content -Raw (Join-Path $PSScriptRoot '../package.json') | ConvertFrom-Json
$workflow = Get-Content -Raw (Join-Path $PSScriptRoot '../.github/workflows/verify.yml')
Assert-True ($blueprint -cmatch '(?m)^\s*name: Cucuri\s*$' -and
    $blueprint -cmatch '(?m)^\s*branch: production\s*$' -and
    $blueprint -cmatch '(?m)^\s*autoDeployTrigger: "off"\s*$' -and
    $blueprint -cmatch '(?m)^\s*buildCommand: npm ci --omit=dev\s*$' -and
    $blueprint -cmatch '(?m)^\s*startCommand: npm start\s*$' -and
    $blueprint -cmatch '(?m)^\s*healthCheckPath: /healthz\s*$' -and
    $blueprint -cmatch '(?m)^\s*value: 22\.24\.0\s*$' -and
    $workflow -cmatch '(?m)^\s*node-version: "22\.24\.0"\s*$' -and
    $manifest.engines.node -ceq '22.24.x') 'Blueprint, Workflow und Paketmanifest müssen denselben geprüften Betriebsstand beschreiben.'
"Render-Prüfungen ohne Netzwerk: $checks bestanden."
