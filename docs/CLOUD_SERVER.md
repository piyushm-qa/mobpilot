# The MobPilot cloud server

MobPilot has no server of its own to run. Everything sits on three hosted services, behind one address, `https://mobpilot-website.vercel.app`:

| Part | Where | What it does |
|---|---|---|
| The website (`apps/website`) and the admin panel (`apps/admin`, at `/admin`) | Vercel project `mobpilot-website` | Pages only. Vercel forwards every `/api/*` request (except `/api/waitlist`) to the API function. |
| The API (`supabase/functions/api`) | Supabase project `mobpilot` (Mumbai, free plan): one Edge Function called `api` | Sign-up, sign-in, the admin panel's API, the desktop app's sign-in, permits and update checks. Deno and Hono. |
| Accounts and data | The same Supabase project: Postgres, Auth, Cron and Vault | Supabase Auth keeps the accounts. MobPilot's own tables keep sessions, roles, releases, the audit log, rate limits and the email log. |
| Installers | Vercel Blob | The desktop installers, uploaded from the admin panel or listed in `apps/website/assets/downloads.json`. |
| Email | The Gmail account in `MAIL_USERNAME` | Every MobPilot email, sent by the function over SMTP (port 465). |

The desktop app, the website and the admin panel all talk to `https://mobpilot-website.vercel.app/api`. None of them knows the Supabase address.

---

## 1. How people get in

1. Someone signs up on the website and gets **Confirm your email**.
2. When they confirm, every admin gets **New sign-up waiting for approval**, with their name, email and a link to Users.
3. In the admin panel, **Users** lists them as **Waiting for approval**. **Approve** turns on their desktop access and sends them **You can now use MobPilot** with the download link.
4. They sign in to the MobPilot app with the email and password they chose. Until they are approved, the app says their admin has not given them access yet, and the website's account page says **Waiting for approval**.

People you add yourself in Users get an email with a temporary password (valid 7 days) and can sign in straight away. They choose their own password at the first sign-in.

## 2. Admin sign-in

The admin panel asks for your email and password, then for a 6-digit code sent to your email.

- A code is valid for 10 minutes and works once. After 5 wrong tries, sign in again.
- **Send a new code** works once a minute, 3 times per sign-in.
- The website and the desktop app don't ask for a code.
- The email log (`queue_logs`) keeps the code's subject line masked, never the code.

## 3. Publishing an update

In the admin panel, open **Updates → Publish update** and choose the installer and its `.sig.json`.

1. Build the installer (section 9).
2. Sign it on your PC with the release key: `npm run release:sign -- <installer> --key <release-key-….pem>` in `apps/desktop`. You type the key's passphrase. This writes `<installer>.sig.json` next to the installer.
3. Upload both on **Publish update**, then publish the draft.

What happens:

- The installer goes from your browser straight to Vercel Blob. The function then reads it back and keeps it only if its size, SHA-512 and first bytes match the signed manifest, and the manifest is signed by a key in `RELEASE_PUBLIC_KEYS`.
- When you publish, the older installer of that platform and architecture is deleted from Blob. Only the newest one per platform is kept.
- Withdrawing a release whose older file is gone means publishing a new version instead.
- Desktop apps download updates straight from Blob. The website's download links go through `/api/app/releases/<uuid>/file`, which redirects to Blob.

### Installers listed on the website

The website's own list, `apps/website/assets/downloads.json`, holds installers uploaded to Blob by hand under `downloads/<version>/`. Version 4.0.1 is listed this way, without a signature. The function reads this list (`DOWNLOAD_LIST_URL`) and merges it into `/api/app/downloads`, keeping the newest version per platform. It caches the list for 5 minutes.

The desktop app only installs signed releases, so updates always go through **Publish update**. The files under `downloads/` are never deleted by the function: after a newer version is published, delete them by hand and take them out of `downloads.json`.

### Blob limits on the free plan

| Limit | Amount |
|---|---|
| Storage | 1 GB |
| Downloads | 10 GB a month |

Going over a limit can block the store for 30 days. An `.exe` is about 320 MB and a `.deb` about 150 MB, so check the store (Vercel → Storage → the Blob store → Usage) before uploading. While both 4.0.1 files are under `downloads/` (about 470 MB), the first published release fills the store to about 950 MB. Moving the project to Vercel Pro changes no code.

## 4. Daily clean-up

Supabase Cron runs the job `mobpilot-daily-cleanup` every day at 03:00 India time (21:30 UTC). It calls `public.call_daily_cleanup()`, which sends `GET /api/internal/cleanup` to the function through `pg_net`, with `Authorization: Bearer <CRON_SECRET>`. The function's address and the secret come from Supabase Vault (section 6). The job:

- removes drafts older than 7 days, and their files in Blob;
- removes Blob files that no release points to, after a day;
- removes expired rate-limit rows, and sign-in codes, refresh tokens and email links that ended more than a day ago;
- marks emails that a stopped worker left half-done as failed, and invites stuck for an hour as **Email not sent**, so the admin can send them again.

The job also keeps the free project awake: Supabase pauses a free project after a week without requests.

