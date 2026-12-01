# API versioning

How a backend changes its API contract without breaking a client that is already calling
it: choosing a versioning scheme, the compatibility rules within a version, deprecation,
what the surveyed backends actually do, and the recommendation that follows from it.
Neighbours own the rest: the client headers and the "old builds in the field" rules are in
`multi-client.md`; the minimum supported version, version comparison and the update gate
are in `force-update.md`; error codes are in `api-limits-and-errors.md`; the client half
is in the frontend folder's `client-contract.md`. The survey found exactly one
URL-versioned API. The rest are unversioned. Where they cope with old clients, they use
optional fields, a client-version header (the two extension backends) or a force-update
check (the native-app backend).

---

## URL-path vs header-based versioning

**Pick one scheme per API and apply it everywhere, before a second version of anything
exists.** "Unversioned, additive-only, with a client-version header" is a scheme too, and it
is what five of the six surveyed backends run, although only the two extension backends read
a client-version header. Retrofitting a scheme onto an API that already has
an unversioned `v1` at bare route paths is a much bigger migration than choosing
deliberately up front.

**URL-path** — the version lives in the path (`GET /v1/<resource>`, `GET /v2/<resource>`).
Visible in a raw request line — a log, a curl command, a browser tab — without inspecting
headers. Tradeoff: it versions the whole resource even when one field changed, and
invites URL sprawl once several versions are live.

**Header-based** — the version lives in a request header instead (`Accept:
application/vnd.<api>+json; version=2`, or a custom `X-API-Version` header), path stays
stable. Suits an API where most consumers should ride the latest contract silently and
only a few pin a version. Tradeoff: the version is invisible to anything that doesn't
inspect headers, so a consumer can lose track of which one they're talking to.

**Never treat a client-version header as an API-version header.** The surveyed backends
that read a version header read the client's release version (canonical `X-Client-Version`,
with `X-Client-Build`, in `multi-client.md`): the client says which build it is, and the
server decides what that build can read. An API-version header lets the client pick the
contract instead. **Let one input select the response shape on any route: the API version
(path or header), or, on an unversioned API, the client version through the legacy helper —
never both.** On a versioned API the client-version header is recorded for statistics only.

> **Trap:** Do not let both schemes coexist in the same API. Once part of the surface is
> URL-versioned and another part is header-versioned, "what version is this request"
> stops having one answer.

> **Trap:** a per-endpoint version segment is the same mix at a smaller scale. One surveyed
> backend is unversioned under `/api` except for one endpoint, `GET /api/<audience>/v1/profile`,
> which sits beside the unversioned `GET /api/<audience>/profile` and returns the same payload
> with one part nested. Nothing tells a client which other endpoints have a `v1`, the next
> change invites a `v2` somewhere else, and both routes must stay correct for as long as
> either has a caller.

| ✅ Correct | ⛔ Never |
| --- | --- |
| a new field beside the old one on the same route (e.g. the nested form next to the flat one) | `/<audience>/v1/profile` added beside `/<audience>/profile` |
| a renamed field kept as an alias, marked `deprecated: true` in the API spec and removed only after the minimum version passes the last build that reads it | the old field removed or re-meant in place |
| a version prefix, if the API has one, set once where the app mounts its routers | a version segment inside a route file |

**Gate:** recommended check — ``grep -rnE "['\"\`]/v[0-9]+(/|['\"\`])" src/routes/`` returns nothing; a
version prefix, where one exists, appears only at the mount point.

---

## Backward-compatibility rules within a version

**A version number is a promise to consumers, not a checkpoint you can quietly move.**
Everything a version has ever returned must keep meaning the same thing for as long as
that version stays live.

- **Never change what a field means.** A field meaning something adjacent-but-different
  under the same version is a silent breaking change wearing a non-breaking diff.
- **Never remove a field a consumer might depend on**, even one that looks unused from
  inside this codebase — no visible internal usage is not proof of no external usage.
- **Only add.** New optional fields, new endpoints, new enum values a consumer can safely
  ignore — additive change is the only kind a live version can absorb without a bump.

> **The failure this prevents:** a consumer's integration starts receiving a field it no
> longer expects, or stops receiving one it depends on, with no changelog entry and no
> version bump marking that anything changed. It breaks downstream, days later, tracing
> back to a change nobody flagged as a version-boundary decision.

---

## Deprecation-notice pattern

**Never remove an endpoint or a field without a warning window a consumer can act on.**
A removal a consumer didn't see coming is functionally an outage from their side.

A deprecation needs, at minimum:

- A **machine-readable signal on the response itself** — a `Deprecation` header, or a
  `deprecated: true` flag on the field or endpoint — so a consumer's own tooling can
  flag it without a human reading a changelog first.
- A **target removal date**, far enough ahead to give a realistic migration window, not
  a courtesy notice sent the week before.
- A **human-readable note** (changelog, release notes, endpoint docs) explaining what replaces it.
- A **grace period where old and new coexist**, so a consumer migrates on their own schedule instead of cutting over the moment the notice goes out.

