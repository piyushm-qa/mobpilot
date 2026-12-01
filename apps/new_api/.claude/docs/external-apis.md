# External APIs

Calling third-party APIs that bill per call, and fetching URLs from the server safely: the cost
and abuse controls for every paid call (maps and places, IP lookup, LLM completion, content
moderation, SMS/voice/number provisioning), the SSRF rule for any server-side fetch of a
user-supplied URL, and outbound call hygiene. Neighbours own the rest: webhook signatures
`security.md`, the payment provider `payments.md`, OTP limits `otp.md`, bulk sends
`bulk-processing.md`, stored files and URL fields `storage-and-uploads.md`, inbound timeouts and
the error contract `api-limits-and-errors.md`, kill-switch storage `maintenance-mode.md`.

---

## Keep an inventory of every per-call-billed API

**Every repo lists each paid API it calls, with every column below filled in.** Nobody budgets,
caches or switches off a call that is not on the list. The audits found paid calls on public
routes, before validation and with no cache, limited only by a router-wide IP limiter. Every row
also gets a **per-principal and a global daily budget** in a shared store, a **kill switch** that
stops the spend without a deploy, and a **volume alarm** that reaches more than one person.

| Class | Gate | Cache (explicit key) | On failure or switch-off |
| --- | --- | --- | --- |
| Maps: geocode, reverse geocode | auth, or a per-device limiter plus an IP ceiling (`multi-client.md`); runs **after** validation | coordinates rounded to ~3 decimals; empty results too | **degrade**: answer without location |
| Maps: places search, details, photos | auth + per-user limiter; the server sets the field mask | place id, within the provider's storage terms | **degrade**: manual entry |
| IP-to-location | `req.ip` only, never a client header; skip private addresses | per IP, with a TTL | **degrade**: no location |
| LLM completion, transcription | auth + per-user quota | normalised input, empty answers included | deterministic fallback, or a clear error |
| Content moderation | the owning route's gate | content hash (optional) | **fail closed**: reject, or hold for review |
| SMS, voice, number provisioning | auth + per-destination caps (`otp.md`); the server picks the target | none | refuse; release purchased numbers |

> **Trap:** an unauthenticated or optional-auth endpoint whose handler calls a paid API — anyone
> with a loop spends your budget. The shapes: a public search route that reverse-geocodes
> whatever coordinates arrive, uncached; a public suggestions endpoint that falls through to an
> LLM when the database has no match and caches only non-empty answers, so every nonsense query
> costs a model call; a call-token endpoint with optional auth and no limiter, where anyone mints
> one-hour voice tokens and rings partners' real phones.

**The server chooses what a paid call targets** — the number dialled, the model, the field
mask. The client sends an id, never the target. When the server picks the number dialled, calls
cannot be aimed at arbitrary or premium numbers — but each call still bills per minute and rings
a real person, so the token endpoint needs auth and a limiter too.

**A guest session counts as anonymous.** A guest token anyone can mint from an open endpoint buys
nothing for cost. NAT-aware limiter keying: `multi-client.md`; Redis-backed limiters: `security.md`.

**Validate before you spend.** One backend runs its reverse-geocoding middleware *before* the
Joi schema on a public search route, so a request about to fail validation has already paid for
a lookup. Order the chain auth → limiter → validation → billable work.

**Never let the caller choose what you pay to look up.** An IP-to-location fallback that reads
the address from a client-set header lets the caller pick which public IP is looked up on your
bill. Use `req.ip` with `trust proxy` as a hop count (`security.md`), and never send a private
address to the provider.

## Budgets: count before you call

**Record the spend before the provider call, outside the request transaction.** Counted after,
a crash in between goes uncounted; counted inside the transaction, a rollback erases a call the
provider already charged. An extension backend writes an `api_called` flag atomically *before*
the call and uses a null `credits_charged` as the retry sentinel, keeping settle and refund
idempotent under redelivery. Per-principal budget exceeded → 429; global budget exhausted or
switched off → degrade where the table says so, otherwise 503 with `Retry-After`
(`api-limits-and-errors.md`).

**User-facing metered quotas use a reservation ledger, not read-check-act.** A serverless
backend's old gate allowed overspend from several devices or a double-click, and double-charged
on retry. The fix: reserve, then commit or release, with a sweeper for expired reservations; the
reservation TTL covers the whole retry envelope (raised from 15 to 45 minutes there); and the
gate fails **closed** when the reservation store errors.

## Cache, switch off, alarm

**Cache only results that are safe to reuse for the TTL, under an explicit key.** Cache the
empty answer too, or every miss pays again. An extension backend caches across requests only
immutable external facts, never transitional states. A per-process cache is fine for results
that cannot go stale — across replicas only the hit rate suffers — but a budget counter must be
shared.

**Prefer a deterministic path, and keep the LLM behind a seam.** One backend replaced an LLM
category matcher with Postgres full-text search as a one-line resolver swap.

