# The MobPilot office server

> **Being replaced by the cloud server** (`docs/CLOUD_SERVER.md`). Its only remaining job is to offer the first cloud build of MobPilot as an update to apps built for it. After that it is switched off, and the people on it are not moved to the cloud.

The office server runs on one Windows PC in the office. It does three things:

- **Sign-in.** MobPilot opens only for people you add. Each person gets an email with a temporary password and chooses their own at first sign-in.
- **Admin panel.** You add, edit and turn off people, and publish new versions of MobPilot. It opens on the server PC only: `http://localhost:8790/admin`.
- **Updates.** When you publish a new version, every MobPilot on an older version shows it and installs it with one click.

Everything stays on the office network. Nothing is sent to the internet except the emails, through the mailbox you choose.

---

## 1. Before you start

| You need | Why |
|---|---|
| **Node.js 22 LTS** | Runs the server. Install it from nodejs.org. |
| **Docker Desktop**, set to start when you sign in to Windows | Runs the database and the job queue. In Docker Desktop: **Settings → General → Start Docker Desktop when you sign in**. |
| **A mailbox** that can send email by SMTP | Sends the invites and password emails. For Gmail or Google Workspace, make an app password (Google account → Security → App passwords). |
| **A fixed address for this PC** | Colleagues' apps reach the server at this PC's address, for example `192.168.1.20`. Ask whoever manages the router to reserve it. If it changes, see section 10. |
| **The network set to Private** | Windows lets other PCs in only on a Private network. **Settings → Network & Internet → (your network) → Private**. |

The server PC has to be on, and you signed in to Windows, for people to sign in and get updates. When it is off, MobPilot keeps working for 7 days since its last check.

---

## 2. Install

In PowerShell, as yourself (not as administrator), from the repository:

```powershell
powershell -ExecutionPolicy Bypass -File deploy\office\install.ps1
```

It takes about 10 minutes. It:

1. Starts the database and job queue in Docker (project `mobpilot-office`). They listen on this PC only, on ports 5434 and 6380, so they can't clash with the development database.
2. Copies the server and the admin panel to `C:\MobPilotServer` and builds them there. Switching branches in the repository never changes the running server.
3. Writes `C:\MobPilotServer\server.env`, the server's settings, with passwords and keys made on this PC. They are never shown. Only your Windows account can read the file.
4. Sets up the database and asks for **the first admin**: your email, name and a password for the admin panel.
5. Asks Windows once for permission (an administrator prompt) to:
   - open port 8790 for other PCs, on Private networks only;
   - add the task **MobPilot server**, which starts the server when you sign in to Windows and restarts it if it stops;
   - add the task **MobPilot server backup**, which backs up the database every day at 13:00.
6. Prints the three values you need to build MobPilot for the office (section 5).

Running it again is safe: it keeps the settings, the database and the keys, and updates the code.

Options:

| Option | What it does |
|---|---|
| `-Address 192.168.1.20` | This PC's office address, if the one it guesses is wrong. |
| `-NoAdmin` | Skips the first admin. Add one later with the command in section 3. |
| `-NoStartup` | No administrator prompt: no firewall rule, start-up task or daily backup. The server runs until you sign out of Windows. |

---

## 3. The mailbox and the first admin

**The mailbox.** The server doesn't start until it has one. Open `C:\MobPilotServer\server.env` in Notepad and fill in:

```
MAIL_HOST=smtp.gmail.com
MAIL_PORT=465
MAIL_SECURE=true
MAIL_USERNAME=qa-team@yourcompany.com
MAIL_PASSWORD=<the app password>
MAIL_FROM=qa-team@yourcompany.com
```

Save it, then restart the server:

```powershell
powershell -ExecutionPolicy Bypass -File C:\MobPilotServer\update.ps1 -RestartOnly
```

Type the mailbox password into the file yourself. Don't paste it into a chat or a ticket.

**Another admin, or the first one after `-NoAdmin`:**

