param(
  [ValidateSet('Start', 'Stop', 'Restart', 'Prepare', 'Restore', 'PortalInvitation')]
  [string]$Action = 'Start',
  [ValidateSet('Anterior', 'Defensa')]
  [string]$DataSet,
  [switch]$ConfirmRestore
)

$ErrorActionPreference = 'Stop'
$appRoot = Split-Path -Parent $PSScriptRoot
$runtimeBase = Join-Path $appRoot 'presentation-runtime'
$selectedFile = Join-Path $runtimeBase 'active-data-set'
if (!$DataSet) {
  $DataSet = if ((Test-Path -LiteralPath $selectedFile) -and ((Get-Content -LiteralPath $selectedFile -Raw).Trim() -eq 'Defensa')) { 'Defensa' } else { 'Anterior' }
}
$defense = $DataSet -eq 'Defensa'
$runtimeDir = if ($defense) { Join-Path $runtimeBase 'defensa' } else { $runtimeBase }
$dataSetArgs = @()
if ($defense) { $dataSetArgs += '--defensa' }
$pidFile = Join-Path $runtimeDir 'server.pid'
$baseline = Join-Path $runtimeDir 'initial-state'
$container = 'reinventarse-f11-local'
$database = if ($defense) { 'reinventarse_defensa' } else { 'reinventarse_tesis' }
$port = 43257
$origin = "http://localhost:$port"

function Invoke-DemoDocker {
  & docker @args
  if ($LASTEXITCODE -ne 0) { throw 'Falló una operación del PostgreSQL local.' }
}

function Get-DemoProcess {
  $listeners = @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
  if (!$listeners.Count) { return }
  if (!(Test-Path -LiteralPath $pidFile)) { throw 'Otro proceso ocupa el puerto de la presentación.' }
  $demoPid = [int](Get-Content -LiteralPath $pidFile -Raw)
  $candidate = Get-CimInstance Win32_Process -Filter "ProcessId = $demoPid"
  if ($candidate.Name -ne 'node.exe' -or
      $candidate.CommandLine -notmatch 'scripts[\\/]thesis-presentation\.ts(?:\s|$)' -or
      @($listeners | Where-Object { $_.OwningProcess -ne $demoPid }).Count) {
    throw 'El proceso del puerto no corresponde a la presentación.'
  }
  return $candidate
}

function Stop-Demo {
  $current = Get-DemoProcess
  if (!$current) { return }
  Stop-Process -Id $current.ProcessId -ErrorAction Stop
  Wait-Process -Id $current.ProcessId -Timeout 10 -ErrorAction SilentlyContinue
}

function Start-Database {
  $available = Invoke-DemoDocker inspect --format '{{.State.Running}}' $container
  if ($available -ne 'true') { Invoke-DemoDocker start $container | Out-Null }
  for ($attempt = 0; $attempt -lt 15; $attempt++) {
    & docker exec $container pg_isready -q -U reinventarse -d postgres
    if ($LASTEXITCODE -eq 0) { return }
    Start-Sleep -Seconds 1
  }
  throw 'PostgreSQL no respondió a tiempo.'
}

