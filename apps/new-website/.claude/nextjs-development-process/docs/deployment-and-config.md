# Deployment and configuration

How `next.config` is set up, how environment variables reach the build and the server, and
what changes between deploying to Vercel and self-hosting a Node server or container. Read it
before touching `next.config.*`, adding an environment variable, changing the Dockerfile, or
upgrading Next.

The deploy target is a detected axis (`variants.md`). Many rules here differ by target; the
most expensive Next.js deployment bugs come from applying a Vercel assumption to a self-hosted
fleet — where caches, images and invalidation are your problem, not the platform's.

---

## `next.config.ts` — the baseline

```ts
// illustrative — take the real values from the repo
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  cacheComponents: true,                 // v16; only if the repo has adopted it — variants.md
  reactCompiler: false,                  // opt-in; see performance.md before enabling
  output: process.env.NEXT_OUTPUT === 'standalone' ? 'standalone' : undefined,
  poweredByHeader: false,
  images: {
    remotePatterns: [{ protocol: 'https', hostname: 'cdn.example.com', pathname: '/uploads/**' }],
    qualities: [60, 75, 85],             // allowlist, required in v16 — performance.md "Quality"
  },
  experimental: {
    optimizePackageImports: ['date-fns'], // big libs not already optimized by default
  },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }]; // auth-and-security.md
  },
};

export default nextConfig;
```

**Every key in `next.config` is a production decision.** It changes rendering, caching or
bundling for every route. A config change gets its own line in the PR description, and its
effect is verified on a production build, not in dev.

**Things that are not config any more (v16):** `eslint` (removed with `next lint`),
`experimental.ppr` / `experimental.dynamicIO` (replaced by `cacheComponents`), middleware
flags (renamed to `*Proxy*`, e.g. `skipProxyUrlNormalize`). Run the official codemods when
upgrading rather than editing by hand.

**Image defaults changed in v16**: `16` is no longer in `imageSizes`, the default
`minimumCacheTTL` went up, the default `qualities` is `[75]`, and local images with query
strings need `images.localPatterns`. A repo that relied on the old defaults must set them
explicitly — check the rendered `srcset` after upgrading.

---

## Environment variables

| Kind | Example | Available | Inlined when |
| --- | --- | --- | --- |
| Server-only | `BACKEND_URL`, `SESSION_SECRET` | Server Components, Actions, Route Handlers, `proxy.ts` | read at runtime (`process.env` on the server) |
| Public | `NEXT_PUBLIC_SITE_URL` | everywhere | **build time** — the value is baked into the JS |

**`NEXT_PUBLIC_*` values are frozen at build.** One image promoted from staging to production
carries staging's public values. Either build per environment, or keep environment-specific
values server-only and pass them down as props from a Server Component. The security half of
this rule — never put a secret behind `NEXT_PUBLIC_` — is in `auth-and-security.md`.

**Validate env at boot, on the server.** One `lib/server/env.ts` parses `process.env` with zod
and is imported by everything that reads config; a missing variable fails the start, not the
first request that needs it. The client equivalent parses only `NEXT_PUBLIC_*` keys.

**`.env*.local` is never committed; `.env.example` is.** Every variable the app reads is listed
in `.env.example` with a placeholder and a one-line comment.

> **Trap:** reading `process.env.X` at module top level in code that is prerendered. The value
> is captured at build time, so a runtime change to `X` does nothing until the next build. If
> it must vary per environment at runtime, read it inside a function that runs per request.

---

## Deploy targets

| Concern | Vercel | Self-hosted Node / Docker |
| --- | --- | --- |
| Data cache, ISR, `'use cache'` storage | managed, shared across instances | in-memory/disk **per instance** unless you configure handlers |
| `revalidateTag` / `updateTag` across instances | handled | **only invalidates the instance that ran it** unless the cache handler coordinates tags |
| Image optimization | managed | runs on your CPU via `sharp`; budget for it or use a loader/CDN |
| Proxy (`proxy.ts`) | platform | runs in your Node server |
| Skew between deploys | `deploymentId` handled | set `deploymentId` yourself |
| Speed Insights / RUM | built in | wire `useReportWebVitals` to your own collector (`performance.md`) |

### Self-hosting rules

**Build with `output: 'standalone'`.** It writes `.next/standalone` with a minimal `server.js`
and only the `node_modules` the server needs. Copy `public/` and `.next/static/` next to it —
standalone does not include them unless served by a CDN.