To see the last run, check the function's logs in Supabase (Edge Functions → api → Logs), or run `select status_code, created from net._http_response order by created desc limit 5;` in the SQL editor.

---

## 5. Deploying

All commands run from the repository root. The Supabase CLI runs through `npx supabase` (version 3; the settings are in `supabase/config.jsonc`) and must be linked to the project: `npx supabase link --project-ref <ref>`. Commands that change the hosted project need `--yes`.

| What changed | Command |
|---|---|
| The API (`supabase/functions/api`) | `npx supabase functions deploy api --no-verify-jwt --use-api --yes` |
| The database (a new file in `supabase/migrations`) | `npx supabase db push --yes` |
| Auth settings (`supabase/config.jsonc`) | `npx supabase config push --yes` |
| A function secret | `npx supabase secrets set --env-file <file outside the repository> --yes` |
| The website or the admin panel | `npm run deploy:vercel` (a preview), then `npm run deploy:vercel -- --prod` |

`--no-verify-jwt` is needed because the function checks MobPilot's own tokens, not Supabase's.

`npm run deploy:vercel` builds the admin panel, puts the website and the panel together in `.vercel-deploy/` (git-ignored), writes `vercel.json` with the forwarding route, checks that no secret is in the folder, and runs `vercel deploy`. It needs the Vercel CLI signed in to the project's team, and it takes the Supabase address from the linked project (or `MOBPILOT_API_ORIGIN`).

| Option | What it does |
|---|---|
| `--no-build` | Uses the admin panel already built in `apps/admin/dist` |
| `--dry-run` | Puts the folder together without deploying |

Preview deployments sit behind Vercel's login. Check one with `vercel curl /api/health --deployment <preview url>` (in Git Bash, put `MSYS_NO_PATHCONV=1` in front). Sign-in in a browser works only on production, because the function accepts browser requests only from `ALLOWED_ORIGINS`.

## 6. First-time set-up

Do these once, in this order, for a new Supabase project.

1. **Project.** Create it in the Supabase dashboard (region Mumbai), then link it: `npx supabase link --project-ref <ref>`.
2. **Tables.** `npx supabase db push --yes` creates the tables, the admin panel's roles and the daily clean-up job.
3. **Auth.** `npx supabase config push --yes` turns off Supabase's own sign-up and emails and sets the site address. The function does both itself.
4. **Permit key.** `npm run keys:permit` writes the key that signs the desktop app's permits to `%USERPROFILE%\.mobpilot\permit-key.env` and prints its public key, which every desktop build needs (section 9).
5. **Secrets.** Write the function's secrets (section 7) into a file outside the repository, set them with `npx supabase secrets set --env-file <file> --yes`, then delete the file. The permit key file from step 4 can be set the same way. Never put a secret on the command line.
6. **Vault.** In the SQL editor, store the two values the daily clean-up needs:

   ```sql
   select vault.create_secret('https://<ref>.supabase.co/functions/v1', 'mobpilot_functions_url');
   select vault.create_secret('<the same value as CRON_SECRET>', 'mobpilot_cron_secret');
   ```

7. **The function.** `npx supabase functions deploy api --no-verify-jwt --use-api --yes`. Until every required secret is set, every route answers 503, and the log names the missing ones (never a value).
8. **Vercel.** Add `PROXY_SECRET` to the Vercel project for Production and Preview, as sensitive, with the same value as the function's `PROXY_SECRET`. Connect the Blob store (this sets the `BLOB_*` values) and the waitlist store (`WAITLIST_STORE_ID`).
9. **The first admin.** Run `npm run admin:create -- --env-file=<file> --email=<address> --first-name=<name>`, where the file (outside the repository) holds `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_DB_URL`. It never takes a password. The admin then chooses **Forgot password** on the website's sign-in page.
10. **Deploy** a preview, check it, then deploy to production (section 5).

## 7. Settings

### Function secrets (Supabase)

Set with `npx supabase secrets set`. Supabase adds `SUPABASE_URL`, `SUPABASE_DB_URL` and `SUPABASE_SERVICE_ROLE_KEY` itself. Each function instance reads the values once when it starts; redeploy the function to be sure every instance has a new value.

| Setting | What it is | Secret |
|---|---|---|
| `JWT_SECRET` | Signs the access tokens. At least 32 random characters. | Yes |
| `CRON_SECRET` | The daily clean-up's bearer secret, the same as `mobpilot_cron_secret` in Vault. At least 16 characters. | Yes |
| `PROXY_SECRET` | Shared with Vercel's forwarding route (section 8). At least 32 characters. | Yes |
| `PERMIT_PRIVATE_KEY` | Signs the desktop permit (`npm run keys:permit`). | Yes |
| `MAIL_USERNAME`, `MAIL_PASSWORD` | The Gmail address and its app password. | Yes |
| `BLOB_READ_WRITE_TOKEN` | The Vercel Blob store's token. Without it, updates are off. | Yes |
| `RELEASE_PUBLIC_KEYS` | The release keys' public keys, comma-separated (`npm run release:key` prints each). Without one, updates are off. | No |
| `DOWNLOAD_LIST_URL` | `https://mobpilot-website.vercel.app/assets/downloads.json`. Empty means the website's list isn't merged. | No |

