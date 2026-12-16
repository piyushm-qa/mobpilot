# MobPilot 4.1: install and first-run guide

MobPilot is an AI QA studio for **Android apps** and **websites**. A Claude agent explores your app, asks you questions, and writes manual-QA test cases, bug reports and runnable **Appium (WebdriverIO + TypeScript)** or **Playwright** scripts.

This guide covers everything you need to do after downloading the installer.

From version 4.1, MobPilot opens only after you sign in with the account your admin made for you. You get an email with a temporary password and a link to the download page. After this one install, new versions arrive inside MobPilot.

---

## 1. Pick your download

Open the download link from your invite email (`http://<office server>:8790/download`). The page sees whether you are on Windows or Linux and offers that installer at the top; **All downloads** lists every file, with the install steps.

| File | For |
|---|---|
| `MobPilot-4.1.0-Setup-x64.exe` | Windows 10/11 (64-bit). Installs with Start-menu and desktop shortcuts. |
| `MobPilot-4.1.0-amd64.deb` | Ubuntu / Debian (64-bit). Installs into the app menu. |

There is no portable .exe any more: it can't update itself.

---

## 2. Install MobPilot

### Windows

1. **If an older MobPilot was installed for all users**, remove it first: **Settings → Apps → MobPilot → Uninstall**. Your projects and settings stay. (Not sure? If it was installed to `C:\Program Files\MobPilot`, it was for all users.)
2. Double-click `MobPilot-4.1.0-Setup-x64.exe`.
3. If **"Windows protected your PC"** appears (the build is not code-signed yet), click **More info**, then **Run anyway**.
4. Choose **Only for me**. MobPilot can then install its own updates without asking for an administrator.
5. Keep the suggested folder and click **Install**.
6. Start **MobPilot** from the Start menu or the desktop shortcut.

### Linux (Ubuntu / Debian)

```bash
sudo apt install ./MobPilot-4.1.0-amd64.deb
```

This also upgrades an older MobPilot in place. Then open **MobPilot** from the app menu.

---

## 2a. Sign in

1. MobPilot asks for the **office server address** the first time, if it doesn't know it yet (the installers from the office server have it built in). The download page shows it under **After you install**, for example `http://192.168.1.20:8790`; the invite email doesn't include it.
2. Sign in with your email and the **temporary password** from the invite email. It works for 7 days.
3. Choose your own password: at least 8 characters, and not one that is easy to guess. MobPilot opens.

| Good to know | |
|---|---|
| **Forgot your password** | **Forgot password** on the sign-in screen emails you a link. Or ask your admin for a new temporary password. |
| **Working away from the office** | MobPilot checks with the office server every minute. Without it, it keeps working for 7 days, then asks you to connect again. |
| **Your account** | **Settings → Your account** shows who is signed in, the server, how long MobPilot works offline, and **Change password** and **Sign out**. |
| **Access turned off** | If your admin turns your access off, MobPilot locks within a minute. Agents stop with their work saved and carry on after access is back. |

---

## 2b. Updates

MobPilot checks for new versions when it starts and every hour, and downloads them in the background. When one is ready, the foot of the sidebar shows **Version X is ready**.

- **Windows:** click **Install and restart**. MobPilot closes, installs and opens again, with your data. If agents or test runs are going, it asks first.
- **Ubuntu:** click **Install and restart** and type your computer password when asked. If that prompt doesn't appear, MobPilot shows a `sudo apt install …` command to copy into a terminal.
- A **required** update has to be installed before you can keep working. **Settings → Updates** shows your version, the last check and **Check for updates**.

---

## 3. What is set up automatically

You do **not** need to configure any of the following. They ship inside MobPilot:

- **MCP server.** It gives the agent its device, browser, test-case, bug and script tools. A fresh config is generated for every agent session.
- **Agent skills.** The QA workflow, test-case writer, bug reporter, Appium script author, Playwright script author, locator healer and others are written into MobPilot's own agent folder on each session and update with new versions.
- **Appium 2 + UiAutomator2 driver, WebdriverIO, Playwright Test, esbuild.** These run on MobPilot's built-in Node.js, so **you don't need to install Node.js**.
- **Isolation.** The agent uses only MobPilot's MCP server and skills. Your personal Claude Code settings and other MCP servers are not touched and can't interfere.

