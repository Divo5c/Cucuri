[CmdletBinding()]
param([string]$ServiceId, [switch]$CheckRemote)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/render-release-tools.ps1"
$root = Split-Path -Parent $PSScriptRoot
$sha = git -C $root rev-parse HEAD 2>$null
if ($LASTEXITCODE -ne 0) { throw 'Lokaler Commit konnte nicht bestimmt werden.' }
$changes = @(git -C $root status --porcelain 2>$null)
if ($LASTEXITCODE -ne 0) { throw 'Lokaler Git-Status konnte nicht bestimmt werden.' }
[pscustomobject]@{ commit = $sha; workingTreeClean = ($changes.Count -eq 0) }
if ($CheckRemote) {
    $null = New-CucuriDeployPlan -ServiceId $ServiceId -CommitSha $sha
    $service = Invoke-CucuriRender "services/$ServiceId"
    Assert-CucuriRenderService $service $ServiceId
    Write-Output 'Render-Service, Tarif, Auto-Deploy, Start und Healthcheck bestätigt.'
}