**Every paid API has its own kill switch** with a decided exemption list and a visible
"suppressed" result (`maintenance-mode.md` "Kill switches"); the `off` state and `isConfigured()`
are in `design-patterns.md`.

**Alarm on volume, not only on errors** — when an API's daily count crosses a fraction of its
budget, and when one principal's share looks wrong. Delivery and confirmation: `observability.md`.

**Moderation fails closed** (`storage-and-uploads.md`); give the provider call a timeout, and
on timeout reject or hold the item.

## Keys and purchased resources

**Paid secret keys stay on the server**, behind a proxy that carries every control above; a key
ever committed is rotated (`security.md`).

> **Trap:** a paid API called from the browser with a key in a `VITE_*` (build-time public)
> variable — any build that sets it ships the key to every visitor, and a native app would need
> its own embedded copy.

**A key that must ship to the browser** (map display, place photos) is referrer-restricted, and
**no stored URL embeds it** — one partner UI strips the key before storing a place-photo
reference. **Request only the fields you render.** With Google Places API (New), at the time of
writing, the highest-tier field in the mask sets the SKU for the whole call. One backend requests
ratings, opening hours, phone, website and an editorial summary, which puts every places call in
the top tier. Check current provider pricing.

**Anything bought per month needs a release path and a two-way reconciliation**, and the release
belongs in the account-deletion cascade (`data-retention.md`).

- **Release** on deactivation as well as deletion, idempotently and after the database commit,
  recording `released_at`, so a re-run or a crash between the two steps is safe.
- **Reconcile both ways:** database-active rows missing upstream, and upstream resources with no
  active row. Page the provider's list to the end; one page is not the inventory.

> **Live bug — do not copy this:** in one backend at the time of writing, no code path releases
> a purchased phone number, so a deactivated or deleted partner's number keeps billing. The
> reconcile cron looks only one way (active rows missing upstream) and lists at most 1000
> numbers, so active rows past that page are marked released once while still being charged.

## Fetching a URL someone else gave you (SSRF)

**Never fetch a user-supplied URL on the server.** Take the file through the upload flow
(`storage-and-uploads.md`), or take an id and build the URL yourself. Storing or showing a URL a
user supplied: `storage-and-uploads.md` "URL fields, and S3 credentials".

> **The failure this prevents:** a "cover image from URL" field validated only as a string of up
> to 500 characters, fetched with a bare `fetch()` for moderation, following redirects with no
> timeout or size cap — any registered user can make the pod request internal addresses, and
> because an unreachable target errors while a reachable one carries on into moderation, the
> difference is a blind reachability oracle. A related shape: extension-sent image URLs fetched
> with a timeout but no scheme, host or private-address check and no size cap, and an admin blog
> cover whose 5 MB limit is checked only after the full download.

If the product truly needs a server-side fetch, apply all six:

1. **Allow-list scheme and host** — `https:` only, hosts from an explicit list.
2. **Check the resolved address, not the name, inside the connection.** Accept only global
   unicast addresses and reject everything else — for example ipaddr.js
   `ipaddr.process(addr).range() === "unicast"`, which also unwraps IPv4-mapped IPv6. That
   refuses, among others, `127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`,
   `169.254.0.0/16` (the cloud metadata address), `100.64.0.0/10`, `::`, `::1`, `fc00::/7`,
   `fe80::/10`, multicast and reserved space; a hand-kept deny list always misses one. Run the
   check in the connection's own `lookup`, so the socket connects to the address you checked: a
   separate resolve, then `fetch`, resolves twice and leaves a DNS-rebinding gap. Node's global
   `fetch` takes no `lookup` option — use an undici `Agent` as the `dispatcher`, or pass `lookup`
   on the `http.Agent`/`https.Agent` for axios or `http.request`. As defence in depth, add
   network egress controls: IMDSv2 with a hop limit of 1, and block metadata and cluster CIDRs.
3. **Re-check after every redirect** — `redirect: "manual"`, steps 1–2 per hop, at most 3 hops;
   require the default port (or an allow-listed one) alongside the host.
4. **Time out the whole exchange**, body included.
5. **Cap bytes while streaming** — abort past the cap; `Content-Length` is only a hint.
6. **Return one uniform error** for refusal, DNS failure, unreachable host, non-2xx, timeout and
   oversize — same status, same message; log the real reason server-side only. The body is
   still untrusted: decode and type-check it per `storage-and-uploads.md`.

