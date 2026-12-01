# Force update

How a backend stops an outdated Android or iOS build from signing up, logging in or making
any other call until the user updates: the release table, the verdict rule, version
comparison, the public check endpoint, the server-side gate and admin-owned rows. Owned
elsewhere: client headers (`multi-client.md`), maintenance mode, which one backend reports
through the same check (`maintenance-mode.md`), the error contract
(`api-limits-and-errors.md`), API versioning (`api-versioning.md`) and the stale web bundle
(the frontend folder's `client-contract.md`). One surveyed backend serves native apps, with
a release table and check endpoint but no server-side gate; none enforces a minimum on the
server yet, so the gate section is a recommendation. Browser extensions are not gated here:
whether they need a floor is not yet decided (verify before relying on this). If one does,
add `extension` to the gated platforms and pair the gate with `chrome.runtime.requestUpdateCheck`
on the client, which one surveyed extension does not handle today.

---

## The release table

**Keep one release history per app × platform in the database, edited by admins, never in
code.** In the native-app backend, each row holds the app (member or partner), platform
(Android or iOS), version, build, update type, an `is_latest` flag and a message. Rows are
soft-deleted and every admin write is audited. There is no store URL, so the apps must
hard-code store links. Add `store_url`, and keep `platform` on the one platform enum
(`multi-client.md` shows the mismatch).

**Keep the explicit minimum in one place: a nullable `min_supported_version` /
`min_supported_build` pair per app × platform**, on a small settings row beside the release
history. That backend has no minimum at all. The floor is the newer of the newest
non-deleted mandatory release and that explicit minimum; one exported function computes it,
and the check's verdict and the gate both call it, so they can never disagree.

```ts
// illustrative shape: the only place the floor is worked out
export async function getFloor(app: App, platform: Platform): Promise<Floor | null> {
  const mandatory = await newestMandatoryRelease(app, platform); // not deleted, up to the latest row
  const explicit = await explicitMinimum(app, platform);         // null when unset
  if (!mandatory || !explicit) return mandatory ?? explicit;     // both null = no floor
  return compareBuild(mandatory, explicit) >= 0 ? mandatory : explicit;
}
```

**Enforce exactly one latest row per app × platform with a partial unique index**, not
with application code. The native-app backend has only a non-unique index. There, a PATCH
that moves a latest row to another platform without resending `is_latest: true` leaves two
latest rows, demoting the only one leaves none, and two concurrent creates race. The
check's unordered `findOne` then picks one latest row arbitrarily. Demote the old row and
insert the new one atomically in the service, and let the index turn a race into a clean
error. Partial indexes are raw SQL in a dedicated migration (`database-conventions.md`).
The version index must be partial too (`database-conventions.md`, soft-delete unique
columns); the native-app backend's is not, so re-creating a deleted release returns a raw
400. Put it on a normalised version, written by the admin service with trailing `.0`
segments dropped, so `1.2` and `1.2.0` cannot become two rows for one release.

```sql
-- illustrative shape, not a specific migration
CREATE UNIQUE INDEX uq_app_releases_one_latest
  ON app_releases (app, platform) WHERE is_latest AND deleted_at IS NULL;
CREATE UNIQUE INDEX uq_app_releases_version
  ON app_releases (app, platform, version_key, build) WHERE deleted_at IS NULL;
```

**Refuse to delete or demote the only latest row, and freeze app and platform after
create.** In that backend a group with no latest row tells every client "no update": after
an admin deletes or demotes it, and in every group right after the migration that added
`is_latest` with a default of false. If an empty group should fail open, write that down.

**Allow exactly two update types, optional and mandatory.** That backend's third "default"
type reads as "no prompt", yet on the latest row it still gives older clients a soft prompt.

---

## The verdict rule

**A client must update when any mandatory release for its app × platform is newer than it,
or when it is below an explicit `min_supported_version` / `min_supported_build`**; both
halves are the floor from `getFloor`. Never use the latest row's flag alone: an optional
release must never lower a mandatory bar.

```ts
// illustrative shape; releases = this app × platform, not deleted, none newer than latest
const floor = await getFloor(app, platform);
const verdict =
  client === null ? (releases.length ? "update_available" : "up_to_date") // unknown: never a block
  : floor && compareBuild(client, floor) < 0 ? "update_required"
  : releases.some((r) => compareBuild(r, client) > 0) ? "update_available" : "up_to_date";
```

> **Live bug — do not copy this:** in one backend at the time of writing, the verdict is
> `latest.update_type === force ? force : soft`. Ship 1.1.0 as mandatory, then 1.2.0 as
> optional and latest, and a client on 1.0.0 gets a prompt it can dismiss. Its API spec
> still documents the older per-row rule (`backend-bugs.md`, behaviour drift).

---

## Comparing and validating versions

**Compare versions numerically, segment by segment, in one exported, unit-tested helper.**
As strings, `"2.0.10" < "2.0.9"` is true. The native-app backend compares correctly, but
its helper is private and untested. An extension backend exports its helper and documents
the string trap in its header comment; copy that one.

```ts
// illustrative shape, not a specific file
export const VERSION_PATTERN = /^\d{1,9}(\.\d{1,9}){0,3}$/; // ≤ 4 safe-integer segments
export function compareVersions(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0); // a missing segment counts as 0
    if (d !== 0) return Math.sign(d);
  }
  return 0;
}
export const compareBuild = (a: Build, b: Build) => // the build only breaks a tie
  compareVersions(a.version, b.version) || Math.sign(a.build - b.build);
// parseBuild(version, build) returns null (unknown) unless the version matches the pattern
// AND the build is an integer, so a missing build can never make compareBuild NaN
```

**An unparseable version is unknown (`null`), never 0.0.0.** The extension backend
returns `null` when either side fails the pattern, and its `versionAtLeast` and
`versionBelow` return false for unknown, so an unidentified client is never treated as old
or new. The native-app backend's `parseInt(segment) || 0` turns garbage into zeros and
drops a pre-release suffix (`1.0.0-beta` equals `1.0.0`). Here, a suffix fails the pattern.

| Client | Compared with | Expected |
| --- | --- | --- |
| `1.10.0` / `2.0.10` | `1.9.0` / `2.0.9` | newer (a string compare says older) |
| `1.2` | `1.2.0` | equal (a missing segment is 0) |
| `1.2.0` build 7 / `1.3.0` build 1 | `1.2.0` build 9 / `1.2.0` build 90 | older / newer (build decides only on a tie) |
| `1.0.0-beta`, `v1.2.0`, `""`, missing | anything | unknown |

**Use that one pattern everywhere: the admin write schema rejects a mismatch, and the check
and the gate parse with it, so a mismatch there is unknown, never a 400.** The native-app
backend accepts any string up to 255 characters on write and on check. An admin's `v1.2.0`
reads as 0.2.0, every real 1.x client counts as ahead, and the mandatory update never fires.
A malformed client version reads as 0.0.0 and gets whatever the latest row says. **Mandate
an integer build number on both platforms** and set it that way in the build pipeline
(iOS's build field may be dotted; check Apple's current docs). Test that an admin write of
`1.2.0` after `1.2` is rejected as a duplicate.

| ✅ Correct | ⛔ Never |
| --- | --- |
| `compareBuild(...)` from the shared helper | `a.version < b.version`, `localeCompare` on versions |
| any newer mandatory release, or an explicit minimum | `latest.update_type === mandatory ? required : optional` |
| unparseable → `null` → the gate passes | `parseInt(seg) \|\| 0`, which turns `v1` into 0 |

**Gate:** recommended check. Run the table above as unit tests, and add a lint step that
fails on `<`, `>` or `localeCompare` applied to a `*version*` field outside the helper.

---

## The check endpoint

**Expose one public, pre-auth endpoint the app calls on launch, before login**, so a
logged-out app can show a blocking "update required" screen. An extension backend's polled
capabilities endpoint cannot do this, because it sits behind auth and the maintenance gate.

```http
# illustrative shape, not a captured request
GET /api/member/app/config HTTP/1.1   # app = the audience prefix (member | partner), never /admin
X-Client-Platform: android            # platform, version and build come from req.client
X-Client-Version: 3.2.0               # (multi-client.md), not from query parameters
X-Client-Build: 412
```

```json
{ "meta": { "success": true, "status": 200 },
  "data": { "verdict": "update_required", "latest_version": "3.4.0", "latest_build": 430,
            "store_url": "<store link>", "message": "<admin-written text>" } }
```

`verdict` is one of `up_to_date`, `update_available` or `update_required`. A missing or
unparseable version or build is unknown, and unknown still gets a 200: `update_available`
with the latest release when one exists, never a 400 and never a block.

| Property | Rule | The failure it prevents |
| --- | --- | --- |
| Path | public, **not** under `/admin` | the native-app backend serves it under its admin prefix, so an ingress or WAF rule on `/admin` would break every app |
| Auth | none | the app must learn it is too old before it can log in |
| Maintenance | exempt (`maintenance-mode.md`); that backend also reports a maintenance verdict here, which overrides the update verdict | during maintenance, no app could learn it must update |
| Rate limit | yes (`multi-client.md`, "Rate limits behind carrier NAT", anonymous public reads: device id plus an IP ceiling) | an unthrottled public route; the surveyed check has no limiter |
| Unknown params | stripped, not rejected (`stripUnknown`, `security.md`) | that backend rejects them, so a future build that adds one param would get a 400 |
| Response | verdict, latest version and build, store URL, message | that backend echoes the caller's IP and device/push token back for no reason |
| Status | 200 with the verdict in `data`, as that backend does; error statuses belong to the gate | a verdict that a client mistakes for an outage |
| Failure modes | written down: an empty group fails open (= no update); a DB outage returns a recognisable 5xx (`api-limits-and-errors.md`); the client's choice to block or let through is documented | that backend returns a 400 with the raw database error |

---

## The server-side gate

**Enforce the minimum on the server, on every mobile route, signup and login included,
except the few routes a blocked build still needs.** A check alone is advisory. No
middleware in the native-app backend reads a version header, so a build that ignores the
check still reaches login, signup and every other API. Both of its device-write paths also
save the app-version column as null.

```ts
// illustrative shape, not a specific file
export async function requireSupportedBuild(req, res, next) {
  const { app, platform, version, build } = req.client; // app = URL audience (multi-client.md)
  const client = isNative(platform) ? parseBuild(version, build) : null; // null = unknown
  if (!client) return next();                                    // unknown is never "old"
  let floor;
  try { floor = await getFloor(app, platform); }  // cache rules: maintenance-mode.md
  catch (err) { log.warn({ err }, "floor unreadable"); return next(); } // fails open
  if (!floor || compareBuild(client, floor) >= 0) return next();
  fail(res, createError("Update required", "UPDATE_REQUIRED", UPDATE_REQUIRED_STATUS,
    { store_url: floor.store_url, message: floor.message })); // status: not yet chosen
}
```

**Block only a known version below the minimum, and mount the gate on mobile routes
only.** Missing or unparseable means unknown, and unknown passes. Web is exempt by
platform: a web build is replaced by a deploy, not a store update (see the web section).
Admin panels, scripts and webhooks may send no headers at all, and missing means unknown.

**Mount these routes ahead of the gate, and test that a below-minimum build still reaches
each one** while a normal member route answers `UPDATE_REQUIRED`:

| Route | Why a blocked build still needs it |
| --- | --- |
| The check endpoint | the app learns the verdict and the store URL here |
| Logout and logout-all | the build must still revoke its refresh family (`sessions-and-tokens.md`, "Logout must reach the server") |
| Push unregister | stops push to a device whose user cannot use the app (`push-and-sessions.md`, "Unregistering with an expired token") |
| Account deletion (optional) | a store requirement (`multi-client.md`; the cascade is in `data-retention.md`) |

**Decide what the gate does when the floor cannot be read, and write it down.** The sample
fails open and logs, because the check and the client's screen still carry the verdict;
`maintenance-mode.md` ("When the flag cannot be read") weighs the same choice for its flag.

**Put a machine-readable code in the envelope, and make clients act on the code.** The
body holds `UPDATE_REQUIRED`, the store URL and the message; the status is secondary.
RFC 9110 requires a 426 response to carry an `Upgrade` header naming a protocol, which an
app-store update cannot name, so 426 is under review against a 400 or 403 with the body
code. Until one status is recorded in `api-limits-and-errors.md`, clients key only on
`UPDATE_REQUIRED`.

The gate reads `req.client` for this request only; why never a stored field, and why this
is compatibility and not authorization, is in `multi-client.md`.

A transport that sends no headers is unknown and passes the gate, so every transport must
send them (the frontend folder's `client-contract.md`); a build with no update handler
cannot be rescued by a later gate, so ship the handler first.

---

## Admin writes and seed rows

**Release rows are admin-owned. Validate every write, restrict who may make it, and never
let a seeder overwrite one.** Writes must use the shared pattern, an integer build and one
of the two update types. A write that sets `is_latest` demotes and inserts atomically. A
unique violation becomes a clear client error; the native-app backend returns the raw
database message with a 400. A release write guarded only by "is an active admin" lets
even a narrow single-purpose role change what every app must install. Restrict writes to
the role that owns releases, and keep the per-write audit actions.

> **Live bug — do not copy this:** in one backend at the time of writing, the release
> seeder overwrites admin data. Per app × platform it matches an arbitrary row on (app,
> platform), which is not the natural key, and resets it to 1.0.0, build 1, default type,
> latest. One run can undo a live mandatory update and create a second latest row. A
> unique-index failure is swallowed, later groups are skipped, and the run reports success.

Release rows are admin-owned, so seed them with `seedIfMissing` (`database-conventions.md`,
"Seeder template"; `design-patterns.md`, "Template Method"), keyed on the real natural key
(app, platform, version, build).

---

## The web equivalent

The native-app backend's check accepts only Android and iOS, and the gate exempts `web` by
platform, so neither reaches the web. There the outdated build is a tab still running the
pre-deploy bundle; the rules are in the frontend folder's `client-contract.md` ("Stale
bundles").

---

- [ ] Release history is a table per app × platform with a store URL; partial unique indexes (on a normalised version) keep one latest row and one row per release
- [ ] The only latest row cannot be deleted or demoted, app and platform are frozen, and there are two update types
- [ ] An optional `min_supported_version` / `min_supported_build` lives in one row per app × platform, and one `getFloor` serves both the check and the gate
- [ ] The verdict is "any newer mandatory release" or an explicit minimum, never the latest row's flag
- [ ] One exported, tested helper compares versions: numeric segments, missing = 0, build only breaks a tie
- [ ] Admin write rejects a bad version; check and gate parse with the same pattern, and unparseable or missing (version or build) means unknown, never old
- [ ] The check is public, pre-auth, outside `/admin`, rate-limited, maintenance-exempt, answers 200 with a verdict even for unknown, and has written failure modes
- [ ] The gate covers every mobile route, including signup and login, blocks only a known, below-minimum version, and has a written choice for an unreadable floor
- [ ] The check, logout, logout-all and push unregister (and optionally account deletion) stay reachable for a blocked build, with a test
- [ ] The gate's error carries `UPDATE_REQUIRED`, a store URL and a message; clients act on the code, and their handler shipped first
- [ ] Every transport sends the headers (the frontend folder's `client-contract.md`); reading them follows `multi-client.md`
- [ ] Release writes are validated, role-restricted and audited, and seeds use `seedIfMissing`
- [ ] Web stale-bundle handling follows the frontend folder's `client-contract.md`
