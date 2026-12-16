<#
  Backs up the office database to C:\MobPilotServer\backups (the "MobPilot server backup" task runs it daily).
  Keeps 14 days. Restore: docs/OFFICE_SERVER.md. Installers are not in the backup: they are in releases\
  and can be uploaded again from the release files.
#>
param([string]$Root = 'C:\MobPilotServer')
. (Join-Path $PSScriptRoot 'common.ps1')

$dir = Join-Path $Root 'backups'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$file = Join-Path $dir ('mobpilot-{0:yyyyMMdd-HHmm}.dump' -f (Get-Date))
$part = "$file.part"

# pg_dump runs inside the database container as its owner; the custom format restores with pg_restore.
$container = (& docker compose -f (Join-Path $Root 'docker-compose.yml') --env-file (Join-Path $Root 'compose.env') ps -q postgres).Trim()
Assert-Ok 'Finding the database container'
if (-not $container) { throw 'The database is not running. Start Docker Desktop.' }
& docker exec $container sh -c 'pg_dump -U mobpilot -d mobpilot_api -Fc -f /tmp/backup.dump'
Assert-Ok 'pg_dump'
& docker cp "${container}:/tmp/backup.dump" $part
Assert-Ok 'Copying the backup out'
& docker exec $container rm -f /tmp/backup.dump | Out-Null
Move-Item -LiteralPath $part -Destination $file -Force
Protect-File $file

Get-ChildItem -LiteralPath $dir -Filter 'mobpilot-*.dump' | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-14) } | Remove-Item -Force
Write-Host "Backup written: $file"