Optional, with their defaults:

| Setting | Default |
|---|---|
| `PUBLIC_WEB_URL` | `https://mobpilot-website.vercel.app` |
| `ALLOWED_ORIGINS` | `PUBLIC_WEB_URL` |
| `ADMIN_PANEL_URL`, `DOWNLOAD_URL` | `PUBLIC_WEB_URL` + `/admin`, `/download` |
| `MAIL_HOST`, `MAIL_PORT`, `MAIL_SECURE` | `smtp.gmail.com`, `465`, `true` (Supabase blocks port 587) |
| `MAIL_FROM`, `MAIL_FROM_NAME` | `MAIL_USERNAME`, `MobPilot` |
| `MAIL_RETRY_MS` | `0,5000,20000`: three tries |
| `SIGNUP_MODE` | `open`; `invite_only` hides sign-up |
| `RELEASE_MAX_MB` | `500` |
| `BCRYPT_COST` | `12` |

For the local tests only: `MOBPILOT_ENV=test`, `COOKIE_SECURE=false`, `MAIL_REDIRECT_TO`, `VERCEL_BLOB_API_URL` and `AUTH_RATE_LIMIT_MAX`. In production, `COOKIE_SECURE=false`, `VERCEL_BLOB_API_URL` or `AUTH_RATE_LIMIT_MAX` makes every route answer 503.

### Vercel

| Setting | What it is |
|---|---|
| `PROXY_SECRET` | The same value as the function's. Sensitive. |
| `WAITLIST_STORE_ID` and the waitlist store's values | The macOS waitlist (`apps/website/api/waitlist.js`). |
| `BLOB_STORE_ID`, `BLOB_READ_WRITE_TOKEN` and the store's other values | Set by connecting the Blob store. |

A changed Vercel setting takes effect at the next deployment.

## 8. How it works without a server of its own

- **Forwarding.** Vercel's route sends `/api/*` to `https://<ref>.supabase.co/functions/v1/api/*` and sets the `x-mobpilot-proxy` header from `PROXY_SECRET`, replacing any value a visitor sent. The function answers 404 to any request without the secret, except the health check and the clean-up. So nobody can call the function directly with a made-up address to get past the per-address limits. The visitor's address is taken from Vercel's forwarding headers only when the secret is there.
- **Accounts.** Supabase Auth keeps each account and its bcrypt password hash. The function checks passwords in the database with pgcrypto, and issues MobPilot's own sessions: a 15-minute access token, and a refresh token that changes at every use. A refresh token used again ends the session, except just after it was replaced: within 5 seconds (two tabs refreshing at once), or a minute for a desktop app that missed the answer.
- **Mail.** There is no queue or worker. An email is sent right after the answer, with three tries (now, after 5 s, after 20 s), and each one is logged in `queue_logs` with the template, subject and a masked recipient, never a link, password or code. An email is lost only when Supabase stops the worker at its time limit. The daily clean-up then marks it as failed, and the admin panel shows the invite as **Email not sent**, with a button to send it again.
- **Rate limits** are counted in the `rate_limits` table, so every function instance shares them.
- **Limits of the free plan.** The function gets 2 seconds of CPU per request; a free project is paused after a week without requests (the daily clean-up prevents that), and the database holds 500 MB.

## 9. Desktop builds

A packaged build needs three values; `apps/desktop/scripts/check-sign-in.mjs` refuses to package without them:

| Setting | Value |
|---|---|
| `MOBPILOT_SERVER_URL` | `https://mobpilot-website.vercel.app` |
| `MOBPILOT_PERMIT_KEYS` | The permit's public key (`PERMIT_PUBLIC_KEY` in the file `npm run keys:permit` wrote). Two keys, comma-separated, while replacing one. |
| `MOBPILOT_RELEASE_KEYS` | Both release public keys: the one you sign with and the spare. |

Version 4.0.1 is the first build for the cloud server. Apps built earlier for the office server don't move by themselves: install 4.0.1 from the download page over them.

To replace the permit key, first publish a desktop build that trusts both the old and the new public key, then change `PERMIT_PRIVATE_KEY`. In the other order, every app locks people out until they install a new build by hand.

## 10. Local development and tests

The local stack needs Docker Desktop for `npx supabase start`. Start only the services you need: the disk on the development PC is small.

```bash
node supabase/tests/api/setup/make-env.mjs        # writes supabase/tests/api/.env.test (git-ignored)
npx supabase functions serve api --env-file supabase/tests/api/.env.test --no-verify-jwt
npm run test:api                                   # end-to-end tests, one file at a time
npm run test:unit                                  # Deno unit tests
```

`supabase functions serve` restarts the function whenever any file under `supabase/` changes, so don't edit there while `test:api` runs.

`npm run dev:admin` runs the admin panel on `http://localhost:5190/admin/` and sends `/api` to the local function. Set `MOBPILOT_PROXY_SECRET` to the `PROXY_SECRET` in `.env.test`, or `MOBPILOT_API` to use another address.
