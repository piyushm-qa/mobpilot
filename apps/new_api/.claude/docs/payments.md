# Payments

**Stripe is the reference provider** — it has the most complete API, SDK, webhook signing
and idempotency support. But nothing in the domain layer may import a provider SDK:
Razorpay, PayPal, Flutterwave, Paystack and mobile money must all plug into the same
interface.

Everything below is drawn from working in-house code. Where a pattern is marked
**reference**, that implementation exists and is correct — copy it. Where it is marked
**trap**, that also exists, and you should not.

---

## Current state — check before assuming

| | Reality |
| --- | --- |
| Working Stripe | **Two repos** — one is a solid reference, one is not. Both outside the four core backends |
| Stripe in the four core backends | Installed in two, **imported in neither** — the webhook body-parser carve-out there is orphaned scaffolding with no route behind it |
| Another provider | One repo, hand-rolled `axios`, no SDK, credentials inlined at 9 call sites |
| Provider abstraction | **Exists nowhere.** No `PaymentClient` interface in any repo |
| Reconciliation | One repo has a real one. Everywhere else, none |

> **The best Stripe implementation is a MongoDB/Mongoose service, not Sequelize.** Its
> patterns transfer; its schema DDL does not. Translate unique indexes and enums into
> migrations rather than copying model code.

---

## Client construction — reference

**One pinned singleton per process.** Not `new Stripe()` at module load in several files:

```ts
export const stripe: InstanceType<typeof Stripe> = new Stripe(envs.STRIPE_SECRET_KEY!, {
  apiVersion: '2025-06-30.basil',
  typescript: true,
  maxNetworkRetries: 2,
  timeout: 15000,
  appInfo: { name: '<service>', version: '1.0.0' },
});
```

The reason is recorded in that file: there had previously been **six scattered SDK
instances that drifted**, and one shipped with **no `apiVersion` at all** — meaning it
silently followed whatever Stripe's account default became.

- **Pin `apiVersion`.** An unpinned client changes behaviour when Stripe upgrades the account.
- `maxNetworkRetries` gives you transport retries free.
- The key comes from the **typed env config**, never `process.env` directly.

> **Trap:** the weaker implementation has four independent clients constructed at module
> load, two of which bypass the env config entirely. Neither implementation asserts
> test-vs-live mode — the mode is whatever key happens to be in the environment. Consider
> asserting `livemode` matches the deployment environment.

---

## The provider abstraction — still greenfield

Neither Stripe implementation has one. Domain types are Stripe's (`Stripe.Event`,
`Stripe.Invoice`) all the way through, so swapping providers would be a rewrite.

Mirror the Strategy shape in `utils/sms/` (see `design-patterns.md`):

```ts
export interface PaymentClient {
  readonly provider: PaymentProviderName;
  isConfigured(): boolean;                 // must not throw, must not call the network
  verify?(): Promise<void>;                // proves credentials without moving money
  createIntent(input: CreateIntentInput): Promise<PaymentIntentResult>;
  fetchStatus(providerRef: string): Promise<PaymentStatusResult>;
  parseWebhook(raw: Buffer, headers: Record<string,string>): Promise<PaymentEvent>;
  refund(input: RefundInput): Promise<RefundResult>;
}
```

with a registry keyed by env var and the same four-state union
(`off | unknown_provider | incomplete | ready`).

The missing piece in both implementations is **a domain-owned event type that provider
payloads are mapped into at the webhook boundary.** That mapping is the whole point — do
it, and `controller → PaymentService → PaymentClient` becomes provider-agnostic.

The better implementation is already one step along: a single client seam, with no
controller importing the SDK directly.

---

## Webhooks

### Mount raw body *before* the JSON parser — reference

```ts
// CRITICAL: the Stripe webhook route must be registered BEFORE JSON parsing
app.use('/api/stripe', stripeWebhookRoutes);   // router uses express.raw()
...
app.use(express.json({ limit: '6mb' }));
```

> **Trap:** the other implementation wraps the global parser in a path substring test
> (`if (req.path.includes("/webhook/stripe"))`). It works today, but any future route
> containing that substring silently loses JSON parsing. And in the core backends the same
> shim exists with **no route behind it**, so that path gets no parser at all and
> `req.body` is `undefined`. Ordering beats sniffing.

### Verify, and fail closed by design

Centralise verification, and throw when the secret is unset rather than relying on the
SDK to happen to throw:

```ts
if (!envs.STRIPE_WEBHOOK_SECRET) {
  throw new Error('STRIPE_WEBHOOK_SECRET is not configured');
}
event = stripe.webhooks.constructEvent(raw, sig, envs.STRIPE_WEBHOOK_SECRET);
```

**Neither implementation passes a tolerance argument**, so both take the SDK default of
300s. Pass it explicitly so the replay window is a decision, not a default.

