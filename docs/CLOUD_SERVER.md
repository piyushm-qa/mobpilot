# The MobPilot cloud server

One Vercel project, `mobpilot-website`, serves three things from one address, `https://mobpilot-website.vercel.app`:

- **The website** (`apps/website`): sign-up, sign-in, the account page and the download page.
- **The admin panel** (`apps/admin`) at `/admin`.
- **The server** (`apps/new_api`) at `/api`, as one Vercel Function. The desktop app signs in and checks for updates here.

The database is Neon (free plan), added to the project through Vercel's Neon integration. Installers are kept in Vercel Blob. Emails go out through the Gmail account in the `MAIL_*` settings.

This replaces the office server (`docs/OFFICE_SERVER.md`).

---

## 1. How people get in

1. Someone signs up on the website and gets **Confirm your email**.
2. When they confirm, every admin gets **New sign-up waiting for approval**, with their name, email and a link to Users.
3. In the admin panel, **Users** lists them as **Waiting for approval**. **Approve** turns on their desktop access and sends them **You can now use MobPilot** with the download link.
4. They sign in to the MobPilot app with the email and password they chose. Until they are approved, the app says their admin has not given them access yet, and the website's account page says **Waiting for approval**.

People you add yourself in Users work as before: they get an email with a temporary password and can sign in straight away.

## 2. Admin sign-in

The admin panel asks for your email and password, then for a 6-digit code sent to your email.

- A code is valid for 10 minutes and works once. After 5 wrong tries, sign in again.
- **Send a new code** works once a minute, 3 times per sign-in.
- The website and the desktop app don't ask for a code.

## 3. Publishing an update

Publishing looks the same as on the office server: choose the installer and its `.sig.json` in **Updates → Publish an update**.

- The installer goes from your browser straight to Vercel Blob. The server then reads it back and keeps it only if its size, SHA-512 and first bytes match the signed manifest.
- When you publish, the older installer of that platform and architecture is deleted from Blob. Only the newest one per platform is kept.
- Withdrawing a release whose older file is gone means publishing a new version instead.
- Desktop apps from 4.3.0 download updates straight from Blob. The website's download links go through `/api/app/releases/<uuid>/file`, which redirects to Blob.

### Blob limits on the free plan

| Limit | Amount | What happens when it runs out |
|---|---|---|
| Storage | 1 GB | Uploads fail |
| Downloads | 10 GB a month | Downloads and updates stop until the month resets |

An `.exe` is about 330 MB, so that is about 30 downloads a month in total. Watch it in Vercel → Storage → the Blob store → Usage. Moving the project to Vercel Pro changes no code.

## 4. Daily clean-up

Vercel runs `/api/internal/cleanup` every day at 03:00 India time (21:30 UTC). The route answers only with `Authorization: Bearer <CRON_SECRET>`, which Vercel sends itself. It removes:

- drafts older than 7 days, and their files in Blob;
- Blob files that no release points to, after a day;
- expired rate-limit rows and old sign-in codes.

The result is in the function's logs (Vercel → Logs, path `/api/internal/cleanup`).

---

## 5. Deploying

From the repository root, on a PC with the Vercel CLI signed in to the project's team:

```bash
npm run deploy:vercel            # a preview deployment
npm run deploy:vercel -- --prod  # production
```

The script builds the admin panel and puts the website, the panel and the server together in `.vercel-deploy/` (git-ignored), checks that no secret is in it, and runs `vercel deploy`. Vercel installs and builds the server on Linux.

| Option | What it does |
|---|---|
| `--no-build` | Uses the admin panel already built in `apps/admin/dist` |
| `--dry-run` | Puts the folder together without deploying |

Preview deployments sit behind Vercel's login. Check them with `vercel curl <url>/api/health`. Sign-in in a browser works only on production, because the server accepts requests only from `ALLOWED_ORIGINS`.

## 6. First-time set-up

Do these once, in this order. Commands run in `apps/new_api`; the Vercel CLI must be linked through `apps/website`.

1. **Database.** Add Neon: `vercel integration add neon` (free plan, region Singapore). Then pull its settings to a file **outside the repository** and create the app's database role:

   ```bash
   vercel env pull <outside-repo>/neon.env --cwd ../website
   node scripts/cloud-setup.js db --env-file=<outside-repo>/neon.env --state=<outside-repo>/cloud-db.env
   ```

   This stores `APP_DATABASE_URL` in Vercel and writes the migration addresses to the state file, readable only by you. Delete `neon.env` afterwards.