```powershell
cd C:\MobPilotServer\app
$env:NODE_ENV = 'development'; npm run admin:create; Remove-Item Env:NODE_ENV
```

It asks for the email, name and password (the password isn't shown as you type). Admins can use MobPilot too.

---

## 4. Add and manage people

Open `http://localhost:8790/admin` on the server PC and sign in.

**Add someone:** **Users → Add user**. First name and email are required; last name, phone, team and job title are optional. MobPilot emails them:

- the address to sign in with and a temporary password;
- the link to download MobPilot;
- a note that they choose their own password at first sign-in.

The temporary password stops working after 7 days. Only the newest one works.

**Each person's menu** (the `…` at the end of the row) asks once before it acts:

| Action | What happens |
|---|---|
| **Edit details** | Changes their details. A new email address gets a new temporary password, and they are signed out. |
| **Send new password** | Emails a new temporary password, for someone who lost the first email or forgot their password. |
| **Turn access off / on** | Off: their MobPilot locks within a minute and shows that access was turned off. Agents stop with their work saved, and carry on after access is turned back on. |
| **Sign out everywhere** | Ends their sign-in on every computer. They sign in again with their own password. |
| **Disable / Enable** | Like access off, and they can't sign in to anything until enabled again. |
| **Delete** | Hides them and ends their sign-ins. Their history is kept. |

The status column shows **Active**, **Waiting for first sign-in**, **Temporary password expired** (send a new one), **Email not sent** (check the mailbox in section 3, then **Send new password**), **Access off** or **Disabled**. It also shows when they last signed in, from which computer, and their MobPilot version.

People can reset a forgotten password themselves: **Forgot password** on the sign-in screen emails a link that works for 60 minutes and opens on any office PC.

---

## 5. Build MobPilot for the office

A packaged MobPilot only opens after sign-in, so every build needs three values. The build refuses to start without them.

| Value | Where it comes from |
|---|---|
| `MOBPILOT_SERVER_URL` | The office address, for example `http://192.168.1.20:8790`. People can change it on the sign-in screen. |
| `MOBPILOT_PERMIT_KEYS` | `C:\MobPilotServer\permit-public-key.txt`. The server signs each sign-in with the matching private key. |
| `MOBPILOT_RELEASE_KEYS` | The public keys of your release keys (below), separated by a comma. |

### The release keys (once)

MobPilot installs an update only when it is signed with a key built into it. That stops anyone else from pushing a version to the office.

Make two keys, each straight onto its own USB stick:

```powershell
cd apps\desktop
npm run release:key -- --out E:\mobpilot-release
npm run release:key -- --out F:\mobpilot-release
```

Each asks for a passphrase of at least 12 characters. Keep the passphrases somewhere safe, apart from the sticks. Sign with the first key; keep the second as the spare. If both a key and its spare are lost, everyone has to install the next version by hand.

Each key prints its public key. Put both:

- in `MOBPILOT_RELEASE_KEYS` when you build;
- in `RELEASE_PUBLIC_KEYS=` in `C:\MobPilotServer\server.env` (comma-separated), then restart the server with `update.ps1 -RestartOnly`.

### Build

Raise the version in `apps/desktop/package.json` for every release. MobPilot only installs versions higher than its own.

```powershell
cd apps\desktop
$env:MOBPILOT_SERVER_URL = 'http://192.168.1.20:8790'
$env:MOBPILOT_PERMIT_KEYS = (Get-Content C:\MobPilotServer\permit-public-key.txt -Raw).Trim()
$env:MOBPILOT_RELEASE_KEYS = '<first public key>,<spare public key>'
npm run release:win      # dist\MobPilot-<version>-Setup-x64.exe
npm run release:linux    # dist\MobPilot-<version>-amd64.deb
```

### Sign

```powershell
npm run release:sign -- dist\MobPilot-4.1.0-Setup-x64.exe --key E:\mobpilot-release\release-key-<id>.pem
npm run release:sign -- dist\MobPilot-4.1.0-amd64.deb --key E:\mobpilot-release\release-key-<id>.pem
```

It asks for the passphrase and writes a signature file next to each installer, for example `MobPilot-4.1.0-Setup-x64.exe.sig.json`. It refuses a version it signed before, and one lower than the last it signed.

The first version with sign-in (4.1.0) has to be installed by hand once, from the download page or the invite email. See [INSTALL.md](INSTALL.md). Every version after it arrives as an update.

---

## 6. Publish an update

1. In the admin panel: **Updates → Publish update**.
2. Pick the installer and its signature file, write **What's new** (shown in the app), and choose:
   - **Optional:** people choose when to install it.
   - **Required:** people must install it before they can keep using MobPilot. Use it for a fix that can't wait.
3. **Upload.** The server checks the signature, the size and the contents. A failed upload keeps the draft, so you can try again.
4. **Publish now.** Or **Keep as draft** and publish it later from the row's menu in the **Updates** list.

Do it once for Windows and once for Ubuntu.

MobPilot checks for updates when it starts, after sign-in and every hour. It downloads the update in the background and then shows **Version X is ready** at the foot of the sidebar:

- **Windows:** **Install and restart**. MobPilot closes, installs and opens again. If agents or test runs are going, it asks first.
- **Ubuntu:** **Install and restart** asks for the computer's password. Without that prompt, it shows a `sudo apt install` command to copy into a terminal.

**Withdraw** a published version from its menu in the **Updates** list to stop offering it. Apps that installed it keep it; publish a higher version to replace it.

The download page, `http://<office address>:8790/download`, always offers the newest installers. It detects Windows or Linux (and ARM on Linux) and puts that installer first, lists every published file below with its install steps, and shows the server address in case someone's MobPilot asks for it. The invite emails link to the website's download page instead (`DOWNLOAD_URL`, https://mobpilot-website.vercel.app/download), so the Download button also works at home. That page offers the same installers, and on a Mac it says MobPilot for macOS is coming soon and takes an email address for the waitlist (see `docs/SAAS.md`). The invite emails don't carry the server address.

**Installers kept on the website.** To also offer the installers in the website's Vercel Blob store, this line goes in `C:\MobPilotServer\server.env` (new installs have it; add it to an older install and restart the server):

```
DOWNLOAD_LIST_URL=https://mobpilot-website.vercel.app/assets/downloads.json
```

For each platform, the page then offers whichever is newer: the version published here or the one on the website's list. On the same version it keeps the one published here, because MobPilot updates itself from this server. The server reads the list at most every 5 minutes; when the website can't be reached, it keeps the last list it read. It accepts only links to files under `/downloads/` in a Vercel Blob store. Installers older than 4.1 have no sign-in and no updates, so when the page offers one it leaves out the sign-in steps. Leave the line out, or empty, to offer only what is published here.

---

## 7. Start, stop and restart

| To | Run |
|---|---|
| Restart (after changing `server.env`) | `powershell -ExecutionPolicy Bypass -File C:\MobPilotServer\update.ps1 -RestartOnly` |
| Stop until you start it again | `powershell -ExecutionPolicy Bypass -File C:\MobPilotServer\stop.ps1` |
| Start | The restart command above, or sign out of Windows and in again |

People who are signed in stay signed in while the server is down. Their MobPilot keeps working for 7 days.

Logs are in `C:\MobPilotServer\logs` and are kept for 14 days. `run-server.log` lists every start and stop; `server-<date>.log` and `server-<date>.err.log` hold the server's own output.

---

## 8. Update the server

When the server code in the repository changes:

```powershell
powershell -ExecutionPolicy Bypass -File deploy\office\update.ps1
```

It backs up the database, stops the server, copies and builds the new code, updates the database and starts it again. It takes a few minutes. People stay signed in.

---

## 9. Back up and restore

The task **MobPilot server backup** writes `C:\MobPilotServer\backups\mobpilot-<date>.dump` every day at 13:00 and keeps 14 days. To back up now:

```powershell
powershell -ExecutionPolicy Bypass -File C:\MobPilotServer\backup.ps1
```

Copy a backup to another disk now and then. A backup holds the people, their sign-ins and the release list; the installers themselves are in `C:\MobPilotServer\releases`.

**Restore** (this replaces everything in the database with the backup):

```powershell
powershell -ExecutionPolicy Bypass -File C:\MobPilotServer\stop.ps1
$db = (docker compose -f C:\MobPilotServer\docker-compose.yml --env-file C:\MobPilotServer\compose.env ps -q postgres).Trim()
docker cp C:\MobPilotServer\backups\mobpilot-<date>.dump "${db}:/tmp/restore.dump"
docker exec $db pg_restore -U mobpilot -d mobpilot_api --clean --if-exists --single-transaction /tmp/restore.dump
docker exec $db rm /tmp/restore.dump
powershell -ExecutionPolicy Bypass -File C:\MobPilotServer\update.ps1 -RestartOnly
```

Anyone added or changed after the backup is gone. People whose sign-in started after the backup have to sign in again.

---

## 10. When the PC's address changes

1. In `C:\MobPilotServer\server.env`, change the address in `PUBLIC_WEB_URL`, `API_URL` and `ALLOWED_ORIGINS`. `DOWNLOAD_URL` stays: it is the website's download page, https://mobpilot-website.vercel.app/download, so the invite email's Download button works away from the office too.
2. Restart: `update.ps1 -RestartOnly` (section 7).
3. Tell everyone the new address. In MobPilot they choose **Settings → Your account → Change server address**, or **Change** next to the office server on the sign-in screen.
4. Build the next version with the new `MOBPILOT_SERVER_URL`.

Until they change it, MobPilot keeps working for 7 days without the server.

---

## 11. Other PCs can't reach the server

Check on the server PC:

1. The server answers here: open `http://localhost:8790/download`.
2. The network is **Private** (section 1). On a Public network Windows blocks port 8790.
3. The firewall rule **MobPilot server** exists: **Windows Defender Firewall → Advanced settings → Inbound rules**. If not, run `install.ps1` again and accept the administrator prompt.
4. The address is the one people use: `ipconfig` shows the PC's IPv4 address.

From another PC, `http://<office address>:8790/download` should open. The admin panel answers "not found" there on purpose: it opens on the server PC only.

---

## 12. Keep it safe

- `server.env` and `compose.env` hold the passwords and the sign-in key. Only your Windows account can read them. Don't copy them anywhere else, and don't commit them.
- The sign-in key's private half is in `server.env` (`PERMIT_PRIVATE_KEY`). Replacing it signs everyone out and needs a new MobPilot build with the new `permit-public-key.txt`.
- The release keys live on the USB sticks, never in the repository. The scripts refuse a key folder inside it.
- The server uses plain http on the office network, so passwords cross the Wi-Fi unencrypted. Keep it to the office network until it has HTTPS.

---

## What is where

| Path | What |
|---|---|
| `C:\MobPilotServer\server.env` | The server's settings. |
| `C:\MobPilotServer\compose.env` | The database and queue passwords. |
| `C:\MobPilotServer\permit-public-key.txt` | The public half of the sign-in key, for `MOBPILOT_PERMIT_KEYS`. |
| `C:\MobPilotServer\app` | The server code, built. |
| `C:\MobPilotServer\admin\dist` | The admin panel. |
| `C:\MobPilotServer\releases` | Uploaded installers (the newest 3 per platform are kept). |
| `C:\MobPilotServer\backups` | Daily database backups (14 days). |
| `C:\MobPilotServer\logs` | Server logs (14 days). |
| Docker project `mobpilot-office` | The database (port 5434) and job queue (port 6380), on this PC only. |

`docker compose down -v` in the repository's development setup doesn't touch the office data: it is a separate project with its own volumes.