Branch on `err instanceof Stripe.errors.StripeSignatureVerificationError` — **not** on
string-matching the message, which is what the reference does and is its weakest point.

### Allow-list event types, and 200 anything you will not process

Unknown event types return **200** with "received but not processed". Returning an error
for an event you simply do not handle makes Stripe retry it forever.

### De-duplicate on **completion**, not existence — the decisive pattern

```ts
const existing = await findWebhookByEventId(event.id);
if (existing?.processed) {
  return { received: true, status: 'already_processed' };
}
```

The reasoning is documented in that file and is the non-obvious part:

> keying on existence alone meant any event whose handler **threw** could never be
> retried — the row already existed, so the retry short-circuited, while Stripe had
> marked it delivered and stopped retrying.

So: persist the event id with a **unique index**, swallow the duplicate-key error on
insert, and gate on a `processed` flag set only after the handler succeeds. Keep
`retryCount` and `errorMessage` for operability.

> **Trap:** the weaker implementation has **no dedupe at all**. A redelivered
> `checkout.session.completed` re-runs the handler and re-grants credits. A soft
> `if (status === 'PAID') return` elsewhere in the org is not a guard either — it is a
> read-then-write race with no row lock.

### Wrap the handler in a transaction — the other reference

The weaker Stripe implementation does one thing better: it wraps the whole webhook
switch in a single `sequelize.transaction()` and rolls back on error. The Mongo-based
reference has no cross-document equivalent.

**In a Sequelize repo, do both**: completion-keyed dedupe *and* one transaction around the
handler.

### Processing

Both implementations process inline in the request. For anything slow, verify → dedupe →
enqueue → return 200, and settle in a BullMQ worker. That infrastructure exists in the
core backends and is unused for payments.

---

## Idempotency keys

Send one on **every mutating call**. The reference uses a 60-second bucket so that a
double-click collapses into one operation:

```ts
const idemBucket = (): number => Math.floor(Date.now() / 60000);

stripe.checkout.sessions.create(params, {
  idempotencyKey: `plan_${userId}_${planId}_${idemBucket()}`,
});
```

> **Caveat before you copy it wholesale:** that repo's `newIdempotencyKey()` helper
> appends a `randomUUID()`, so keys built with it are unique per call and provide **no
> cross-retry dedupe** — only the `idemBucket()` ones actually collapse duplicates.
> Derive the key from stable identifiers, not randomness.

> **Trap:** the weaker implementation sends **no idempotency keys at all** — no second
> options argument on any create call.

Locally: **UNIQUE the provider id.** The reference does this on the payment-intent id,
invoice id, subscription id (sparse) and price id. The weaker one has **no unique
constraint on any Stripe id**, and stores a *checkout session id* in a column named for a
subscription.

---

## Money

**Store integer minor units** for provider-facing amounts, and expose a major-unit view
rather than converting ad hoc:

```ts
PlanSchema.virtual('amountInDollars').get(function () { return this.amount / 100; });
```

**Every money column needs a currency column, constrained**:

```ts
currency: { type: String, enum: ['usd', 'inr'], lowercase: true }
```

That enum exists because of a real bug, recorded in the file: the column used to hold
currency *symbols* rather than codes, which **silently broke every `currency === 'inr'`
filter.** Store ISO-4217, lowercase, constrained.

Rules:

- **Never do float arithmetic on money.** One repo stores a plan price as **`TEXT`** and
  then does `(price * percent_off * quantity) / 100` — float maths on a string.
- **`/ 100` is not currency-aware.** Zero-decimal currencies (JPY, KRW, UGX) have no minor
  unit. Both implementations hardcode `/100`, which is fine only because they support two
  currencies. The conversion belongs in the provider client where the exponent is known.
- **Do not split units across tables.** The reference deliberately stores one table in
  minor units and another in major, with a comment saying "do not harmonise these" — it is
  documented, but it is still a rounding surface. Pick one, project-wide.
- In the Sequelize repos, domain amounts are `DECIMAL(14,2)`. Read as string, never
  `Number(row.amount)` then arithmetic.

---

## Status columns

**Mirror the provider's states; do not compress them.** The reference uses a proper enum
for subscription status — `active, canceled, incomplete, incomplete_expired, past_due,
trialing, unpaid`.

> **Trap:** the weaker implementation stores subscription status as a **BOOLEAN**, where
> Stripe has seven states. `past_due` and `unpaid` are invisible, so dunning cannot work.

**But do not enumerate raw provider status strings you merely persist.** The reference
deliberately leaves payment status unconstrained, with the incident in the comment: Stripe
sent a legacy `requires_source` value that was not in the enum and **the webhook persist
failed**. Constrain your own domain statuses; keep provider strings as free text.

In the Sequelize repos, domain payment status is already a state machine — see the
`enforce_status_rules` trigger in `design-patterns.md`. Adding a status is two seeder rows.

---

## Reconciliation

