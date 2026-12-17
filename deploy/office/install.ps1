<#
  Installs the MobPilot office server on this PC (docs/OFFICE_SERVER.md).

  Run it from the repository, in PowerShell, as yourself (not as administrator):
    powershell -ExecutionPolicy Bypass -File deploy\office\install.ps1

  It:
  - starts the database and job queue in Docker (project "mobpilot-office", ports 5434 and 6380 on this PC only);
  - copies the API and the admin panel to C:\MobPilotServer and builds them, so branch switches in the
    repository never change the running server;
  - writes C:\MobPilotServer\server.env with secrets made on this PC (never printed), sets up the database,
    and asks you for the first admin's email, name and password;
  - asks Windows once (an administrator prompt) to open port 8790 on Private networks and to add the start-up
    tasks: "MobPilot server" when you sign in, and "MobPilot server backup" every day.

  Running it again is safe: it keeps server.env, the database and the keys, and updates the code.

  -Address 192.168.1.20   this PC's office address, if the guess is wrong
  -NoStartup              no administrator prompt: no firewall rule or start-up tasks (the server runs until you sign out)
  -NoAdmin                don't ask for the first admin (add one later: see docs/OFFICE_SERVER.md)
#>
param(
  [string]$Root = 'C:\MobPilotServer',
  [string]$Address = '',
  [switch]$NoStartup,
  [switch]$NoAdmin
)
. (Join-Path $PSScriptRoot 'common.ps1')

# --- What this PC needs ------------------------------------------------------
Write-Step 'Checking this PC'
$nodeVersion = (& node --version) 2>$null
if (-not $nodeVersion) { throw 'Node.js is not installed. Install Node.js 22 LTS from nodejs.org, then run this again.' }
if ([int]($nodeVersion.TrimStart('v').Split('.')[0]) -lt 20) { throw "Node.js $nodeVersion is too old. Install Node.js 22 LTS, then run this again." }
& docker info --format '{{.ServerVersion}}' *> $null
if ($LASTEXITCODE -ne 0) { throw 'Docker is not running. Start Docker Desktop, wait until it says it is running, then run this again.' }
$global:LASTEXITCODE = 0
if (-not $Address) { $Address = Get-OfficeAddress }
if (-not $Address) { throw 'This PC has no office network address. Connect it to the office network, or pass -Address.' }
$publicUrl = "http://${Address}:$Port"
Write-Host "Node $nodeVersion, Docker running, office address $Address"

foreach ($dir in @($Root, (Join-Path $Root 'releases'), (Join-Path $Root 'backups'), (Join-Path $Root 'logs'))) {
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
}
foreach ($f in @('docker-compose.yml', 'common.ps1', 'run-server.ps1', 'update.ps1', 'backup.ps1', 'stop.ps1', 'register-startup.ps1')) {
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot $f) -Destination $Root -Force
}

# --- Secrets, made here and kept in files only this account can read ---------
$composeEnv = Join-Path $Root 'compose.env'
$serverEnv = Join-Path $Root 'server.env'
$compose = Read-EnvFile $composeEnv
if (-not $compose['OWNER_DB_PASSWORD']) {
  Write-Step 'Making the database passwords'
  $compose = @{ OWNER_DB_PASSWORD = (New-Secret); APP_DB_PASSWORD = (New-Secret); REDIS_PASSWORD = (New-Secret) }
  Write-EnvFile $composeEnv @(
    '# Made by install.ps1 on this PC. Keep it private; the database and queue use these passwords.',
    "OWNER_DB_PASSWORD=$($compose['OWNER_DB_PASSWORD'])",
    "APP_DB_PASSWORD=$($compose['APP_DB_PASSWORD'])",
    "REDIS_PASSWORD=$($compose['REDIS_PASSWORD'])")
  Protect-File $composeEnv
}

