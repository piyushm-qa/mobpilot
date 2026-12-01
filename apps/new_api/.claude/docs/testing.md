# Testing

This file did not exist when the rest of `docs/` was written. Every other file in this
folder was built by reading real repos and writing up what was actually found — including
real bugs, cited with enough forensic detail to trust. This one fills a gap the rest of the
folder never had: no dedicated research pass has gone through these repos' test suites the
way one went through their auth, security and data-layer code. What follows is the testing
stance that falls out of everything already documented in `design-patterns.md` and
`variants.md` — a principled skeleton, not an audit result.

*A dedicated research pass should confirm real examples — a flaky suite, a test that passes
against a broken implementation because it over-mocks — before this file is treated as
complete. Until then, treat every rule below as "this follows from the architecture," not
"this is what we caught someone doing."*

The exception is **Security-critical tests every backend needs**, further down. It comes
from an audit of the security-sensitive paths: sign-in, sessions, OTP, uploads, push,
maintenance and force update. Each row names a failure the audit found, or a trap it
documented, and the test that would catch it. The rule behind each test is owned by the
topic file the row points to (`sso.md`, `force-update.md`, `sessions-and-tokens.md`, `otp.md`,
`maintenance-mode.md`, `push-and-sessions.md`, `storage-and-uploads.md`, `security.md`,
`backend-bugs.md`). This file says only what to test and how.

---

## Where the pyramid should be heavy

`design-patterns.md` states it plainly: **the service is always the layer that owns
rules.** Business logic — ownership checks, status transitions, what happens across a
transaction — concentrates there, not in the controller and not in the repository. Test
weight should follow the same shape: **the service layer carries the heaviest suite**,
because it is the only layer with real branching logic worth exercising against inputs.

Controllers and repositories are thin by design (also `design-patterns.md`). A thin layer
does not need a thick suite — it needs enough coverage to catch a broken wire-up, not
enough to re-derive the business rules that live one layer over.

> **The failure this prevents:** a suite that is heavy on controller tests and light on
> service tests gives a false sense of coverage. The controller tests pass because they
> mostly assert that a mocked service was called — they never exercise the rule the
> service actually enforces, so a broken ownership check or a wrong status transition
> ships green.

---

## Controller tests: what to check, what to leave alone

A controller's job, per `design-patterns.md`, is narrow: extract the caller, call **one**
service, return **one** response shape, exit through the shared error handler. Test that
shape, not the business decision underneath it:

- the right service function is called, with the right arguments extracted from the
  request
- a successful service result reaches the response in the expected envelope
- a thrown error reaches the shared failure handler rather than crashing the request

**Do not re-assert business rules at the controller level.** If a controller test needs
several account states set up to check that one gets rejected, that assertion belongs in
the service test, with the service under test directly and the repository mocked out.

## Repository tests: what to check, what to leave alone

A repository, in this architecture, is a fixed thin pass-through — a direct call into the
ORM with no business rule attached (`design-patterns.md`). The one thing worth testing at
this layer is the thing a mock can't tell you: **whether the query actually returns what
the code claims it returns** — the right columns, the right join, the right filter —
against something closer to a real schema than a stub.

> **Trap:** mocking the ORM inside a repository test and asserting the mock was called with
> the expected arguments. That proves the repository *made* the correctly-shaped call — it
> proves nothing about whether that call actually returns the rows the rest of the code
> assumes it does. A repository test that never touches a real (or realistic test) database
> is testing the mock, not the query.

Where an integration-style test isn't feasible, treat the repository as untested and cover
it indirectly through the service test that exercises it — a mocked-ORM repository test is
not equivalent coverage.

---

## Mocking conventions

### The ORM layer