2. **Secrets.** `node scripts/cloud-setup.js secrets` creates `JWT_SECRET`, `CRON_SECRET` and `PERMIT_PRIVATE_KEY` in Vercel and prints the permit's public key, which the desktop build needs.

3. **Settings.** `node scripts/cloud-setup.js settings --site=https://mobpilot-website.vercel.app --mail-user=<sending address>`. Add `--preview-mail-to=<your address>` so preview deployments send every email to you only.

4. **Mail password.** In Vercel → mobpilot-website → Settings → Environment Variables, add `MAIL_PASSWORD` (the Gmail app password) for Production and Preview, as sensitive.

5. **Blob.** Connect a Blob store to the project (Vercel → Storage), which sets `BLOB_READ_WRITE_TOKEN`. Add `RELEASE_PUBLIC_KEYS` with the release key's public key (`npm run release:key` prints it).

6. **Tables and the first admin.**

   ```bash
   node scripts/cloud-setup.js run --state=<outside-repo>/cloud-db.env -- migrate:all
   node scripts/cloud-setup.js run --state=<outside-repo>/cloud-db.env -- seed:all
   node scripts/cloud-setup.js run --state=<outside-repo>/cloud-db.env -- admin:create
   ```

   Then open the admin panel, choose **Forgot password**, and set your own password from the email.

7. **Deploy** a preview, check it, then deploy to production (section 5).

## 7. Settings

All are Vercel environment variables for Production and Preview. Secrets are marked sensitive in Vercel, so nobody can read them back.

| Setting | Set by | Secret |
|---|---|---|
| `DATABASE_URL`, `DATABASE_URL_UNPOOLED` and other `PG*`, `POSTGRES_*` and `NEON_*` values | The Neon integration (the owner role; the server removes them at start) | Yes |
| `APP_DATABASE_URL` | `cloud-setup.js db` | Yes |
| `JWT_SECRET`, `CRON_SECRET`, `PERMIT_PRIVATE_KEY` | `cloud-setup.js secrets` | Yes |
| `MAIL_PASSWORD` | You, in Vercel | Yes |
| `BLOB_READ_WRITE_TOKEN` | Connecting the Blob store | Yes |
| `RELEASE_PUBLIC_KEYS` | You | No |
| `NODE_ENV`, `COOKIE_SECURE`, `TRUST_PROXY_HOPS`, `ADMIN_LOOPBACK_ONLY`, `ADMIN_SIGNIN_CODE`, `SIGNUP_MODE`, `QUEUE_MODE`, `QUEUE_WORKERS`, `RATE_LIMIT_STORE`, `RELEASE_STORAGE`, `DB_SESSION_TIMEOUTS`, `DB_POOL_MAX`, `MAIL_HOST`, `MAIL_PORT`, `MAIL_SECURE`, `MAIL_FROM_NAME`, `MAIL_USERNAME`, `MAIL_FROM`, `PUBLIC_WEB_URL`, `ALLOWED_ORIGINS`, `ADMIN_PANEL_URL`, `DOWNLOAD_URL` | `cloud-setup.js settings` | No |
| `MAIL_REDIRECT_TO` (Preview only) | `cloud-setup.js settings --preview-mail-to` | No |

A changed setting takes effect at the next deployment.

## 8. How the server runs without its own machine

- **Mail** (`QUEUE_MODE=direct`): there is no Redis or worker. An email is sent right after the answer, with 3 tries (now, after 5 s, after 20 s), and each one is logged in `queue_logs`.
- **Rate limits** (`RATE_LIMIT_STORE=postgres`) are counted in the `rate_limits` table, so every function instance shares them.
- **Organizations** (trials and schema provisioning) are off: `/api/organizations` is not mounted, because provisioning needs a separate worker.
- **The database role** `mobpilot_app` owns nothing and has only the rights the migrations grant. Its idle-in-transaction timeout is set on the role, because Neon's pooler refuses settings at connect time.

## 9. Desktop builds for the cloud

Build with `MOBPILOT_SERVER_URL=https://mobpilot-website.vercel.app` and the cloud's permit public key. Sign installers with the release key whose public key is in `RELEASE_PUBLIC_KEYS`. Apps built for the office server get the first cloud build as an update from the office server, signed with the office key as well; after that, the office server can be switched off.