```ts
// Illustrative shape only, not verbatim source or a drop-in library.
import { lookup as dnsLookup, type LookupOptions } from "node:dns";
import ipaddr from "ipaddr.js";
import { Agent, fetch } from "undici";

// The check runs inside the connection and the socket uses the addresses it checked,
// so there is no second resolution for DNS rebinding to exploit.
function publicOnlyLookup(host: string, opts: LookupOptions, cb: (...args: any[]) => void) {
  dnsLookup(host, { ...opts, all: true }, (err, addrs) => {
    if (err || !addrs.length) return cb(FETCH_REFUSED);
    if (addrs.some((a) => ipaddr.process(a.address).range() !== "unicast")) return cb(FETCH_REFUSED);
    return opts.all ? cb(null, addrs) : cb(null, addrs[0].address, addrs[0].family);
  });
}
const dispatcher = new Agent({ connect: { lookup: publicOnlyLookup } });

// The caller logs whatever this throws and answers with the one FETCH_REFUSED response.
async function fetchUserUrl(raw: string, signal: AbortSignal): Promise<Buffer> {
  let url = parseOrRefuse(raw); // new URL() in try/catch: a TypeError becomes FETCH_REFUSED
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (url.protocol !== "https:" || url.port !== "" || !ALLOWED_HOSTS.has(url.hostname))
      throw FETCH_REFUSED;
    const res = await fetch(url, { dispatcher, redirect: "manual", signal });
    const next = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && next) {
      await res.body?.cancel(); // release the connection before the next hop
      url = parseOrRefuse(next, url);
      continue;
    }
    return readWithCap(res, MAX_BYTES); // non-2xx, or past the cap → FETCH_REFUSED
  }
  throw FETCH_REFUSED;
}
```

## Outbound call hygiene

**Every outbound call carries an explicit timeout.** One backend sets 5 s on location lookups
and 10 s on places, but its moderation POST and its URL fetch have none, so each can hold its
request until the HTTP client's own defaults give up (300 s for Node's built-in `fetch`), far
past any client's patience.

| ✅ Do | ⛔ Don't |
| --- | --- |
| `fetch(url, { signal })` with a timeout or deadline signal | bare `fetch(url)` |
| `axios.get(url, { signal: AbortSignal.timeout(ms), timeout, maxContentLength, maxRedirects })` — in Node, `timeout` alone is an idle timeout, not a whole-exchange deadline | `axios.get(url)` on defaults |
| SDK client built with explicit `timeout` and `maxRetries` | SDK client on its defaults |

**Gate:** recommended check — all outbound HTTP goes through one wrapper that requires a
deadline; CI flags raw `fetch(`, `axios.` and `new OpenAI(` outside that wrapper (a grep, or an
ESLint `no-restricted-syntax` rule).

**Pass the request's remaining time down as an `AbortSignal` to every provider call.** The rule
that each request has one deadline, shorter than the client's, is in `api-limits-and-errors.md`
"Timeouts".

**Bound SDK retries, and name one retry authority.** In another backend the LLM SDK's defaults
(10-minute timeout, 2 retries) allowed about 30 minutes per call, per that backend's own code —
confirm for your SDK version. It cut them to 60 s and 1 SDK retry, with the pipeline's outer loop
as the retry authority, so no call outlives the queue's visibility timeout. Retries multiply.

**Retry only what a retry can fix.** One backend's push to an external endpoint gets this partly
right: it treats 400, 404, 413 and its own pre-send size caps as terminal, makes attempts at 0, 5
and 25 s, and debounces through the queue with a daily cron as backstop — but it retries every
other status. A stricter rule also stops on 401, 403, 409 and 422, and honours `Retry-After` on
429. Outbound idempotency: `bulk-processing.md`; provider idempotency keys: `payments.md`.

**Read API keys lazily from the typed env config and fail closed when unset** — never
`|| "default"`. AWS SDK clients: `storage-and-uploads.md` "URL fields, and S3 credentials".

**Provider webhooks** (delivery status, call events, async results) are verified and fail closed
per `security.md`, whose two-lock rule also covers any dev-only skip of verification.

---

## Checklist

- [ ] Every paid API is in the inventory, every column filled in; no open or optional-auth
      endpoint calls one without its own limiter and budget; guests count as anonymous
- [ ] Billable work runs after auth, limiter and validation; the server picks every paid target;
      no lookup uses a client-supplied IP header
- [ ] Spend recorded before the call, outside the request transaction, against per-principal and
      global daily budgets in a shared store; metered quotas use a reservation ledger
- [ ] Results cached under an explicit key and TTL, empty answers included; only results that
      cannot go stale cached per process
- [ ] Each paid API has a kill switch with a decided exemption list, and a volume alarm;
      moderation fails closed when unconfigured or timed out
- [ ] No paid secret key in a client bundle; browser keys referrer-restricted; no stored URL
      embeds a key
- [ ] Purchased resources are released on deactivation and deletion, idempotently after commit,
      with a two-way, fully paged reconciliation
- [ ] No server fetch of a user-supplied URL — or scheme/host/port allow-list, a global-unicast
      check inside the connection's `lookup` on every hop, redirect cap, timeout, streaming byte
      cap and one uniform error
- [ ] Every outbound call has a timeout and receives the request's remaining time as an
      `AbortSignal` (deadline rule: `api-limits-and-errors.md`)
- [ ] SDK retries bounded with one retry authority; terminal responses never retried
- [ ] API keys read lazily from typed env config, failing closed; AWS clients per
      `storage-and-uploads.md`
