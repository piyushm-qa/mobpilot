# State management

Where a piece of state lives, and who is allowed to treat it as the truth. Not a tutorial
on any particular state library — check `variants.md` for which state-management axis a
given repo actually uses before applying anything below literally. Most of what follows is
about ownership: state that belongs to one page should never leak into a store every other
page depends on, a mirror of a real source of truth should never get treated as the source
of truth itself, and a stale result should never be allowed to win a race against a
current one.

---

## Only cross-route state belongs in the shared store

**Promote state to the shared/global store only once a route other than the one that
created it actually needs to read or write it.** Everything else — a list page's active
filter values, a table's sort column, a single view's pagination cursor, a modal's open
flag — stays local: component state, a local reducer, a page-scoped context. It stays
local even when a page is large and uses that state in five places, as long as all five
are still inside the same route. See `frontend-conventions.md` for where a promoted slice
actually lives on disk once it earns its place there.

Every value in the shared store is something every connected component can subscribe to,
and something a future change anywhere in the app has to consider before it's safe to
rename or remove. A page's own filter state has exactly one reader; making it global gives
it an unbounded number of readers for no benefit.

> **Trap:** reaching for the shared store as the default home for any state that needs to
> survive a re-render, rather than because a second route genuinely needs it — usually
> because the store is already imported everywhere and adding one more key feels free. It
> isn't: the store becomes an implicit, undocumented database every component quietly
> depends on, and nobody can safely change a key without auditing who else reads it.
> Promote a value once a second route needs it, not preemptively, "in case."

---

## Storage authority, in apps with a persistent platform layer

Some apps — a browser extension is the common case — sit on top of a persistent platform
storage API in addition to whatever in-memory/reactive store the UI itself uses.
**The persistent storage API is the real source of truth; the in-memory/reactive store is
only ever a mirror of it.** The store is populated by reading storage on load and
re-synced whenever storage changes underneath it (a storage-change listener, not a poll).
UI writes go to storage; the store then reflects what storage now holds, never the other
way round. This matters most for anything outside the UI layer — a background process, a
service worker, a scheduled job — which must read storage directly: in these runtimes the
in-memory store may not even exist, and where it does, it can be a stale snapshot with no
guarantee it caught up with the latest write.

> **Live bug — do not copy this:** an earlier version of this architecture had it
> backwards. A persistence-middleware layer sat on the reactive store and wrote every
> store mutation out to platform storage after the fact, while code outside the UI layer
> read a serialized snapshot of the store — not storage itself — as current. The two write
> paths could race, and when they did, the background process acted on the store's stale
> copy while storage already held the correct value. It had to be ripped out and rebuilt
> the other way round: storage written first and directly, the store rehydrated from
> storage, and the background process reading storage only, never the store's snapshot.

---

## The duplicated data layer

When two independent frontend codebases both consume one shared backend, and there is no
shared package between them, each tends to grow and maintain its own full copy of the
query/mutation layer — every query, mutation, and piece of response-shaping logic,
hand-written twice. **A query/mutation layer consumed by more than one frontend codebase
belongs in one shared package, not two hand-maintained copies.** Wiring drift between the
copies is only cosmetic; the real risk is any business rule living inside that layer
rather than purely in the backend — an authorization check, a derived permission, a
field-level visibility rule — since it now has to be kept in sync by hand, with no shared
review surface to catch the drift.

> **The failure this prevents:** an authorization check gating a restricted account class
> was implemented separately in each of two frontend codebases talking to the same
> backend. The two drifted: one re-evaluated the gate on every relevant action, the other
> only evaluated it once, at load time, and never re-checked it. The same account class
> ended up blocked in one app and let through in the other — not because anyone decided
> that should be the policy, but because the same logic existed in two places and only one
> got updated when the rule changed. The fix isn't a reminder to keep both copies in sync;
> it's removing the second copy so there's nothing left to drift.

---

## Races and staleness

