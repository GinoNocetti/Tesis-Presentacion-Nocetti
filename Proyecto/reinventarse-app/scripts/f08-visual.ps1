param([ValidateSet("up", "down")][string]$Action = "up")
$ErrorActionPreference = 'Stop'

$workspace = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$thesis = Split-Path $workspace
$runtime = Join-Path $thesis 'f00\runtime\node-v24.22.2-win-x64\node.exe'
$web = Join-Path $thesis 'f08\.build-web-visual'
$container = 'reinventarse-f08-visual'
$database = 'reinventarse_f08_visual'
$port = 43221
$label = 'reinventarse.fixture=f08-visual'

function Stop-VisualServer {
  $listener = Get-NetTCPConnection -State Listen -LocalAddress '127.0.0.1' -LocalPort $port -ErrorAction SilentlyContinue
  if ($listener) {
    $processInfo = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $listener.OwningProcess)
    if ($processInfo.Name -ne 'node.exe' -or $processInfo.CommandLine -notlike '*scripts/f08-local-uat.ts*') {
      throw 'El puerto está ocupado por otro servicio.'
    }
    Stop-Process -Id $listener.OwningProcess
  }
}

$existing = docker ps -a --filter "name=^/$container$" --format '{{.Names}}'
if ($LASTEXITCODE -ne 0) { throw 'Docker no está disponible.' }
if ($existing) {
  $owner = docker inspect --format '{{index .Config.Labels "reinventarse.fixture"}}' $container
  if ($LASTEXITCODE -ne 0 -or $owner -ne 'f08-visual') { throw 'El contenedor no pertenece a la demo visual.' }
}

if ($Action -eq 'down') {
  Stop-VisualServer
  if ($existing) {
    docker stop $container | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo detener el contenedor visual.' }
    docker rm --volumes $container | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo retirar el contenedor visual.' }
  }
  Write-Host 'Se retiró el escenario visual local.'
  exit
}

$active = Get-NetTCPConnection -State Listen -LocalAddress '127.0.0.1' -LocalPort $port -ErrorAction SilentlyContinue
if ($active) { throw 'El puerto visual ya está en uso.' }

Push-Location $workspace
try {
  & $runtime node_modules/typescript/bin/tsc -p packages/contracts/tsconfig.json
  if ($LASTEXITCODE -ne 0) { throw 'No se pudo preparar el contrato.' }
  & $runtime node_modules/vite/bin/vite.js build apps/web --config apps/web/vite.config.ts --outDir $web
  if ($LASTEXITCODE -ne 0) { throw 'No se pudo crear la vista visual.' }
  if ($existing) {
    docker start $container | Out-Null
  } else {
    $env:POSTGRES_PASSWORD = [guid]::NewGuid().ToString('n')
    docker run -d --pull=never --name $container --label $label --publish '127.0.0.1::5432' --env POSTGRES_PASSWORD --env "POSTGRES_USER=reinventarse" --env "POSTGRES_DB=$database" postgres:17-alpine | Out-Null
  }
  if ($LASTEXITCODE -ne 0) { throw 'No se pudo iniciar PostgreSQL visual.' }
  $ready = $false
  for ($attempt = 0; $attempt -lt 20; $attempt++) {
    docker exec $container pg_isready -h 127.0.0.1 -U reinventarse -d $database --quiet
    if ($LASTEXITCODE -eq 0) { $ready = $true; break }
    Start-Sleep -Milliseconds 500
  }
  if (!$ready) { throw 'La base visual no está lista.' }
  $binding = docker port $container '5432/tcp'
  if ($LASTEXITCODE -ne 0 -or $binding -notmatch '^127\.0\.0\.1:(\d+)$') { throw 'Puerto de PostgreSQL ilegal para la demo.' }
  $dbPort = $Matches[1]
  $dbPassword = docker exec $container printenv POSTGRES_PASSWORD
  if (!$dbPassword -or $LASTEXITCODE -ne 0) { throw 'Falta la contraseña local de la demo.' }
  $localUrl = 'postgresql://reinventarse:' + [uri]::EscapeDataString($dbPassword) + '@127.0.0.1:' + $dbPort + '/' + $database
  if (!$existing) {
    $env:F08_VISUAL_CONFIRM = 'isolated-empty-visual-only'
    $env:F08_VISUAL_DATABASE_URL = $localUrl
    & $runtime --import tsx scripts/f08-visual-fixture.ts
    if ($LASTEXITCODE -ne 0) { throw 'La carga visual quedó incompleta. Usá down antes de reintentar.' }
  }
  $dataset = docker exec $container psql -U reinventarse -d $database -X -t -A -c 'SELECT count(*) FROM economic_sales;'
  if ($LASTEXITCODE -ne 0 -or $dataset -ne '450') { throw 'El escenario visual no está completo. Usá down y volvé a generarlo.' }
  $env:F08_UAT_DATABASE_URL = $localUrl
  $env:F08_UAT_PORT = [string]$port
  $env:F08_UAT_WEB_DIST = $web
  & $runtime --import tsx scripts/f08-local-uat.ts
} finally {
  Remove-Item Env:F08_VISUAL_CONFIRM, Env:F08_VISUAL_DATABASE_URL, Env:F08_UAT_DATABASE_URL, Env:F08_UAT_PORT, Env:F08_UAT_WEB_DIST, Env:POSTGRES_PASSWORD -ErrorAction SilentlyContinue
  Pop-Location
}