function Start-Demo {
  if (Get-DemoProcess) { return }
  Start-Database
  $env:TESIS_APP_DATABASE_URL = "postgresql://f02_app:f06-synthetic-restricted@127.0.0.1:55944/$database"
  $daemon = Start-Process -FilePath (Get-Command node.exe).Source `
    -ArgumentList (@('--env-file=.env','--import','tsx','scripts/thesis-presentation.ts') + $dataSetArgs) `
    -WorkingDirectory $appRoot -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $runtimeDir 'server.out.log') `
    -RedirectStandardError (Join-Path $runtimeDir 'server.err.log')
  [IO.File]::WriteAllText($pidFile, [string]$daemon.Id)
  $readyDeadline = (Get-Date).AddSeconds(30)
  do {
    $daemon.Refresh()
    if ($daemon.HasExited) {
      throw "La presentación no arrancó. Consultá el registro local en $runtimeDir."
    }
    $code = & curl.exe -4 --noproxy '*' -s --max-time 2 -o NUL -w '%{http_code}' "$origin/health/ready"
    if ($code -eq '200') { return }
    Start-Sleep -Milliseconds 500
  } while ((Get-Date) -lt $readyDeadline)
  throw 'La presentación no respondió a tiempo.'
}

function Save-Snapshot([string]$folder) {
  New-Item -ItemType Directory -Path $folder -ErrorAction Stop | Out-Null
  $temporary = "/tmp/reinventarse-tesis-$([Guid]::NewGuid().ToString('N')).dump"
  Invoke-DemoDocker exec $container pg_dump -U reinventarse -d $database --format=custom --file=$temporary
  Invoke-DemoDocker cp "${container}:${temporary}" (Join-Path $folder 'database.dump')
  Copy-Item -LiteralPath (Join-Path $runtimeDir 'photos') -Destination $folder -Recurse
}

New-Item -ItemType Directory -Path $runtimeDir -Force | Out-Null
Push-Location $appRoot
try {
  switch ($Action) {
    'Prepare' {
      if (Get-DemoProcess) { throw 'Detené la presentación antes de preparar su base.' }
      Start-Database
      $exists = Invoke-DemoDocker exec $container psql -U reinventarse -d postgres -Atc "SELECT 1 FROM pg_database WHERE datname = '$database'"
      if ($exists -ne '1') { Invoke-DemoDocker exec $container createdb -U reinventarse $database }
      & npm.cmd run build:contracts
      if ($LASTEXITCODE -ne 0) { throw 'No se pudieron compilar los contratos.' }
      & node node_modules/vite/bin/vite.js build apps/web --config apps/web/vite.config.ts --outDir (Join-Path $runtimeDir 'web')
      if ($LASTEXITCODE -ne 0) { throw 'No se pudo compilar el frontend.' }
      $env:TESIS_OWNER_DATABASE_URL = "postgresql://reinventarse:f11-local-only@127.0.0.1:55944/$database"
      & node --env-file=.env --import tsx scripts/thesis-presentation.ts --prepare @dataSetArgs
      if ($LASTEXITCODE -ne 0) { throw 'No se pudo preparar la presentación.' }
      if (!$defense -and !(Test-Path -LiteralPath (Join-Path $baseline 'complete'))) {
        if (Test-Path -LiteralPath $baseline) { throw 'Hay una copia inicial parcial. Revisala antes de continuar.' }
        Save-Snapshot $baseline
        New-Item -ItemType File -Path (Join-Path $baseline 'complete') | Out-Null
      }
      Start-Demo
    }
    'Restore' {
      if (!$ConfirmRestore) { throw 'Para restaurar el estado inicial indicá -ConfirmRestore.' }
      if (!(Test-Path -LiteralPath (Join-Path $baseline 'complete'))) { throw 'Falta la copia inicial validada.' }
      Stop-Demo
      Start-Database
      Save-Snapshot (Join-Path $runtimeDir ('before-restore-' + (Get-Date -Format 'yyyyMMdd-HHmmss')))
      $temporary = "/tmp/reinventarse-tesis-$([Guid]::NewGuid().ToString('N')).dump"
      Invoke-DemoDocker cp (Join-Path $baseline 'database.dump') "${container}:${temporary}"
      Invoke-DemoDocker exec $container pg_restore -U reinventarse -d $database --clean --if-exists --single-transaction $temporary
      Get-ChildItem -LiteralPath (Join-Path $baseline 'photos') | Copy-Item -Destination (Join-Path $runtimeDir 'photos') -Recurse -Force
      Start-Demo
    }
    'Stop' { Stop-Demo }
    'PortalInvitation' {
      Start-Database
      $env:TESIS_OWNER_DATABASE_URL = "postgresql://reinventarse:f11-local-only@127.0.0.1:55944/$database"
      & node --env-file=.env --import tsx scripts/thesis-presentation.ts --portal-invitation @dataSetArgs
      if ($LASTEXITCODE -ne 0) { throw 'No se pudo preparar la invitación del portal.' }
    }
    'Restart' { Stop-Demo; Start-Demo }
    'Start' { Start-Demo }
  }
} finally {
  Pop-Location
}
if ($Action -ne 'Stop') { Write-Output "Presentación de Reinventarse: $origin" }
if ($Action -in @('Start', 'Prepare', 'Restart', 'Restore')) {
  [IO.File]::WriteAllText($selectedFile, $DataSet)
}
