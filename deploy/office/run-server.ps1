# Runs the office server and keeps it running: the "MobPilot server" start-up task starts this when you sign in
# to Windows. It waits for Docker (the database and queue), starts the API, and starts it again if it stops.
# update.ps1 stops it by creating the file "stop" next to this script and ending the node process.
param([string]$Root = 'C:\MobPilotServer')
$ErrorActionPreference = 'Stop'

$app = Join-Path $Root 'app'
$logs = Join-Path $Root 'logs'
New-Item -ItemType Directory -Force -Path $logs | Out-Null
$stopFile = Join-Path $Root 'stop'
Remove-Item -LiteralPath $stopFile -Force -ErrorAction SilentlyContinue

function Write-Log([string]$Text) {
  $line = '{0:yyyy-MM-dd HH:mm:ss} {1}' -f (Get-Date), $Text
  Add-Content -LiteralPath (Join-Path $logs 'run-server.log') -Value $line
}

function Test-Port([int]$PortNumber) {
  $client = New-Object System.Net.Sockets.TcpClient
  try { return ($client.ConnectAsync('127.0.0.1', $PortNumber).Wait(1000) -and $client.Connected) } catch { return $false } finally { $client.Dispose() }
}

# Logs older than 14 days go.
Get-ChildItem -LiteralPath $logs -Filter 'server-*.log' -ErrorAction SilentlyContinue |
  Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-14) } | Remove-Item -Force -ErrorAction SilentlyContinue

$said = $false
while (-not (Test-Path $stopFile)) {
  # Docker Desktop starts after sign-in too: wait for Postgres (5434) and Redis (6380).
  if (-not ((Test-Port 5434) -and (Test-Port 6380))) {
    if (-not $said) { Write-Log 'Waiting for Docker: the database (5434) and queue (6380) are not up yet.'; $said = $true }
    Start-Sleep -Seconds 10
    continue
  }
  $said = $false
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $env:NODE_ENV = 'staging'
  Write-Log 'Starting the MobPilot server on port 8790.'
  $proc = Start-Process -FilePath 'node' -ArgumentList 'build/src/server.js' -WorkingDirectory $app -NoNewWindow -PassThru `
    -RedirectStandardOutput (Join-Path $logs "server-$stamp.log") -RedirectStandardError (Join-Path $logs "server-$stamp.err.log")
  # Normal priority whatever started this script: a low-priority parent (a scheduled task, a tool) would
  # otherwise pass its priority on, and on a busy PC the server then takes minutes to start.
  try { $proc.PriorityClass = 'Normal' } catch { }
  Set-Content -LiteralPath (Join-Path $Root 'server.pid') -Value $proc.Id
  $proc.WaitForExit()
  Write-Log "The server stopped (exit code $($proc.ExitCode))."
  if (Test-Path $stopFile) { break }
  Start-Sleep -Seconds 10
}
Remove-Item -LiteralPath (Join-Path $Root 'server.pid') -Force -ErrorAction SilentlyContinue
Write-Log 'Stopped on request.'