```dockerfile
# illustrative multi-stage shape
FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:20-alpine AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ARG NEXT_PUBLIC_SITE_URL
RUN npm run build

FROM node:20-alpine AS run
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
USER node
CMD ["node", "server.js"]
```

**More than one instance needs shared cache handlers.** Two config keys, two jobs:

- `cacheHandler` (singular) — ISR, Route Handler responses, optimized images.
- `cacheHandlers` (plural, `{ default, remote }`) — the `'use cache'` / `'use cache: remote'`
  directives.

Point both at a shared store (Redis or equivalent) and implement tag coordination
(`refreshTags()` in the handler) so a `revalidateTag` on one pod is seen by the others.

> **The failure this prevents:** three pods behind a load balancer, default in-memory cache. A
> user edits a record; the Server Action calls `updateTag` on pod A. Their next request lands on
> pod B, which still serves the old value from its own cache. The bug report says "my changes
> sometimes disappear" and never reproduces on a single dev server.

**Set `deploymentId`** from the git SHA or build number so all instances of one release agree,
and clients holding an old build detect the skew and hard-navigate instead of requesting chunks
that no longer exist.

**Install `sharp`** (included automatically in standalone output on recent versions — verify in
the image) and give the container enough memory for image optimization, or use a custom image
loader to a CDN.

**Health check** is a Route Handler (`app/api/health/route.ts`) that returns 200 without
touching the backend; readiness that checks the backend is a separate endpoint so a backend
blip does not cycle every Next pod.

**Put a CDN in front for `/_next/static/*`.** Those files are content-hashed and served with
immutable caching headers; never override them. HTML responses carry the `Cache-Control` Next
sets for the route's rendering mode — do not add a blanket CDN cache rule over HTML, or
personalized pages get cached for everyone.

### Static export

`output: 'export'` produces plain HTML/JS with no server. No Server Actions, no `cookies()`, no
ISR, no proxy, no default image optimizer. Use it only for genuinely static sites — the
detection in `variants.md` must confirm it before any server feature is proposed.

---

## Upgrades

1. Read the upgrade guide for the target major — and the version's bundled docs at
   `node_modules/next/dist/docs/` (v16.2+) — before changing code.
2. Run the official codemods: `npx @next/codemod@canary upgrade latest` for the major, plus targeted
   ones (e.g. `next-lint-to-eslint-cli`, middleware → proxy).
3. Upgrade `next`, `react`, `react-dom`, `@types/react*` and `eslint-config-next` together.
4. Verify on a production build: every route type (static, dynamic, ISR, streamed), every
   Server Action, images, proxy redirects, and the performance numbers from `performance.md`.
5. Record any behaviour change the repo relied on (cache defaults, image sizes) in the PR.

A patch release that fixes a security advisory is not an "upgrade project" — it ships promptly
(`auth-and-security.md`).

---

## Observability

- **Server errors**: `instrumentation.ts` (`register` + `onRequestError`) forwards to the error
  tracker the backend uses; include the route and the digest, never request bodies or cookies.
- **Client errors**: `global-error.tsx` and segment `error.tsx` report the error before
  rendering the fallback.
- **Web Vitals**: `useReportWebVitals` in a small Client Component in the root layout, sending
  to the RUM endpoint (`performance.md` owns what is measured).
- **Logs** are structured and redact tokens and PII — the React frontend folder's
  `security.md` rule about console output applies to server logs too.

---

## Checklist

- [ ] Every `next.config` change is called out in the PR and verified on a production build.
- [ ] No removed/renamed v16 config keys remain (`eslint`, `experimental.ppr`, middleware flags).
- [ ] Image config set explicitly where the repo depended on pre-v16 defaults.
- [ ] Env vars validated at boot; `.env.example` updated; no secret behind `NEXT_PUBLIC_`.
- [ ] Per-environment values are server-only or the build is per-environment.
- [ ] Self-hosted multi-instance: shared `cacheHandler` + `cacheHandlers` with tag coordination.
- [ ] `deploymentId` set for self-hosted releases.
- [ ] Standalone image copies `public/` and `.next/static`; runs as non-root.
- [ ] No CDN rule caches HTML for personalized routes.
- [ ] Upgrades ran codemods, upgraded the React pair together, and re-verified every route type.
- [ ] Server errors, client errors and Web Vitals are reported.