$existing = Read-EnvFile $serverEnv
if (-not $existing['JWT_SECRET']) {
  Write-Step 'Writing server.env'
  # The desktop sign-in key: the server signs each sign-in with the private half; the app is built with the public half.
  $pair = (& node -e "const k=require('crypto').generateKeyPairSync('ed25519');console.log(k.privateKey.export({format:'der',type:'pkcs8'}).toString('base64'),k.publicKey.export({format:'der',type:'spki'}).toString('base64'))").Split(' ')
  Assert-Ok 'Making the sign-in key'
  Set-Content -LiteralPath (Join-Path $Root 'permit-public-key.txt') -Value $pair[1] -Encoding ascii
  $origins = @("http://localhost:$Port", "http://127.0.0.1:$Port", $publicUrl) -join ','
  Write-EnvFile $serverEnv @(
    '# The MobPilot office server''s settings (docs/OFFICE_SERVER.md). install.ps1 wrote it; update.ps1 copies it',
    '# into the server folder. Keep it private: it holds the passwords and the sign-in key.',
    'NODE_ENV=staging',
    "PORT=$Port",
    'TZ=UTC',
    '',
    '# This PC''s office address. If it changes, change it in these three lines and restart the server.',
    "PUBLIC_WEB_URL=$publicUrl",
    "API_URL=$publicUrl",
    "ALLOWED_ORIGINS=$origins",
    '',
    '# The invite email''s Download button opens the public download page, so it works away from the office too.',
    '# The office page /download also offers the installers listed on the website.',
    'DOWNLOAD_URL=https://mobpilot-website.vercel.app/download',
    'DOWNLOAD_LIST_URL=https://mobpilot-website.vercel.app/assets/downloads.json',
    'TRUST_PROXY_HOPS=0',
    'COOKIE_SECURE=true',
    '',
    '# Only admins add people; the admin panel opens on this PC only.',
    'SIGNUP_MODE=invite_only',
    'ADMIN_LOOPBACK_ONLY=true',
    "ADMIN_PANEL_DIR=$(Join-Path $Root 'admin\dist')",
    '',
    "JWT_SECRET=$(New-Secret 48)",
    "DATABASE_URL=postgres://mobpilot_app:$($compose['APP_DB_PASSWORD'])@127.0.0.1:5434/mobpilot_api",
    "MIGRATION_DATABASE_URL=postgres://mobpilot:$($compose['OWNER_DB_PASSWORD'])@127.0.0.1:5434/mobpilot_api",
    'DB_APP_ROLE=mobpilot_app',
    'DB_POOL_MAX=10',
    "REDIS_URL=redis://:$($compose['REDIS_PASSWORD'])@127.0.0.1:6380/0",
    'QUEUE_PREFIX=mobpilot-office',
    'QUEUE_MAIL_CONCURRENCY=5',
    'QUEUE_WORKERS=on',
    '',
    '# Releases: installers uploaded in the admin panel, and the public keys that may sign them',
    '# (npm run release:key in apps/desktop; both keys, separated by a comma).',
    "RELEASES_DIR=$(Join-Path $Root 'releases')",
    'RELEASE_PUBLIC_KEYS=',
    'RELEASE_MAX_MB=500',
    '',
    '# The mailbox that sends invites and password emails. Fill these in yourself, then run update.ps1.',
    '# Gmail or Google Workspace: MAIL_HOST=smtp.gmail.com, MAIL_PORT=465, MAIL_SECURE=true, and an app password.',
    'MAIL_HOST=',
    'MAIL_PORT=465',
    'MAIL_SECURE=true',
    'MAIL_SECURE_TLS=false',
    'MAIL_USERNAME=',
    'MAIL_PASSWORD=',
    'MAIL_FROM=',
    'MAIL_FROM_NAME=MobPilot',
    'MAIL_REDIRECT_TO=',
    '',
    '# The desktop sign-in key. Replacing it signs everyone out and needs a new app build (MOBPILOT_PERMIT_KEYS).',
    "PERMIT_PRIVATE_KEY=$($pair[0])")
  Protect-File $serverEnv
}

# --- Database and queue ------------------------------------------------------
Write-Step 'Starting the database and queue (Docker project mobpilot-office)'
Invoke-Compose $Root @('up', '-d', '--wait')

# --- Code --------------------------------------------------------------------
$running = Test-Port $Port
if ($running) { Stop-OfficeServer $Root }
Update-ServerFiles $Root

# --- Database tables ---------------------------------------------------------
Write-Step 'Setting up the database'
Invoke-ServerScript $Root 'db:init:local'
Invoke-ServerScript $Root 'migrate:all'
Invoke-ServerScript $Root 'seed:all'

if (-not $NoAdmin) {
  Write-Step 'The first admin'
  Write-Host 'Type your email, name and a password for the admin panel. The password is not shown as you type.'
  Invoke-ServerScript $Root 'admin:create'
}

# --- Start-up, firewall, backups (one administrator prompt) ------------------
if (-not $NoStartup) {
  Write-Step 'Asking Windows for the firewall rule and the start-up tasks'
  Write-Host 'Windows asks for permission once: the firewall rule (port 8790, Private networks only) and the start-up tasks.'
  $me = "$env:USERDOMAIN\$env:USERNAME"
  $p = Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -PassThru -ArgumentList @(
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $Root 'register-startup.ps1'), '-Root', $Root, '-User', $me)
  if ($p.ExitCode -ne 0) { Write-Warning 'The firewall rule or start-up tasks were not added. Run install.ps1 again to retry.' }
  $netProfile = (Get-NetConnectionProfile | Where-Object { $_.IPv4Connectivity -ne 'Disconnected' } | Select-Object -First 1)
  if ($netProfile -and $netProfile.NetworkCategory -eq 'Public') {
    Write-Warning "Windows treats the network '$($netProfile.Name)' as Public, so other PCs can't reach port 8790. In Settings -> Network, set it to Private."
  }
}

# --- Start -------------------------------------------------------------------
$mail = (Read-EnvFile $serverEnv)['MAIL_HOST']
if (-not $mail) {
  Write-Step 'One more thing: the mailbox'
  Write-Host "The server can't start without a mailbox for the invite emails. Open $serverEnv in Notepad,"
  Write-Host 'fill in MAIL_HOST, MAIL_USERNAME, MAIL_PASSWORD and MAIL_FROM, save it, then run:'
  Write-Host "  powershell -ExecutionPolicy Bypass -File $(Join-Path $Root 'update.ps1') -RestartOnly"
} else {
  Write-Step 'Starting the server'
  Start-OfficeServer $Root
  if (Wait-OfficeServer) { Write-Host "The server answers on $publicUrl" -ForegroundColor Green }
  else { Write-Warning "The server didn't answer within 90 seconds. See $(Join-Path $Root 'logs')." }
}

$permitKey = (Get-Content -LiteralPath (Join-Path $Root 'permit-public-key.txt') -Raw).Trim()

Write-Host ''
Write-Host 'Done.' -ForegroundColor Green
Write-Host "  Admin panel (this PC only): http://localhost:$Port/admin"
Write-Host "  Office address for the app:  $publicUrl"
Write-Host "  Download page:               $publicUrl/download"
Write-Host ''
Write-Host 'To build MobPilot for the office, set these before npm run release:win or release:linux:'
Write-Host "  MOBPILOT_SERVER_URL=$publicUrl"
Write-Host "  MOBPILOT_PERMIT_KEYS=$permitKey"
Write-Host '  MOBPILOT_RELEASE_KEYS=<the public keys from npm run release:key>'
