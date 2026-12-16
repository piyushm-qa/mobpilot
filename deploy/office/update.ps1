<#
  Updates the office server to the code in the repository, or restarts it after you changed server.env.
    powershell -ExecutionPolicy Bypass -File deploy\office\update.ps1          (from the repository: new code)
    powershell -ExecutionPolicy Bypass -File C:\MobPilotServer\update.ps1 -RestartOnly   (after changing server.env)
  It stops the server, copies and builds the new code, runs the new database migrations, and starts it again.
  People signed in to the app stay signed in; the app keeps working while the server restarts.
#>
param(
  [string]$Root = 'C:\MobPilotServer',
  [switch]$RestartOnly
)
. (Join-Path $PSScriptRoot 'common.ps1')

if (-not (Test-Path (Join-Path $Root 'server.env'))) { throw "$Root has no server.env. Run install.ps1 first." }
$mail = (Read-EnvFile (Join-Path $Root 'server.env'))['MAIL_HOST']
if (-not $mail) { throw "Fill in the mailbox in $(Join-Path $Root 'server.env') first (MAIL_HOST, MAIL_USERNAME, MAIL_PASSWORD, MAIL_FROM)." }

Write-Step 'Stopping the server'
Stop-OfficeServer $Root
Invoke-Compose $Root @('up', '-d', '--wait')

if ($RestartOnly) {
  Copy-Item -LiteralPath (Join-Path $Root 'server.env') -Destination (Join-Path $Root 'app\.env') -Force
  Protect-File (Join-Path $Root 'app\.env')
} else {
  if ($PSScriptRoot -eq $Root) { throw 'Run update.ps1 from the repository (deploy\office) to bring new code; from here use -RestartOnly.' }
  foreach ($f in @('docker-compose.yml', 'common.ps1', 'run-server.ps1', 'update.ps1', 'backup.ps1', 'stop.ps1', 'register-startup.ps1')) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $f) -Destination $Root -Force
  }
  Write-Step 'Backing up the database first'
  & (Join-Path $PSScriptRoot 'backup.ps1') -Root $Root
  Update-ServerFiles $Root
  Write-Step 'Updating the database'
  Invoke-ServerScript $Root 'migrate:all'
  Invoke-ServerScript $Root 'seed:all'
}

Write-Step 'Starting the server'
Start-OfficeServer $Root
if (Wait-OfficeServer) { Write-Host 'The server is running.' -ForegroundColor Green }
else { throw "The server didn't answer within 90 seconds. See $(Join-Path $Root 'logs')." }