> **Trap:** "We announced it once" is not "consumers were warned." A notice that only
> lives in an internal changelog or a chat message never reaches an external consumer
> who isn't watching that channel — the signal needs to be on the wire.

**For your own installed builds, remove a field by minimum version, not by calendar date.**
A build already in the field never reads a changelog, a header or the spec. Keep the
old field as an alias — the native-app backend in the survey below does this, marking each
alias `deprecated: true` in its Swagger spec "so older clients show the new value" — and
remove it only after the enforced minimum supported version (`force-update.md`) has passed
the last build that reads it. No surveyed backend enforces a minimum on the server yet, so
until one does, treat a field any shipped build still reads as permanent.

> **Trap:** a `deprecated: true` in the Swagger spec is not on the wire. It reaches whoever
> reads the spec or generates a client from it; it never reaches a build that is already
> installed. Pair it with the response signal above for integrators, and with the minimum
> version for your own builds.

---

## What the surveyed backends do

Every surveyed backend was checked for a versioning scheme. Only one versions its whole API
in the path, and one other has a single versioned endpoint; everything else about
compatibility happens outside the path.

| Backend | Path | How old clients keep working |
| --- | --- | --- |
| One backend | `/api/v1` — the only URL-versioned API surveyed | nothing beyond the prefix: only a `v1` exists, and it reads no platform or version header |
| A second backend, and the starter template | a bare `/api` | no versioning scheme of any kind |
| The first extension backend | a bare path | a client-version header selects a legacy response shape for old or unknown builds, plus server-side response shims (rules: `multi-client.md`) |
| The second extension backend | a bare path | optional request fields and a forced release order; the client-version header is recorded only, never a gate (`multi-client.md`) |
| The native-app backend | unversioned `/api`, plus one per-endpoint `v1` route beside its unversioned twin (same payload, one part nested) | old fields kept as aliases marked `deprecated: true` in Swagger; in practice mobile compatibility rests on the force-update release table and check endpoint (`force-update.md`); no middleware reads a version header |

No surveyed backend refuses a client below a minimum version on the server.

Three conclusions follow:

- **URL versioning is the exception here, not the convention.** One of six backends has it;
  four are fully unversioned, and the remaining one is unversioned apart from one endpoint.
- **The real compatibility problem is installed builds, and the path solves none of it.**
  Everything that actually keeps an old client working — optional request fields, additive
  responses, server-side shims, a version-conditional shape, force update — works on an
  unversioned path. Those rules live in `multi-client.md` ("Old builds in the field") and
  `force-update.md`; they are not restated here.
- **The one per-endpoint `v1` is the mixed-scheme trap above**, not a precedent to extend.

Detect the scheme before you write, with the "API versioning" axis in `variants.md`; also
check whether a client-version header is read at all:
`grep -rniE "x-client-version|x-[a-z]+-version" src/`.

---

## The recommendation

**Keep a first-party API unversioned, and change it additively.** When every consumer is a
build you ship — web, native, extension, admin panel — a new path version does not make an
installed build update; it only doubles the routes that must stay correct. The surveyed
backends that have installed builds keep them working without one. Reach for these, in order:

1. **An additive change** — a new optional field, a new endpoint, a new enum value a client
   can ignore (the rules above; request-side rules in `multi-client.md`).
2. **A version-conditional response**, only when no additive change can serve old and new
   builds at once. Key it on the client-version header, through one helper that treats an
   unknown version as legacy (`multi-client.md`; numeric comparison in `force-update.md`).
3. **Retire the old builds with the minimum supported version** (`force-update.md`) once
   neither of the above is worth keeping.

**Reserve a whole-API URL version for a consumer you cannot force-update** — an API published
to third-party integrators, for example — or for a break across the whole surface. Then set
the prefix once, where the app mounts its routers, and move every router together. Never
version one endpoint.

**Where a URL version already exists, keep it whole-API and keep it in one place.** On the
server that is the mount point; in each client it is the single configured base URL, never a
path a call site builds for itself. Every HTTP instance a client builds, including the bare
refresh instance, takes that base URL; the failure when one does not is in the frontend
folder's `client-contract.md`.

---

- [ ] Checked the backend's existing scheme (mount prefix, version segments in route files, client-version header) before changing anything
- [ ] Chose one scheme (URL-path, header, or unversioned-and-additive) and applied it consistently, not mixed
- [ ] No per-endpoint version segment; a new shape for one endpoint is a new field or a version-conditional response
- [ ] A first-party API was not given a new URL version to cope with old builds
- [ ] Where a URL version exists, it is set once at the mount point and carried by each client's single base URL
- [ ] One input selects the response shape per route: the API version, or the client version on an unversioned API — never both
- [ ] No field's meaning changed within a live version
- [ ] No field a consumer might depend on was removed within a live version
- [ ] Every change within a version is additive only
- [ ] Version-conditional responses go through one helper that treats an unknown version as legacy (`multi-client.md`)
- [ ] A deprecation carries a machine-readable signal, a removal date, a human-readable note, and a grace period
- [ ] A field an installed build reads stays as a deprecated alias until the enforced minimum version (`force-update.md`) passes the last build that reads it