**Mock at the repository boundary, not the model** (exception: when the rule is a query
filter or a rollback, see below). A service test replaces the repository
functions it calls with a stub returning a shaped result — it should never reach past that
into a model method or a raw query. This mirrors the layering itself: services do not
import models directly (`design-patterns.md`'s Data Mapper section), so a service test
should not need to know the ORM exists underneath the repository it is mocking.

```
// illustrative shape only — not a claim of real file contents
jest.mock("../repositories/thing");
thingRepository.findOwned.mockResolvedValue({ id, owner_id });
```

### The queue system

**Mock the facade, not the underlying client.** `design-patterns.md` documents a Facade in
front of the queue so call sites never touch the raw client directly — assert the facade
was called with the right job name and payload, not the queue library's internals.

### External SDKs

The Strategy seams already documented in `design-patterns.md` — the SMS provider registry,
the OTP channel selector, the remote/local detector — are the natural mock points for any
external SDK. **Mock the interface each registry maps to**, not the partner SDK underneath
it: a test on the interface stays valid when the provider is swapped, while a test on the
third-party client breaks on every provider change and proves nothing about the seam.

> **Trap:** reaching past the Strategy interface to stub the third-party SDK's client
> object directly. It works today, but it re-couples the test to exactly the thing the
> pattern exists to decouple from, and it silently stops testing the adapter's own
> normalisation logic — see `design-patterns.md`'s Adapter section.

### When the rule lives below the boundary

**Mock the network, never the check.** The conventions above still apply: stub the SMS or
mail channel at its Strategy interface and the queue at its facade. Where the rule under
test lives inside a helper, such as a verifier library, a key-scope check or a database
transaction, mock beneath it or run it for real. That is the one exception to mocking at
the repository boundary: when the rule is a query filter or a rollback, the repository and
the transaction are what is under test. A test that mocks the thing enforcing the rule
passes against a broken implementation, which is exactly the over-mocking this file warns
about at the top.

---

## Security-critical tests every backend needs

**Give every security rule at least one test that goes red when the rule is broken.** The
audit found bugs that a short, cheap test would have caught on the commit that introduced
them. Several of these paths had no test at all. Neither backend with SSO has a backend test
for its verifiers. The native-app backend's version-compare helper is private and untested.
One serverless backend tests its maintenance toggle controller but not the gate itself.

**Assert the refusal, not the success.** Most of these bugs pass every happy-path test.
Sign-in still returns 200 when the access token has no expiry. A real PNG still uploads when
nothing checks the bytes. The right OTP still verifies when a literal has replaced the
generator. Before merging a security test, put the bug back (drop `expiresIn`, empty the
audience list, swap the generator for a literal) and confirm that the test fails.

| ✅ Do | ⛔ Don't |
| --- | --- |
| Upload a `.zip` renamed `.png` and assert a 400 and no `PutObject` | Upload a real PNG and assert a 200 |
| Stub the generator with a random code and assert that code is what the channel sent | Verify with a fixed code the test typed in |
| Sign provider tokens locally, stub only the key fetch, and run the real verifier | Mock the verification library and assert it was called |
| Run counter and query tests against a real test database, through the real transaction | Mock the repository in a counter or query-filter test |

**Gate:** recommended check. CI runs this whole set on every change, because it is small and
these bugs arrive in unrelated commits, and any failure fails the build.

### The tests

Each row is one test or one small table-driven test. The last column is where the rule
lives. Change the rule there, not here.

| Test | Assert | Why: the failure it catches | Rule in |
| --- | --- | --- | --- |
| SSO verifier matrix | `sso.md`'s Testing matrix passes for every enabled provider. At minimum: wrong `aud`/`iss` and expired give 401. A burst of unknown `kid`s gives 401 each with at most one fetch per cooldown. Google/Apple `email_verified` false, `"false"` or missing gives no link. Invited or blocked accounts get password login's status and code. An empty audience list stops the boot. | An audience list left unset lets the verifier skip the `aud` check; see `sso.md`. | `sso.md` Testing matrix |
| Version-compare helper | Every row of the comparison table passes, including `1.10.0` above `1.9.0` and malformed input giving unknown, never 0.0.0. | String compare or `parseInt \|\| 0`; full table in `force-update.md`. | `force-update.md` comparison table |
| Access-token lifetime | For every audience, admin included, decode a fresh access token: `exp - iat` equals the configured TTL, and so does the response's `expires_in`. | An `expiresIn` dropped from `jwt.sign`; see `sessions-and-tokens.md`. | `sessions-and-tokens.md` |
| Limiter windows and maxima | A test hard-codes the repo's intended limiter values and compares them with the typed config (`security.md`, the comment-drift Trap), so raising a limit means editing that test in the same diff. Separately, one request past each configured max returns 429, which catches a limiter that never fires. | A limiter raised until it is effectively off; pattern in `backend-bugs.md`. | `security.md`; pattern in `backend-bugs.md` |
| OTP generator | On every issue path, stub the generator with a random code. Assert it was called, and that the code handed to the channel and the stored hash both come from its output. | A literal swapped in for the generator; see `otp.md`. | `otp.md` |
| Wrong-code attempts persist | Through the real route and its transaction, submit a wrong code, then read `attempt_count` from the database: it is 1. After the maximum, the correct code fails too. Concurrent wrong guesses never push the count past the maximum. | Rolled back with the error; see `otp.md`. | `otp.md` |
| Reset needs a single-use token | The password-set step refuses a request with no reset token, even when a consumed reset OTP exists for the account. A valid token works once and then fails, and an expired one fails. The request step answers the same for unknown accounts. | A set-password step that trusts any used reset OTP; see `otp.md`. | `otp.md`; session effects in `sessions-and-tokens.md` |
| Maintenance gate | The exemption test in `maintenance-mode.md` passes: exempt routes are not 503, a member route gets the 503 contract, and a flag-read error does what the written fail-open or fail-closed decision says. | A gate tested only through its toggle controller; see `maintenance-mode.md`. | `maintenance-mode.md` exemption test |
| Pushable-device query | Against a real test database, the query does not return rows whose session is revoked, rows whose session or push expiry has passed, rows with a NULL expiry, or rows for an inactive or deleted account. A live row is returned. | Stale rows keep pushing; see `push-and-sessions.md`. | `push-and-sessions.md` |
| FCM error handling | Only the error codes listed as permanent delete a token. A transient error leaves the row in place. | Deleting on any failure unregisters healthy devices; see `push-and-sessions.md`. | `push-and-sessions.md` |
| Upload byte check | On every route that receives bytes, send a `.zip` renamed `.png` (declared `image/png`): 400, not 500, and no `PutObject`. Send an SVG declared `image/png`: a 400 with no `PutObject`, or, where the route rasterises SVG (`storage-and-uploads.md`), only the raster is stored, with a raster `ContentType`, never `image/svg+xml`. On pre-signed routes, put the same files through the complete step and assert a 400 and a `DeleteObject` of the uploaded key. | A declared-MIME allow-list, or a sniff that only labels the object, stores the SVG as `image/svg+xml`: stored XSS on the CDN origin, with the reach described in `storage-and-uploads.md`. | `storage-and-uploads.md` |
| S3 delete scope | Point a user-writable file field at a key outside the caller's prefix, and at another host's URL for someone else's key, then clear it. The write is refused or ignored, and the S3 client mock records no `DeleteObject` for that key. | A delete driven by a user-writable column; see `storage-and-uploads.md`. | `storage-and-uploads.md` |
| API spec contract | Every path in the spec is mounted. Every enum in the spec equals the validation schema's allowed set. The documented `expires_in` equals the configured TTL. | Specs drift in routes, enums and numbers; see `backend-bugs.md`. | `backend-bugs.md` |

### Illustrative shapes

```ts
// Illustrative shapes, not verbatim source (jest + supertest style, as in maintenance-mode.md).
it("access token lives exactly ACCESS_TTL_SECONDS", async () => {
  const { body } = await request(app).post("/api/auth/login").send(memberCreds);
  const { iat, exp } = jwt.decode(body.data.access_token) as JwtPayload;
  expect([exp! - iat!, body.data.expires_in]).toEqual([ACCESS_TTL_SECONDS, ACCESS_TTL_SECONDS]);
});

it("the issued OTP comes from the generator", async () => {
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
  const gen = jest.spyOn(otpGenerator, "generateOtp").mockReturnValue(code);
  await request(app).post("/api/auth/otp/send").send({ email });
  expect(gen).toHaveBeenCalledTimes(1);
  expect(mailChannel.send).toHaveBeenCalledWith(expect.objectContaining({ code })); // Strategy seam
});

it("clearing a picture that names a foreign key deletes nothing", async () => {
  // S3 client mocked BELOW the delete helper, so the helper's own key check still runs.
  // The delete is queued after commit and not awaited, so flush it before every assert
  // (for example, `await new Promise(setImmediate)`), or a pending delete passes the test.
  // Positive control: replacing a's own picture deletes exactly a's old key.
  await asMember(a).put("/api/member/profile").send({ picture: newKeyFor(a) });
  await flushAfterCommit();
  expect(s3Mock.commandCalls(DeleteObjectCommand, { Key: keyOwnedBy(a) })).toHaveLength(1);

  await asMember(a).put("/api/member/profile").send({ picture: keyOwnedBy(b) });
  await asMember(a).put("/api/member/profile").send({ picture: null });
  await flushAfterCommit();
  expect(s3Mock.commandCalls(DeleteObjectCommand, { Key: keyOwnedBy(b) })).toHaveLength(0);
});
```

---

## Whether there is a runner, and what CI expects

**Do not assume a test runner is installed.** Which repos have a test setup at all is one
of the axes `variants.md` already tracks — check its Tests section before writing a test
file anywhere. A test file written against a repo with no runner configured is a file
nothing ever executes. **The same goes for a file the runner's own config ignores.** In one
serverless backend, the suite that covers the maintenance endpoints sits in a file its Jest
config ignores. Check the include and ignore patterns before counting a test as coverage.

`deployment.md` ('What the pipelines here actually do') records that one examined pipeline
has no test stage; for the other it records no test stage either way, so do not assume CI
runs the tests in this file. The shape
below is a recommended check to add and verify, not a documented fact: type-check the
changed repo, run the test suite where one exists (per `variants.md`), and fail the build
on either failing rather than only warning. Confirm this against each repo's actual
pipeline before treating it as house convention — see `deployment.md` for the pipeline this
belongs to.

---

- [ ] Service layer carries the heaviest test suite; controllers and repositories stay thin
- [ ] Controller tests check wiring (call made, response shaped, errors routed) — not business rules
- [ ] Repository tests check the query against a real or realistic schema, not just that the ORM mock was called
- [ ] Service tests mock at the repository boundary, never the model directly
- [ ] Queue tests mock the facade, never the raw client
- [ ] External SDK tests mock the Strategy interface, never the partner SDK object
- [ ] Checked `variants.md` for whether this repo even has a test runner before writing a test file
- [ ] The new test file matches the runner's include pattern and is not in its ignore list
- [ ] Confirmed CI expectations against the real pipeline rather than assuming this file's stub
- [ ] Every security test fails when its bug is put back, not only passes on the happy path
- [ ] Rules under test run for real: mock the network or the channel, never the verifier, key check or transaction
- [ ] Every row of 'The tests' exists for this backend, and each fails when its bug is put back
- [ ] CI runs the security set on every change, not only on changes to auth, OTP, uploads, push or maintenance