Webhooks get dropped, fail partially, and arrive out of order. The reference has a daily
reconciliation service, and its docstring is the argument for having one.

Shape worth copying:

- **The provider is the source of truth**, local state is reconciled toward it
- explicit drift transitions: stale period → re-apply purchase; `past_due`/`unpaid` →
  payment-failure path; canceled upstream → expire locally; plus a recovery path
- a working **`dryRun`** mode
- a typed report object
- run on a schedule, and once as a migration when first introduced

Everywhere else there is none — no cron, no drift detection, no lost-webhook recovery.

---

## Error handling

**Both implementations flatten Stripe errors to `error.message`**, losing `err.type`,
`err.code` and `decline_code` — which is exactly what you need to tell a customer why a
card was declined.

Preserve them. Map Stripe error classes to your own domain codes, and attach a code to
thrown errors so the controller can pick a status (the reference does this well:
`err.code = 'SUBSCRIPTION_ALREADY_ACTIVE'` → 409).

---

## PCI scope

**Never let raw card data reach these servers.** Hosted Checkout, Elements, or a
tokenising SDK, so the card number never touches your infrastructure.

- Never log a card number, CVV, token, or a webhook payload containing them
- Never store card numbers, even encrypted
- **Never commit test card numbers** — one repo has a hardcoded card number and CVV in a
  committed route file
- Secret keys are server-side only; only publishable keys may reach a client

---

## Other providers

**Razorpay**: order → payment → capture. Webhook HMAC-SHA256 over the raw body. Minor
units. Verify on both the client callback and the webhook.

**PayPal**: OAuth token with expiry; webhook verification is a **remote API call**, not a
local HMAC — cache the token, treat verification failure as rejection.

**Flutterwave / mobile money**: the verification header is a **shared secret, not a
signature** — compare constant-time, treat as weaker. Mobile money is asynchronous; the
webhook or a status poll is the only truth. Expect differing minor units.

> **Live trap in the existing integration:** its webhook reads a secret from an
> environment variable name that does not exist (`..._SECRET_HASH` where the defined name
> is `..._WEBHOOK_HASH`), so the value is `undefined` and **every webhook 400s**. Read
> secrets through the typed `envs` object.

---

## Native store billing — greenfield

**No repo implements it.** Nothing validates App Store or Google Play receipts, and nothing
receives App Store Server Notifications v2 or Play RTDN. Where digital goods are sold today,
they go through Stripe.

**Before any iOS or Android build sells digital goods, decide store billing vs web
checkout** — App Store and Google Play policy usually requires their own billing for digital
goods or credits used in the app, so check the current policy for the product first.

If store billing is used, the rules in this file carry over:

- **Verify every purchase server-side** — App Store Server API (JWS), Play Developer API
  `purchases.subscriptionsv2` for subscriptions and `purchases.products` for one-time
  purchases.
- **Verify server notifications and fail closed**: Apple's `signedPayload` JWS as for
  Stripe webhooks; for Play RTDN, authenticate the Pub/Sub push, then read the state from
  the Play Developer API.
- **Dedupe on the notification id** (`notificationUUID` / `messageId`), gated on
  **completion**, exactly as for Stripe events.
- **UNIQUE the store ids** on the subscription or entitlement row — `originalTransactionId`,
  `purchaseToken`. Renewals reuse them, so per-renewal rows key on Apple's `transactionId` /
  Play's `orderId`.
- **The store is the source of truth.** Mirror its states rather than compressing them, and
  reconcile daily — see "Status columns" and "Reconciliation".
- Acknowledge Play purchases within 3 days. Handle refunds and revocations.
- One entitlement model, shared with Stripe.

Check these API names, notification ids and the 3-day acknowledgement window against
Apple's and Google's current docs before building.

---

## Checklist

- [ ] One pinned client singleton; key from typed env config; no SDK outside `utils/payments/<provider>/`
- [ ] Raw body mounted **before** the JSON parser, by ordering not path-sniffing
- [ ] Signature verified, explicit tolerance, fails closed, branches on the error **class**
- [ ] Event id persisted with a UNIQUE index; dedupe gated on **completion**, not existence
- [ ] Unknown event types → 200
- [ ] Handler wrapped in a transaction (Sequelize repos)
- [ ] Idempotency key from **stable** identifiers on every create
- [ ] Provider ids UNIQUE locally
- [ ] Integer minor units at the boundary; currency column constrained to ISO-4217; no float maths
- [ ] Domain status mirrors provider states; raw provider strings not enumerated
- [ ] Balance mutations take a row lock or use the version column
- [ ] Reconciliation job exists, with dryRun
- [ ] Stripe error type/code preserved, not flattened
- [ ] No card data, tokens or secrets logged or committed
- [ ] Native store sales: billing decided; purchases and store notifications verified server-side; notification id deduped on completion; store ids UNIQUE
- [ ] `security.md` checklist applied