---

## 4. One-time prerequisites

On first launch, the **setup guide** opens and checks your machine. Anything missing is listed under **Downloads & install guide** with download buttons and a copyable command for your OS. You can reopen it any time from **Settings → Environment → Open setup guide**.

| Tool | Needed for | Required |
|---|---|---|
| Claude Code CLI (signed in) | The AI agent | Yes |
| Android platform-tools (`adb`) | Talking to the phone or emulator | Yes, for Android |
| Java JDK 17 | The Appium UiAutomator2 driver | Yes, for Android |
| Playwright Chromium | Web projects | Yes, for web (one click in the app) |
| Android Studio (emulator) | Virtual devices | Optional |
| scrcpy | External high-FPS mirror | Optional |

### 4.1 Claude Code CLI

**Windows (PowerShell):**

```powershell
irm https://claude.ai/install.ps1 | iex
```

**Linux / macOS:**

```bash
curl -fsSL https://claude.ai/install.sh | bash
```

Then **sign in once**. Open a terminal, run `claude`, and follow the login prompt. Restart MobPilot afterwards.

MobPilot finds Claude automatically in the usual locations:
- Windows: `%USERPROFILE%\.local\bin\claude.exe` or `%APPDATA%\npm\claude.cmd`.
- Linux: `~/.local/bin/claude`, npm global, `/usr/local/bin`.

If yours is elsewhere, set the path in **Settings → Agent**.

Choose the agent's model in **Settings → Agent**, or from the model name at the top of a conversation in Studio: Haiku 5.5, Sonnet 5.5, Opus 5.5 (recommended) or Fable 5.2, Claude Code's own default, or any other model ID. Each comes with what it is good for and its API price. An open session moves to the new model with your next message, never in the middle of a turn.

### 4.2 Android platform-tools (adb)

**Windows:**

```powershell
winget install Google.PlatformTools
```

