$CucuriRepository = "https://github.com/Divo5c/Cucuri"

function New-CucuriDeployPlan {
    param([string]$ServiceId, [string]$CommitSha)
    if ($ServiceId -cnotmatch '^srv-[a-z0-9]+$') { throw 'Eindeutige Render-Service-ID erforderlich.' }
    if ($CommitSha -cnotmatch '^[a-f0-9]{40}$') { throw 'Vollständiger Commit-SHA in Kleinbuchstaben erforderlich.' }
    return @{
        path = "services/$ServiceId/deploys"
        body = @{ commitId = $CommitSha; clearCache = 'do_not_clear' }
    }
}

function Assert-CucuriRenderService {
    param($Service, [string]$ServiceId)
    if ($Service.id -cne $ServiceId -or $Service.name -ne 'Cucuri' -or
        $Service.branch -cne 'production' -or ([string]$Service.repo -creplace '\.git$', '') -ine $CucuriRepository) {
        throw 'Render-Dienst, Repository oder Branch stimmen nicht überein.'
    }
    if ($Service.autoDeployTrigger -cne 'off' -or ($Service.autoDeploy -and $Service.autoDeploy -cne 'no')) {
        throw 'Auto-Deploy ist nicht eindeutig ausgeschaltet.'
    }
    $details = $Service.serviceDetails
    if ($details.plan -cne 'free' -or $details.healthCheckPath -cne '/healthz' -or
        $details.envSpecificDetails.buildCommand -cne 'npm ci --omit=dev' -or
        $details.envSpecificDetails.startCommand -cne 'npm start') {
        throw 'Render-Konfiguration entspricht nicht dem geprüften Free-Blueprint.'
    }
    if ($details.url -cne 'https://cucuri.onrender.com') { throw 'Healthcheck-Ziel stimmt nicht mit Cucuri überein.' }
}

function Invoke-CucuriRender {
    param([string]$Path, [string]$Method = 'Get', [hashtable]$Body)
    $token = $env:RENDER_API_KEY
    if ([string]::IsNullOrWhiteSpace($token)) { throw 'Render-API-Schlüssel fehlt.' }
    $request = @{
        Uri = "https://api.render.com/v1/$Path"
        Headers = @{ Authorization = "Bearer $token"; Accept = 'application/json' }
        Method = $Method
        TimeoutSec = 20
        MaximumRedirection = 0
    }
    if ($null -ne $Body) {
        $request.ContentType = 'application/json'
        $request.Body = ConvertTo-Json -InputObject $Body -Compress
    }
    try { Invoke-RestMethod @request } catch { throw "Render-API-Fehler ($($_.Exception.GetType().Name))." }
}
