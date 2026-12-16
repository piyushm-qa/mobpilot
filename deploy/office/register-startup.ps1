# Runs as administrator, started by install.ps1 (one Windows prompt). Adds:
# - the firewall rule "MobPilot server": inbound TCP 8790, Private networks only (the database and queue stay on 127.0.0.1);
# - the task "MobPilot server": runs run-server.ps1 as you when you sign in to Windows, without elevation;
# - the task "MobPilot server backup": a database backup every day at 13:00 (backup.ps1 keeps 14 days).
param(
  [Parameter(Mandatory = $true)][string]$Root,
  [Parameter(Mandatory = $true)][string]$User
)
$ErrorActionPreference = 'Stop'

try {
  Get-NetFirewallRule -DisplayName 'MobPilot server' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  New-NetFirewallRule -DisplayName 'MobPilot server' -Description 'MobPilot office server (sign-in, updates, admin panel on this PC only)' `
    -Direction Inbound -Protocol TCP -LocalPort 8790 -Profile Private -Action Allow | Out-Null

  $principal = New-ScheduledTaskPrincipal -UserId $User -LogonType Interactive -RunLevel Limited
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew

  $run = New-ScheduledTaskAction -Execute 'powershell.exe' -WorkingDirectory $Root `
    -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$Root\run-server.ps1`" -Root `"$Root`""
  Register-ScheduledTask -TaskName 'MobPilot server' -Description 'Runs the MobPilot office server (port 8790).' -Force `
    -Action $run -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $User) -Principal $principal -Settings $settings | Out-Null

  $backup = New-ScheduledTaskAction -Execute 'powershell.exe' -WorkingDirectory $Root `
    -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$Root\backup.ps1`" -Root `"$Root`""
  $backupSettings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 1)
  Register-ScheduledTask -TaskName 'MobPilot server backup' -Description 'Backs up the MobPilot office database (keeps 14 days).' -Force `
    -Action $backup -Trigger (New-ScheduledTaskTrigger -Daily -At '13:00') -Principal $principal -Settings $backupSettings | Out-Null
  exit 0
} catch {
  Write-Host $_.Exception.Message -ForegroundColor Red
  Read-Host 'Press Enter to close'
  exit 1
}