Or download the [platform-tools zip for Windows](https://dl.google.com/android/repository/platform-tools-latest-windows.zip). Unzip it to `C:\Android\platform-tools`, then set **Android SDK location** in the setup guide to `C:\Android`.

If your phone isn't listed, install the [Google USB driver](https://developer.android.com/studio/run/win-usb) or your phone maker's USB driver.

**Ubuntu / Debian:**

```bash
sudo apt install -y android-sdk-platform-tools
```

If you already have Android Studio, MobPilot detects its SDK automatically:
- Windows: `%LOCALAPPDATA%\Android\Sdk`.
- Linux: `~/Android/Sdk`, or `ANDROID_HOME` in your shell profile.

### 4.3 Java JDK 17

**Windows:**

```powershell
winget install EclipseAdoptium.Temurin.17.JDK
```

If you use the graphical installer instead, tick **"Set JAVA_HOME"**.

**Ubuntu / Debian:**

```bash
sudo apt install -y openjdk-17-jdk
```

Restart MobPilot after installing so it picks up `JAVA_HOME`.

### 4.4 Playwright Chromium (web projects)

In the setup guide, click **Install Chromium**. The download is about 150 MB and lands in the shared Playwright cache:
- Windows: `%LOCALAPPDATA%\ms-playwright`.
- Linux: `~/.cache/ms-playwright`.

### 4.5 Optional tools

- **Emulator:** install [Android Studio](https://developer.android.com/studio). Open **Device Manager → Create device**, pick a Pixel image (API 30+) and finish. You can start it from MobPilot's **Devices** page.
- **scrcpy:** `winget install Genymobile.scrcpy` (Windows) or `sudo apt install -y scrcpy` (Linux).

When everything is installed, click **Re-check** in the setup guide. All items should turn green.

---

## 5. Connect your Android phone

1. On the phone, open **Settings → About phone** and tap **Build number** 7 times to unlock Developer options.
2. Open **Settings → System → Developer options** and turn on **USB debugging**.
3. Connect the phone with a USB **data** cable.
4. On the phone, accept **"Allow USB debugging?"**. Tick **Always allow from this computer**.
5. In MobPilot, click **Refresh** on the device step or the **Devices** page. The phone should show as **ready**.

If it shows **unauthorized**, unlock the phone and accept the prompt. If it doesn't appear at all, try another cable or USB port, and on Windows install the USB driver from 4.2.

---

## 6. Your first project

1. Create a project:
   - **Android app:** choose the app from the **installed apps** dropdown on your phone. You can also type a package name such as `com.example.shop`.
   - **Website:** enter the start URL, for example `https://staging.example.com`.
2. **Add your documents** (SOW, PRD, specs, test accounts) under **Documents**.
   - Supported formats: PDF, DOCX, MD, TXT, HTML, CSV, JSON, PNG, JPG and WEBP, up to 40 MB each.
   - Old `.doc` files must be saved as `.docx` or PDF first.
   - The agent reads these in full. This works better than pasting a long description.
3. Open **Studio** and start an agent session. The agent reads your documents, **asks you clarifying questions** inline, then proposes a test plan. It starts testing only after you approve.
4. Review the results:
   - **Test cases** and **Bugs** are written in manual-QA format. Environment or setup errors are never filed as bugs; such cases are marked *blocked* instead.
   - **Scripts:** generated Appium / Playwright code. Run it, heal it, or export it as a standalone project with a CI workflow.
   - **Runs:** history, step screenshots, logs and HTML reports.

---

## 7. Where your data lives

| | Windows | Linux |
|---|---|---|
| Projects, runs, scripts, settings | `%APPDATA%\MobPilot\` | `~/.config/MobPilot/` |
| Integration tokens (Jira, ClickUp) | Encrypted with the OS keychain | Encrypted with the OS keychain |

Uninstalling MobPilot keeps this folder. Delete it manually for a clean reset.

---

## 8. Troubleshooting

| Symptom | Fix |
|---|---|
| **"Reconnecting to the MobPilot service…"** banner | Usually clears by itself within a few seconds. If it stays, restart MobPilot. MobPilot uses port **8686** and picks another free port if that one is taken. |
| Agent says **"Not logged in"** | Run `claude` in a terminal, sign in, then restart MobPilot. |
| **"Claude CLI not found"** | Install it (4.1), or set its path in **Settings → Agent**. |
| **"adb not found"** | Install platform-tools (4.2) and set **Android SDK location** in Settings → Environment. |
| Appium script fails with a **Java / JAVA_HOME** error | Install JDK 17 (4.3) and restart MobPilot. |
| Phone listed as **unauthorized** | Unlock the phone and accept the USB-debugging prompt. |
| No phone in the list | Check that USB debugging is on, try a data cable or another port, then click **Refresh**. On Windows, install the USB driver. |
| Web project: **"Chromium is not downloaded"** | Click **Install Chromium** in Settings → Environment. |
| Windows SmartScreen blocks the installer | Click **More info → Run anyway**. The build is not code-signed yet. |
| **"Can't reach the MobPilot server"** at sign-in | Check that you're on the office network and the address is right (**Change** next to the office server). The server PC has to be on. |
| **"Your temporary password has expired"** | Ask your admin to send a new one, or use **Forgot password**. |
| Update says **"The update didn't finish"** | Click **Try again**. On Windows, if MobPilot was installed for all users, uninstall it and install the latest version **Only for me** (section 2). |
| Two MobPilots in the Start menu | An old copy installed for all users is still there. Uninstall the one in `C:\Program Files\MobPilot`. |
| Linux: MobPilot closes at start, the terminal says **"chrome-sandbox … is not configured correctly"** | The first 4.0.0 `.deb` set this up wrong on Ubuntu 23.10 and newer. Install the current `.deb` (version 4.0.0-1) again, or run `sudo chown root:root /opt/MobPilot/chrome-sandbox && sudo chmod 4755 /opt/MobPilot/chrome-sandbox`. Don't start MobPilot with `--no-sandbox`. |
| **"Description is too long"** | The limit is 100,000 characters. Upload long SOW / PRD files under **Documents** instead. |

Still stuck? Open **Settings → Environment**. Every failing check has a **How to fix** section with exact steps for your OS.
