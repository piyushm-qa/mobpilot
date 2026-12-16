<#
  Stops the office server until you start it again (docs/OFFICE_SERVER.md).
    powershell -ExecutionPolicy Bypass -File C:\MobPilotServer\stop.ps1
  Start it again with update.ps1 -RestartOnly, or by signing out of Windows and in again.
  The database and queue keep running in Docker. People's apps keep working for 7 days without the server.
#>
param([string]$Root = 'C:\MobPilotServer')
. (Join-Path $PSScriptRoot 'common.ps1')

Stop-OfficeServer $Root
$deadline = (Get-Date).AddSeconds(10)
while ((Test-Port $Port) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
if (Test-Port $Port) { throw "Something still answers on port $Port. Look for a node process in Task Manager." }
Write-Host 'The server is stopped.' -ForegroundColor Green
