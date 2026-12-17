# Shared by install.ps1, update.ps1, backup.ps1 and run-server.ps1. Windows PowerShell 5.1.
$ErrorActionPreference = 'Stop'

$script:Port = 8790
$script:Repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path

function Assert-Ok([string]$What) {
  if ($LASTEXITCODE -ne 0) { throw "$What failed (exit code $LASTEXITCODE)." }
}

function Write-Step([string]$Text) {
  Write-Host ''
  Write-Host "== $Text" -ForegroundColor Cyan
}

# A random value made on this PC (hex, so it needs no escaping in a URL or .env file).
function New-Secret([int]$Bytes = 24) {
  $buf = New-Object byte[] $Bytes
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($buf)
  $rng.Dispose()
  return (($buf | ForEach-Object { $_.ToString('x2') }) -join '')
}

# This PC's address on the office network: the adapter with a default gateway that is up.
function Get-OfficeAddress {
  $cfg = Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -ne $null -and $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1
  if ($null -eq $cfg) { return $null }
  return ($cfg.IPv4Address | Select-Object -First 1).IPAddress
}

function Read-EnvFile([string]$Path) {
  $values = @{}
  if (-not (Test-Path $Path)) { return $values }
  foreach ($line in Get-Content -LiteralPath $Path) {
    if ($line -match '^\s*([A-Z0-9_]+)=(.*)$') { $values[$Matches[1]] = $Matches[2] }
  }
  return $values
}

# Writes KEY=value lines in UTF-8 without a BOM (dotenv and Docker Compose read it as is).
function Write-EnvFile([string]$Path, [string[]]$Lines) {
  $utf8 = New-Object System.Text.UTF8Encoding $false
  [System.IO.File]::WriteAllText($Path, (($Lines -join "`n") + "`n"), $utf8)
}

# Only this Windows account, SYSTEM and Administrators can read a file that holds secrets.
function Protect-File([string]$Path) {
  $me = "$env:USERDOMAIN\$env:USERNAME"
  & icacls $Path /inheritance:r /grant:r "${me}:(F)" 'SYSTEM:(F)' '*S-1-5-32-544:(F)' | Out-Null
  Assert-Ok "Restricting access to $Path"
}

function Test-Port([int]$PortNumber, [int]$TimeoutMs = 1000) {
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $task = $client.ConnectAsync('127.0.0.1', $PortNumber)
    return ($task.Wait($TimeoutMs) -and $client.Connected)
  } catch {
    return $false
  } finally {
    $client.Dispose()
  }
}

function Invoke-Compose([string]$Root, [string[]]$Arguments) {
  & docker compose -f (Join-Path $Root 'docker-compose.yml') --env-file (Join-Path $Root 'compose.env') @Arguments
  Assert-Ok "docker compose $($Arguments -join ' ')"
}

# Copies the API source to <Root>\app (never node_modules, builds, tests or .env files), then installs and builds it,
# and builds the admin panel into <Root>\admin\dist. Branch switches in the repo never change the running server.
function Update-ServerFiles([string]$Root) {
  Write-Step 'Copying the API to the server folder'
  $app = Join-Path $Root 'app'
  & robocopy (Join-Path $script:Repo 'apps\new_api') $app /MIR /NFL /NDL /NJH /NJS /NP `
    /XD node_modules build tests coverage k8s-files .claude /XF .env '.env.*' '*.log' | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "Copying the API failed (robocopy exit code $LASTEXITCODE)." }
  $global:LASTEXITCODE = 0

  Write-Step 'Installing the API packages (npm ci)'
  Push-Location $app
  try {
    # Development packages included: the database scripts (migrate, seed, admin:create) run with ts-node.
    & npm ci --no-audit --no-fund
    Assert-Ok 'npm ci'
    & npm run build
    Assert-Ok 'Building the API'
  } finally {
    Pop-Location
  }

  Write-Step 'Building the admin panel'
  Push-Location $script:Repo
  try {
    & npm run build:admin
    Assert-Ok 'Building the admin panel'
  } finally {
    Pop-Location
  }
  $panel = Join-Path $Root 'admin\dist'
  & robocopy (Join-Path $script:Repo 'apps\admin\dist') $panel /MIR /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "Copying the admin panel failed (robocopy exit code $LASTEXITCODE)." }
  $global:LASTEXITCODE = 0

  # The API reads .env from its own folder; server.env is the copy kept outside it.
  Copy-Item -LiteralPath (Join-Path $Root 'server.env') -Destination (Join-Path $app '.env') -Force
  Protect-File (Join-Path $app '.env')
}

# Runs one of the API's npm scripts in the server folder (migrations, seeds, admin:create).
# They run with NODE_ENV=development: the staging rules (a mailbox must be set, and so on) are for the running
# server, and these one-off scripts send no mail. For them development only allows demo users, and those need
# SEED_DEMO_PASSWORD, which server.env never sets.
function Invoke-ServerScript([string]$Root, [string]$Script, [string[]]$Arguments = @()) {
  Push-Location (Join-Path $Root 'app')
  try {
    $env:NODE_ENV = 'development'
    if ($Arguments.Count) { & npm run $Script -- @Arguments } else { & npm run $Script }
    Assert-Ok "npm run $Script"
  } finally {
    Remove-Item Env:NODE_ENV -ErrorAction SilentlyContinue
    Pop-Location
  }
}

# Stops the server the start-up task runs (run-server.ps1 writes the node process id to server.pid).
function Stop-OfficeServer([string]$Root) {
  New-Item -ItemType File -Force -Path (Join-Path $Root 'stop') | Out-Null
  try { Stop-ScheduledTask -TaskName 'MobPilot server' -ErrorAction Stop } catch { }
  $pidFile = Join-Path $Root 'server.pid'
  if (Test-Path $pidFile) {
    $serverPid = [int](Get-Content -LiteralPath $pidFile -Raw)
    $proc = Get-Process -Id $serverPid -ErrorAction SilentlyContinue
    # It may exit by itself first (the stop file or the task's stop), so a process that is already gone is fine.
    if ($proc -and $proc.ProcessName -eq 'node') { Stop-Process -Id $serverPid -Force -ErrorAction SilentlyContinue }
    Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
  }
}

function Start-OfficeServer([string]$Root) {
  Remove-Item -LiteralPath (Join-Path $Root 'stop') -Force -ErrorAction SilentlyContinue
  $task = Get-ScheduledTask -TaskName 'MobPilot server' -ErrorAction SilentlyContinue
  if ($task) {
    Start-ScheduledTask -TaskName 'MobPilot server'
  } else {
    # No start-up task yet (install.ps1 -NoStartup): start it in the background for this session.
    Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -ArgumentList @(
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $Root 'run-server.ps1'), '-Root', $Root)
  }
}

function Wait-OfficeServer([int]$Seconds = 90) {
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    try {
      $r = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$($script:Port)/api/app/update" -TimeoutSec 5
      if ($r.StatusCode -eq 200) { return $true }
    } catch { }
    Start-Sleep -Seconds 2
  }
  return $false
}
