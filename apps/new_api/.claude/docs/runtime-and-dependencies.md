# Runtime and dependencies

What a backend runs on, how to keep every environment on the same versions, and how to upgrade
without changing behaviour. The baseline below is a snapshot checked on 2026-11-24 against the npm
registry and the Node.js release index. Check it again before starting a project
(`npm view <package> version`, https://nodejs.org/en/about/previous-releases), and read the target
version's migration guide through the library-docs server (Context7, `mcp-servers.md`) before
changing code. Pipelines, the process manager and rollback are in `deployment.md`; secrets in tracked
config are in `security.md`; the test runner's place in the pyramid is in `testing.md`. The rules come
from two backends that moved to Node 26 in November 2026, one with every major in the list below.

---

## The baseline for a new backend

| Area | Use | Why, and what to watch |
| --- | --- | --- |
| Runtime | **Node 26 LTS**, exact patch (26.13.1) | Active LTS from 2026-10-28, supported to 2029-04-30. Node 24 moved to maintenance on 2026-10-20. 26.13.1 and 24.22.3 are security releases from 2026-11-10: take every one |
| Package manager | the npm that ships with that Node (11.20 with 26.13) | Install-script policy below |
| Framework | **Express 5.3** | Express 4 receives only maintenance. Breaking changes below |
| Language | **TypeScript 6.0.x** | Not 7 yet, although 7.0 is out: `typescript-eslint` 8.74 still declares `typescript <6.1.0`, and `ts-node` needs the JavaScript compiler API that 7 drops |
| ORM | Sequelize 6.37.x | 7 is still an alpha |
| Tests | Vitest 5.1, `maxWorkers` capped | Needs Node ≥ 22.12 and Vite ≥ 6.4. Its default is a worker per CPU thread (below). Jest 30 is fine where it already runs (ESM note below) |
| Lint | ESLint 10, flat config, `typescript-eslint` 8.74 | `.eslintrc` no longer loads at all |
| Validation | Joi 18 | The backend that moved needed no source change from 17 |
| Uploads | multer 2.5 | 1.x is deprecated, with open denial-of-service advisories (see the audit trap) |
| Env files | dotenv 18, `config({ quiet: true })` | 17 and later log a line on every `config()` call |
| IDs | `crypto.randomUUID()` | Drop the `uuid` package |
| Outbound HTTP | Node's `fetch` behind **one** helper, or one shared axios instance | One timeout and error policy either way |
| Process manager (VMs) | pm2 7.1, **fork mode with a pinned interpreter** | Cluster mode runs the daemon's Node, not yours (below) |

Only when the service needs them: firebase-admin 14 (push, modular API), google-auth-library 11,
jwks-rsa 4, openai 7, puppeteer 25 (ESM-only), pdf-parse 2, and for inbound mail mailparser 3 and
email-reply-parser 3 (linear-time quote detection, below).

---

## One Node version, everywhere it runs

**Pin the exact version in every place that chooses a Node, in one commit:**
- `.nvmrc`: the exact version (`26.13.1`).
- `package.json`: `"engines": { "node": ">=26 <27" }`, so npm warns on a wrong major.
- Every Dockerfile stage: `FROM node:26.13.1-alpine`. A floating tag (`node:24-alpine`) moves under
  you; one backend's production image floated while its other images were pinned. Use the `-bookworm`
  variant when the image installs system packages. One backend's Chrome apt list failed on `trixie`.
- CI: the image tag, or `nvm install` / `nvm use` with the exact version.
- The process manager on a VM (below).
- `@types/node`: the same major as the runtime.

**Hold them equal with a test,** so the next bump cannot miss a file:

```ts
// test/runtimePins.test.ts (illustrative)
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const nvmrc = readFileSync(".nvmrc", "utf8").trim();
const pinned = ["Dockerfile", "Development.Dockerfile", ".gitlab-ci.yml"];

describe("one Node version everywhere", () => {
  it.each(pinned)("%s uses the .nvmrc version", (file) => {
    const text = readFileSync(file, "utf8");
    const pins = [...text.matchAll(/node:(\d+\.\d+\.\d+)|nvm (?:install|use) (\d+\.\d+\.\d+)/g)]
      .map((m) => m[1] ?? m[2]);
    expect(pins.length).toBeGreaterThan(0);
    for (const pin of pins) expect(pin).toBe(nvmrc);
  });

  it("@types/node is on the runtime's major", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    expect(pkg.devDependencies["@types/node"]).toMatch(new RegExp(`^\\^?${nvmrc.split(".")[0]}\\.`));
  });
});
```

> **Trap:** pm2 in cluster mode starts the app on the **daemon's** Node, whatever the build used. One
> production server kept running the old Node for weeks after deploys built with the new one. Run the
> app in fork mode with `interpreter: "node@26.13.1"` (pm2 resolves it through nvm), and deploy with
> `pm2 delete <app> || true`, then `pm2 start ecosystem.config.js --only <app>`, then `pm2 save`. A
> `pm2 restart` keeps the old mode and interpreter. Test that the config says fork mode, that the
> interpreter equals `.nvmrc`, and that the deploy script never uses `restart` or `reload`.

**Check what actually runs after every deploy.** Expose `process.version` on an authenticated status
endpoint, or run `node -v` in the container, and compare it with `.nvmrc`. One backend's post-deploy
check reads the running Node from its migration-status endpoint.

---

## Reproducible installs

**Commit the lockfile, and install from it everywhere.**

> **Live bug — do not copy this:** one web app kept `package-lock.json` in `.gitignore`, so every
> uncached build took the newest release in range. On one day four environments ran four different
> versions of the UI library. Another web app still ignores its lockfile, so `npm ci` cannot run there.

- Dockerfile: `COPY package.json package-lock.json ./`, then `RUN npm ci`. Name both files. A
  `package*.json` glob copies whatever exists, so a missing lockfile fails later and less clearly.
- CI and production use `npm ci` too.
  > **Live bug — do not copy this:** one backend's Docker builds use `npm ci`, but its production
  > deploy job still runs `npm install`.
- `npm ci --ignore-scripts` in a production image only if nothing the app loads needs an install
  script. Prove it by starting the app from that image.

**Raise every `^` floor to the version you installed after an audit fix.** The lockfile is what keeps
you patched; the floors decide what a fresh resolve may pick. One backend's declared minimums resolved
to 39 advisories, 2 of them critical, while its lockfile audited clean. After raising the floors, the
same resolve audited 6 low.

**Use `overrides` only for a transitive advisory that its parent has not fixed yet.** Scope it to the
parent where you can. Record why it exists and when to remove it in the commit message and the repo's
notes: `package.json` cannot hold comments.

```json
"overrides": {
  "@firebase/firestore": { "@grpc/grpc-js": "^1.14.7" },
  "minimatch": "^11.0.4"
}
```

**Pin exactly when your code must share a dependency's own copy.** Some packages pin one of their
dependencies to an exact version. If your code imports that dependency too, and both must be the
same copy (one splits what the other parses, or an `instanceof` crosses them), declare both
packages exact, with no `^`, and move them in the same commit. Then check `npm ls <dependency>`:
the tree must hold one copy. One backend splits raw email with the same MIME splitter its mail
parser uses inside; the parser pins the splitter exactly, so a `^` on either side would let a
fresh install resolve two copies that disagree.

```json
"mailparser": "3.14.5",
"@zone-eu/mailsplit": "5.4.31"
```

**Declare an install-script policy with `allowScripts`.**
- **The field.** npm reads `allowScripts` in `package.json`: per dependency, whether its install
  scripts may run (`true`, or a pinned `"pkg@1.2.3"` key) or are skipped (`false`). A denied entry is
  always skipped silently.
- **npm 11 (11.20 ships with Node 26.13).** Unreviewed scripts still run, with a warning listing them.
  `strict-allow-scripts=true` in `.npmrc` makes that warning an install error.
- **npm 12.** Blocks unreviewed scripts by default.
- **Reviewing.** Use `npm approve-scripts <pkg>` and `npm deny-scripts <pkg>` on npm 11; npm 12 calls
  it `npm install-scripts approve`. Then run `npm rebuild` so newly approved scripts run.
- **What to deny.** Telemetry and optional watcher scripts a server never needs.
- **What to approve.** Native modules the app loads. Then start the app to prove nothing it needs was
  skipped.

```json
"allowScripts": {
  "@scarf/scarf": false,
  "@parcel/watcher": false,
  "protobufjs": false
}
```

> **Trap:** `npm audit` cannot see an advisory on a prerelease version. One backend ran an upload
> library at `1.4.5-lts.2`. Its ten or so high denial-of-service advisories are filed against
> `<2.0.0`, and a semver range never matches a prerelease, so the audit was clean. During an upgrade,
> run `npm outdated` and `npm view <pkg> deprecated` for every direct dependency, and treat
> "deprecated" as a finding.

**Cap the test runner's workers in its config.** Vitest starts one worker per CPU thread by
default; Jest uses every core but one. On a 20-thread developer PC, a full run of about 6,000 jsdom
tests held every thread at 99% for about two minutes and froze the desktop. With `maxWorkers: "60%"`
the same suite ran 13 to 14 workers, left about 30% of the CPU idle and finished green in 166 s; a
backend suite of about 10,000 node tests took 21 s under the same cap. A dedicated CI runner can
still raise it from the command line (`vitest run --maxWorkers=100%`).

```ts
// vitest.config.ts
export default defineConfig({
  test: {
    // The default is a worker per CPU thread, which freezes a developer's machine for the whole run.
    maxWorkers: "60%",
  },
});
```

> **Trap:** when Vitest 5 detects an AI agent it reports with `minimal` instead of `default`, and
> `minimal` silences console output from passing tests (`silent: "passed-only"`), even under
> `--silent=false`. Deprecation and `act` warnings from green tests then never reach the agent. Pass
> `--reporter=default` when the warnings are what you are looking for.

**Remove what is never imported, before upgrading anything.**
- One backend dropped a cloud SDK, a serverless toolchain and a native hashing package that the code
  never imported; the code used the pure-JavaScript one.
- Drop `@types/*` for packages that ship their own types.
- Keep `@types/<framework>` on the framework's own major. One backend had Express 5 types on Express 4.

---

## The upgrade procedure

1. **Lock first.** Nothing below means anything while environments install different versions.
2. **Apply the runtime's security release.** Then move majors on schedule. Change all pins in one
   commit, with the equality test above.
3. **Upgrade in batches, ordered by risk.** Each batch is its own commit, with lint, type-check, build
   and the full suite green before the next starts. The order that worked:
   1. runtime and test runner;
   2. the outbound HTTP layer;
   3. leaf majors (SDKs, validators);
   4. parsers and libraries whose output can change;
   5. the web framework;
   6. the compiler.
4. **Read the migration guide for the exact target version first.** Then search the code for every
   removed or renamed API before running anything.
5. **Pair every bump with a guard test that fails if the problem comes back.** For example: Node pins
   equal; no import of a removed client; one PDF reader; one outbound HTTP helper.
6. **Prove behaviour did not change by running the same inputs through both versions.** One backend:
   - replayed 1,873 requests over all 318 routes against Express 4 and 5, comparing the answers and
     the query, body and params each handler received;
   - pinned five real outbound URLs recorded from the old HTTP client byte for byte;
   - classified 38 recorded provider error cases on both versions of a Google library;
   - read 33 sample PDFs with both versions of a PDF parser.
7. **Then move the code onto the new version, in its own commit.** A bump that changes only
   `package.json` leaves code written for the old version: it keeps calling deprecated APIs until a
   later major removes them, and it keeps workarounds for bugs that are fixed.
   - **Collect the deprecations, from three places.**
     - The test run's console, with `--reporter=default` (trap above).
     - Node's own, with `NODE_OPTIONS=--trace-deprecation`.
     - A one-off type-aware lint with `@typescript-eslint/no-deprecated`, which reports every call
       to an API the installed type definitions mark `@deprecated` (the illustrative config below).
   - **Use all three: each misses what another finds.** One web app's green test run printed three
     deprecated APIs. The scan found fifteen, at about 410 call sites, but missed a prop passed
     through wrapper components and set in the component library's app-wide config. Only the test
     run showed that one, as 5,691 warnings. On one backend the tests and Node printed nothing; the
     scan found the push SDK's token-based multicast (below).
   - **Treat each one as a finding.** Change the call to what the warning names, or record why it
     stays.
   - **Remove workarounds the new version makes unnecessary.** Search comments for the package name
     and the old version number: patch packages, shims, wrappers, and "until X is fixed" notes.
   - **Replace a package with a built-in the new runtime ships**, as in "Replacing a package with a
     built-in" below, and drop its `@types/*`.
   - **Adopt a new feature only where it removes code or a known problem.** Do not rewrite working
     code for style in an upgrade commit.
8. **Re-verify each feature branch after merging the batch in.** Take the lockfile from the base
   branch plus the branch's own additions.
9. **Check that production runs what you built.**

```js
// eslint.deprecated.config.mjs — run once: npx eslint -c eslint.deprecated.config.mjs src (illustrative)
import base from "./eslint.config.mjs";
import tseslint from "typescript-eslint";

export default [
  ...base,
  {
    files: ["src/**/*.ts"],
    languageOptions: { parserOptions: { projectService: true } },
    plugins: { "@typescript-eslint": tseslint.plugin },
    rules: { "@typescript-eslint/no-deprecated": "error" },
  },
];
```

Keep features out of upgrade commits, and upgrade commits out of feature branches.

---

## Breaking changes already paid for

### Express 4 → 5

One backend moved 318 routes with no change in answers. These are the changes that made that true:

```ts
// middlewares/requestInput.ts (illustrative)
import express, { type Express, type RequestHandler } from "express";

const refuseNewBodyEncodings: RequestHandler = (req, res, next) => {
  const enc = (req.headers["content-encoding"] ?? "identity").toLowerCase();
  // body-parser 2 also inflates br and zstd before authentication runs; keep 4's answer for those
  if (!["identity", "gzip", "deflate"].includes(enc)) return res.status(415).json({ code: "encoding.unsupported" });
  next();
};

export function useRequestInput(app: Express) {
  app.set("query parser", "extended"); // 5 defaults to "simple": ?tag[]=a arrives as a key named "tag[]"
  app.use(refuseNewBodyEncodings);
  app.use(express.json({ limit: "5mb" }));
  app.use(express.urlencoded({ extended: true, limit: "5mb" })); // 5 defaults extended to false
  app.use((req, _res, next) => {
    if (req.body === undefined) req.body = {}; // 5 leaves it undefined when nothing was parsed
    next();
  });
}
```

- **`req.query` is a getter.** Assigning to it throws. A validator that writes the cleaned query back
  defines the property instead:
  `Object.defineProperty(req, "query", { value, writable: true, enumerable: true, configurable: true })`.
- **A rejected promise from a handler reaches the error handler.** Drop the `asyncHandler` wrappers.
  Drop a controller's own `try/catch` only once its service throws typed errors the error handler maps.
- **Path syntax (path-to-regexp 8):**
  - No bare `*`. Name wildcards (`/*splat`), or use a path-less `app.use(notFoundHandler)`.
  - `:id?` becomes `{/:id}`.
  - No inline regular-expression groups.
  - `req.params` has a null prototype.
- **Removed signatures:**
  - `res.send(status)` → `res.sendStatus(status)`
  - `res.json(obj, status)` → `res.status(status).json(obj)`
  - `res.redirect(url, status)` → `res.redirect(status, url)`
  - `req.param()` and `app.del` are gone.
  - `req.host` now includes the port; use `req.hostname`.
- **Router 2 keeps no mount path on its layers.** A test that walks routes needs the mounts from a
  list: `export const API_MOUNTS = [["/users", usersRouter], …]`, looped with `routes.use(path, router)`.
- **Turn off ETags and send `Cache-Control: no-store` on the API** (`app.set("etag", false)`; the
  response rules are in `api-limits-and-errors.md`). In one backend a 304 never settled an HTTP
  client's request that carried an `AbortSignal`, so a search hung. ETags also kept account data in
  the browser's disk cache.

> **Trap:** a sub-app (`const routes = express()`) keeps its own settings, so `etag` and
> `x-powered-by` switched off on the main app stay on for every route under it. One backend still sent
> ETags after the fix for this reason. Mount `express.Router()` instances, not apps.

### TypeScript 5.9 → 6.0

```diff
 {
   "compilerOptions": {
-    "baseUrl": "src",
-    "paths": { "@/*": ["*"] },
+    "paths": { "@/*": ["./src/*"] },
+    "ignoreDeprecations": "6.0",
     "module": "commonjs",
     "moduleResolution": "node"
   }
 }
```

- **`baseUrl` is deprecated** and is no longer a lookup root. Prefix every `paths` entry instead.
- **`moduleResolution: "node"` (node10) is deprecated.** `ignoreDeprecations: "6.0"` silences that
  for one major.
- **Keep `module: "commonjs"` while `ts-node` runs development.** `ts-node` emits with the tsconfig's
  `module`, so `preserve` with `bundler` (the setting that is ready for TypeScript 7) would hand Node
  ESM imports in `npm run dev`. Move to `bundler` when the dev runner changes.
- **Side-effect imports are now type-checked.** `import "dotenv/config"` fails under node10 resolution
  with dotenv 18's exports map. Use `import { config } from "dotenv"; config({ quiet: true });`.
- **Raise `lib`.** A newer `@types/node` needs `lib` at `es2022` or later for `Array.prototype.at`.
- **TypeScript 7** waits for `ts-node` and `typescript-eslint` to support it. Then switch to `bundler`
  and drop `ignoreDeprecations`.

### Replacing a package with a built-in

- **`uuid` → `crypto.randomUUID()`.**
- **axios → one `fetch` helper.**
  - Throw on non-2xx: bare `fetch` resolves on 4xx and 5xx, and retry logic reads `Retry-After`.
  - Time out with `AbortSignal.timeout(ms)`.
  - Keep the query encoding the API accepted before. axios keeps `:` `$` `,` and encodes a space as
    `+`. One partner API suspended a token past two requests a second, so a changed URL was not a
    harmless difference.
  - Record real URLs from the old client and pin them in tests.
  - A guard test fails on any axios import or any `fetch(` outside the helper.

```ts
// utils/httpJson.ts (illustrative)
export class HttpStatusError extends Error {
  constructor(readonly status: number, readonly body: unknown, readonly headers: Headers) {
    super(`HTTP ${status}`);
  }
}
export class HttpTimeoutError extends Error {}
export class HttpNetworkError extends Error {}

export async function getJson<T>(url: string, opts: { headers?: HeadersInit; timeoutMs: number }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { headers: opts.headers, signal: AbortSignal.timeout(opts.timeoutMs) });
  } catch (err) {
    if (err instanceof DOMException && err.name === "TimeoutError") throw new HttpTimeoutError(url, { cause: err });
    throw new HttpNetworkError(url, { cause: err });
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new HttpStatusError(res.status, body, res.headers);
  return body as T;
}
```

### Library majors

- **multer 2.** A file of exactly `limits.fileSize` is now accepted; 1.x refused it. Drop any `+ 1`
  you added to the limit, and test the boundary.
- **email-reply-parser 3.** Same API and type definitions; the optional `re2` dependency is gone, and
  every quote-header pattern now runs in linear time. One backend's hostile quote-header line took
  5.4 s on 2.x and 11 ms on 3.0, measured on the parser alone. Keep your own limits on body size and
  line length anyway: an inbound-mail parser reads text a stranger wrote, and the limits stay as
  defence in depth.
- **firebase-admin 14.** The namespaced default export is gone.
  ```ts
  import { cert, getApps, initializeApp } from "firebase-admin/app";
  import { getMessaging, type Message } from "firebase-admin/messaging";

  const app = getApps()[0] ?? initializeApp({ credential: cert(serviceAccount) });
  await getMessaging(app).send(message satisfies Message);
  ```
- **firebase-admin 14.5 deprecates registration tokens for Firebase Installation IDs (FIDs).**
  `sendEachForMulticast({ tokens })` still works, but `tokens` is marked deprecated in favour of
  `fids` (`FidMulticastMessage`), which the package notes will become the only `MulticastMessage`
  in the next major. The web SDK deprecates `getToken` and `deleteToken` the same way. That is a
  client and server migration (what the client registers, what the server stores, how stale
  entries are pruned), not a rename: plan it with every client app before taking firebase-admin 15.
- **google-auth-library 10+.** `DefaultTransporter` is gone; use `new Gaxios().request(...)`. Do not
  switch to a revoke helper that puts the token in a URL (`sessions-and-tokens.md`).
  > **Trap:** never set `GOOGLE_SDK_NODE_LOGGING` on a server. It logs bearer and refresh tokens.
- **dotenv 17+.** Pass `{ quiet: true }`. `process.loadEnvFile` parses some edge cases differently,
  so it is not a drop-in replacement.
- **pdf-parse 2 (pdf.js 5).**
  - Route every PDF through one reader: `new PDFParse({ data }).getText()`, then `destroy()`.
  - Pass it an owned copy of the bytes. Node pools Buffers under about 32 KB as slices of a shared
    pool, and pdf.js transfers its input to a worker, which would detach the pool.
- **puppeteer 25 is ESM-only.** A CommonJS build still loads it through Node 26's `require(esm)`. On
  servers, use the system Chrome through an environment path.
- **ESLint 10.**
  - Three new recommended rules: `no-unassigned-vars`, `no-useless-assignment` and
    `preserve-caught-error`.
  - Fix them, or set them to `warn` for one batch so the upgrade and the cleanup stay separate commits.
  - Declare `let text: string` without a dead initial value, so the compiler proves every path
    assigns it.
  - Rethrow with `throw new Error(message, { cause: err })`, except where the cause carries tokens.
    Disable the rule on that line, with the reason.
- **Jest with ESM-only dependencies** (for example, sanitize-html 2.18's parsers). Use
  `preset: "ts-jest/presets/js-with-ts"` with a `transformIgnorePatterns` that lets those packages
  through, or move the suite to Vitest.

---

## Checklist

- [ ] `.nvmrc`, `engines`, every Dockerfile stage, CI and the process manager name the same Node; a
      test holds them equal; `@types/node` is on the same major.
- [ ] The latest security release of that Node line is applied.
- [ ] VMs run pm2 in fork mode with a pinned interpreter, deployed with delete → start → save.
- [ ] After a deploy, the running Node and package versions match what was built.
- [ ] The lockfile is committed; Docker, CI and production install with `npm ci`.
- [ ] After an audit fix, every `^` floor equals the installed version.
- [ ] Each override has a recorded reason and a removal condition.
- [ ] `allowScripts` lists the reviewed install scripts; the app starts after `npm ci`.
- [ ] Deprecated and prerelease direct dependencies are checked by hand, not only by `npm audit`.
- [ ] Packages that must share one copy of a dependency are pinned exactly and moved together;
      `npm ls` shows one copy.
- [ ] The test runner's `maxWorkers` is capped in its config.
- [ ] Unused dependencies and redundant `@types/*` are removed before an upgrade.
- [ ] Each upgrade batch is its own commit with lint, type-check, build and the full suite green.
- [ ] Each bump has a guard test, and a before/after comparison where output could change.
- [ ] After each batch, the code was moved onto the new version in its own commit: deprecations
      read as findings, workarounds for the old version removed, built-ins adopted where they
      replace a package.
- [ ] Express 5: query parser, body default, `req.query` writes, path syntax, routers instead of
      sub-apps, ETags off with `no-store` on the API.