Two recurring shapes, both caused by a state update that never checks whether it's still
relevant by the time it lands.

### A slower request finishing after a newer one

**Any request that can be superseded by a newer one must be able to detect that it was
superseded, and must not write its result if so.** Search-as-you-type, a filter change, a
fast tab switch — anything that can fire a second request before the first resolves —
needs a guard before the response is committed to state:

```
onRequestStart:    token = newRequestToken()
onRequestResolve:  if token !== currentRequestToken: discard result
                    else: commit result to state
```

An `AbortController` per request works the same way, and is preferable where the
transport supports cancellation, since it also stops wasted work server-side.

> **Trap:** treating "the request resolved" as "the request is current." A slightly
> slower response for a previous search term, arriving after the fast response for the new
> term, silently overwrites the results already on screen with the wrong ones — no error,
> nothing in the network tab that looks broken. The only symptom is "sometimes the list is
> wrong," far harder to catch in testing than to prevent by guarding the write.

### Independent listeners triggering the same refetch

**Two independent event listeners that can fire for the same underlying reason must share
one throttle, not each dispatch the same refetch on their own.** A visibility-change
listener and a window-focus listener routinely both fire within milliseconds of the same
tab switch — the person alt-tabs back, both fire, and each independently calling its own
refetch means the same data gets requested twice for one user action. Give both listeners
one shared, debounced "revalidate" function instead of a separate effect each.

---

## Loading and completion state

### The stuck button

**A loading/disabled flag set before a request starts must be cleared on every exit path,
not just the success path.** Code shaped like this leaves the control permanently disabled
the first time the request fails:

```
setLoading(true)
await submit()
setLoading(false)   // never reached if submit() throws
```

Clear the flag in a `finally`, not after the awaited call, so an error path resets the UI
the same way a success path does.

> **Trap:** assuming the error is "handled" because it's caught somewhere upstream — a
> global error boundary, a toast on rejection. Catching the error doesn't reset local UI
> state; only code on that path does. A caught-and-logged error with no `finally` still
> leaves the button stuck.

### Started, not completed

**A success notification fires only once the action has actually completed, never when it
has merely been dispatched.** Showing "Saved" the instant a save action starts, before the
request resolves, tells the person it already worked. If the request then fails, the UI
has already told one lie and usually retracts it by doing nothing — worse than saying
nothing at all, since the person now believes something true that isn't.

---

## Treating an error response as data

**A 5xx or otherwise-failed response must be surfaced as an error, never passed through as
if it were valid data.** A network layer that unwraps a response body without first
checking its status can hand a component a payload structurally indistinguishable from
"no results" — an empty list, a null record. The UI renders its ordinary empty state, and
a real backend outage looks identical to "this entity genuinely has no data."

> **Trap:** trusting `try`/`catch` to be the only place a failure can surface. A backend
> that returns a 500 with a 200-shaped body, or an HTTP client configured to resolve
> rather than reject on non-2xx status, never enters the `catch` block — the check has to
> be an explicit read of the response status, not an assumption that failure always
> throws.

---

## Checklist

- [ ] Cross-route or page-local? Only promote state to the shared store if a second route
      genuinely needs it.
- [ ] In a persistent-platform-storage app, is storage written first, with the reactive
      store treated as a mirror rehydrated from it?
- [ ] Does anything outside the UI layer read the reactive store instead of storage
      directly?
- [ ] Is a query/mutation layer shared by more than one frontend codebase kept in one
      shared package, not hand-copied?
- [ ] Can a slower, superseded request overwrite a newer result? Is there a guard — a
      request token, an `AbortController`, a params check — before the write?
- [ ] Do multiple event listeners trigger the same refetch without a shared throttle?
- [ ] Is every loading/disabled flag cleared on the error path, not only on success?
- [ ] Does a success notification fire only after the action completes, not when it
      starts?
- [ ] Does the network layer check the response status before treating the body as data?
