# Workflow 06: Subscription and billing

| | |
|---|---|
| Version | 0.1 draft |
| Date | 27 Nov 2026 |
| Status | Proposed |
| Related | [Scope of work](../01-scope-of-work.md) (section 5.6, decision D6), [Target architecture](../02-target-architecture.md) (section 3.9), [Data model and permissions](../03-data-model-and-permissions.md) (sections 2.2, 5.1), [SaaS plan](../../SAAS.md) (section 3, part 6), [Workflow 07: AI gateway and usage](07-ai-gateway-and-usage.md), [Workflow 08: Super Admin and support](08-super-admin-and-support.md) |

## 1. Purpose and scope

This workflow defines how an organization moves from the free trial to a paid plan, how it pays, how plan changes and renewals work, what happens when a payment fails, and where the cloud enforces plan limits.

In scope:
- the plan catalogue and its limits (seats, projects, AI allowance, storage);
- trial to paid upgrade, checkout, monthly and yearly billing;
- upgrade, downgrade, seat changes, cancellation, renewal;
- failed payments, dunning, grace period, read-only mode and reactivation;
- payment webhooks, invoices, refunds, Enterprise offline invoicing;
- usage pack, extra seat and extra storage purchases;
- limit enforcement points in the cloud.

Out of scope: how AI usage is measured (see [workflow 07](07-ai-gateway-and-usage.md)), how the Super Admin console works beyond billing actions (see [workflow 08](08-super-admin-and-support.md)), and final prices, which are set after the private beta (S4).

### 1.1 Plan catalogue (draft)

Prices are **to be set after beta**. Limits below are proposals for the private beta and are stored in the `plans` table, so they can change without a code release.

| Limit | Free Trial | Team | Business | Enterprise |
|---|---|---|---|---|
| Duration / billing | 14 days, no card | Monthly or yearly | Monthly or yearly | Custom contract, usually yearly |
| Price | Free | To be set after beta | To be set after beta | Custom quote |
| Seats (paid members) | Up to 3 | 1 to 10, billed per seat | 5 to 50, billed per seat | Custom |
| Viewers / Clients | Up to 50 | Up to 50 | Up to 500 | Custom |
| Projects | 1 | 10 | Unlimited, fair use (review at 200 active projects) | Custom |
| AI allowance | 2,000 AI units for the whole trial | 1,500 AI units per seat per month | 3,000 AI units per seat per month | Custom |
| Cloud storage (evidence, documents, reports) | 2 GB | 50 GB per organization | 250 GB per organization | Custom |
| Concurrent agent sessions | 2 | 5 | 20 | Custom |
| Jira and ClickUp | Yes (to let the trial show the full product) | Yes | Yes | Yes |
| Support | Standard (email, 2 working days) | Standard (email, 2 working days) | Priority (email, 1 working day) | Dedicated contact, agreed SLA |
| SSO, advanced audit reports | No | No | No | Yes (SSO after public launch, see SOW section 6) |
| Extra AI packs | No | Yes | Yes | Yes |
| Extra seats | No (upgrade instead) | Up to the plan maximum of 10 | Up to the plan maximum of 50 | Custom |
| Extra storage | No | 50 GB packs | 50 GB packs | Custom |

Notes:
- "AI unit" is defined in [workflow 07, section 6](07-ai-gateway-and-usage.md#6-business-rules). At launch prices, 1 AI unit is about USD 0.01 of provider cost. Allowances are proposals until the S4 cost analysis.
- Viewers / Clients do not use a seat (SOW glossary, proposed). They have their own cap so the portal cannot be used as free seats (same values as [workflow 02](02-team-invites-and-roles.md), Q4).
- Project and storage limits are the same values used at sync time in [workflow 04](04-cloud-sync-and-migration.md), BR-27.
- Prices are held in two currencies: INR for organizations billed through Razorpay and USD for organizations billed through Stripe.

## 2. Actors

| Actor | Role in this workflow |
|---|---|
| Owner | Only customer role that can choose a plan, change it, add or remove seats, change the payment method, cancel and reactivate (permission matrix 5.1) |
| Admin | Views subscription and invoices, buys AI usage packs. Cannot change plan or payment method |
| QA Lead, QA Tester, Viewer / Client | See only the effect of limits (for example "AI allowance used up"). No billing access |
| Super Admin | Extends trials, changes plans by hand, issues refunds, sets up Enterprise contracts. Every action needs a reason and is audited |
| Billing module (cloud API) | Owns plan state and limits. Talks to payment providers through one provider interface |
| Razorpay | Payment provider for organizations with an Indian billing address: INR, UPI, cards, net banking, GST invoices |
| Stripe | Payment provider for all other organizations: USD, cards |
| Job queue workers | Send reminders, run renewals and status changes on schedule, retry failed webhook processing |
| Email service | Sends billing emails (section 10) |

## 3. Preconditions

1. The organization exists and has a verified Owner ([workflow 01](01-signup-organization-trial.md)).
2. The plan catalogue is published: every public plan has a row in `plans` with limits and INR and USD prices.
3. Razorpay and Stripe accounts are live, webhook endpoints are registered and their signing secrets are in AWS Secrets Manager.
4. GST registration details of our company (legal name, GSTIN, address) are configured for invoice generation.
5. The Owner is signed in to the web portal. Billing pages are not available in the desktop app; the app links to the portal.

## 4. Main flow

### 4.1 Trial to paid upgrade

1. The Owner opens **Settings > Billing** in the portal. The page shows the current status (`trial`), days left, and usage against trial limits.
2. The Owner picks Team or Business, monthly or yearly, and the number of seats. The number of seats cannot be lower than the current number of active paid members.
3. The Owner enters the billing profile: legal name, billing address and country. If the country is India, the Owner can enter a GSTIN (optional, needed to claim input tax credit). The cloud validates the GSTIN format (15 characters, state code matches the address).
4. The billing module picks the provider: Razorpay if the billing country is India, Stripe otherwise. The customer cannot pick the provider.
5. The cloud shows an order summary: plan, interval, seats, price, tax and total. Tax is calculated by the cloud, not entered by the customer.
6. The cloud creates a checkout with the provider (Razorpay subscription with a mandate, or a Stripe Checkout session) and returns its URL or widget details. A pending `subscriptions` row is created with `status = pending_payment` (internal, not shown as an organization status). The Free Trial subscription row created in [workflow 01](01-signup-organization-trial.md) stays in force until the payment is confirmed, then it is closed.
7. The Owner completes payment on the provider's page (card, UPI AutoPay mandate, or net banking for Razorpay; card for Stripe).
8. The provider redirects the browser back to the portal. The portal shows "Confirming your payment" and polls `GET /cloud/v1/billing/subscription`. The redirect alone never activates a plan.
9. The provider sends a webhook (for example "subscription activated" and "payment captured"). The cloud verifies the signature, stores the event in `billing_events` and processes it once.
10. The billing module sets the subscription to `active`, sets `period_start` and `period_end`, sets the organization status to `active`, applies the new plan limits and resets the AI allowance for the new period.
11. The cloud creates the invoice record, generates a GST-compliant PDF (Razorpay) or stores the Stripe invoice PDF link, and emails it to the Owner and the billing email.
12. An audit log entry `billing.subscription.activated` is written. The desktop app picks up the new licence at its next licence check (within 15 minutes, [workflow 03](03-desktop-sign-in-and-licensing.md)).

```mermaid
sequenceDiagram
  autonumber
  actor O as Owner
  participant P as Web portal
  participant API as Cloud API (billing module)
  participant PG as PostgreSQL
  participant PR as Provider (Razorpay or Stripe)
  participant Q as Job queue
  participant M as Email service

  O->>P: Choose plan, interval, seats, billing profile
  P->>API: POST /cloud/v1/billing/checkout
  API->>API: Check role = owner, seats >= active members
  API->>API: Pick provider by billing country, calculate tax
  API->>PR: Create subscription or checkout session
  PR-->>API: Checkout id and URL
  API->>PG: Insert subscription (pending_payment)
  API-->>P: Checkout details
  P->>PR: Owner pays (card, UPI, net banking)
  PR-->>P: Redirect back to portal
  P->>API: Poll GET /cloud/v1/billing/subscription
  PR->>API: Webhook: payment captured, subscription active
  API->>API: Verify signature
  API->>PG: Insert billing_events (unique provider + event_id)
  API->>PG: Subscription active, organization active, limits applied
  API->>PG: Insert invoice, audit_log
  API->>Q: Queue invoice email
  Q->>M: Send payment success email with invoice
  API-->>P: Status active
  P-->>O: "You are on the Team plan"
```

### 4.2 Plan changes, seats, cancellation, renewal (summary)

| Change | When it takes effect | Money |
|---|---|---|
| Upgrade (Team to Business, or monthly to yearly) | Immediately | Prorated: credit for the unused days of the old plan, charge for the remaining days of the new plan, charged at once |
| Add seats | Immediately | Prorated charge for the remaining days of the period |
| Remove seats | At the end of the current period | No refund for the current period |
| Downgrade (Business to Team, or yearly to monthly) | At the end of the current period, after a limit check | New price from the next period |
| Cancel | At the end of the current period (`cancel_at_period_end = true`) | No refund for the current period (refund policy in BR-14) |
| Renewal | At `period_end` | Provider charges the saved payment method or mandate |

## 5. Alternative and error flows

| Id | Situation | What happens | What the user sees |
|---|---|---|---|
| A1 | Trial ends without upgrade | At `trial_ends_at` a scheduled job sets the organization to `read_only`. Data is kept. AI sessions, new projects, invites and sync uploads are blocked. Viewing, export and download still work | Banner on web and desktop: "Your trial has ended. Your data is safe. Upgrade to keep testing." Owner sees an Upgrade button; other roles see "Ask your Owner to upgrade" |
| A2 | Super Admin extends the trial | `trial_ends_at` moves forward by up to 14 days per extension, at most 2 extensions. Reason required. Organization returns to `trial` if it was `read_only` from trial expiry | Owner gets an email "Your trial has been extended to <date>" |
| A3 | Upgrade during the period | Proration calculated by the billing module, charged at once through the provider. New limits apply after the payment webhook | Order summary shows "Charged today: <amount>" before confirming |
| A4 | Downgrade requested | The cloud checks the target plan limits now and again at period end (see A5). If the check passes, the change is stored as a pending plan change | "Your plan changes to Team on <date>." The Owner can undo it until then |
| A5 | Downgrade with usage over the new limits | The downgrade is accepted only if, at period end, active seats, active projects and storage fit the new plan. The page lists what must change: for example "Remove 4 members, archive 3 projects, free 20 GB". If still over limits at period end, the downgrade is not applied, the organization stays on the current plan for one more period and the Owner is emailed. Nothing is deleted automatically | Checklist of items over the limit with links to the members, projects and storage pages |
| A6 | Seats removed below the number of active members | Not allowed. The Owner must remove members first | "You have 8 active members. Remove members before reducing seats to 6." |
| A7 | Cancellation | `cancel_at_period_end = true`. At period end the subscription becomes `cancelled` and the organization becomes `read_only`. Data is kept under the retention rule in BR-11 | "Your plan ends on <date>. You can reactivate any time before then." |
| A8 | Reactivation after cancel or read-only | The Owner picks a plan and pays. On the payment webhook the organization goes back to `active`. Data is unchanged | "Welcome back. Your data is as you left it." |
| A9 | Usage pack purchase | Owner or Admin buys a pack. One-time payment through the same provider. On the webhook a `usage_packs` row is added and `usage_monthly.packs_added` is increased | "5,000 AI units added. Valid until <date>." |
| A10 | Enterprise contract | Super Admin creates a subscription with `provider = manual`, custom limits and contract dates. Invoices are raised offline (bank transfer, purchase order) and recorded by the Super Admin with a reference. Payment terms are 30 days by default | Owner sees "Enterprise plan, billed by invoice" and the invoice list |
| A11 | Customer pays with UPI AutoPay above the mandate limit | Razorpay requires extra customer approval for some renewals. The renewal stays pending until approved or failed; on failure, E1 applies | Email and in-app message: "Approve your renewal payment in your UPI app" |
| E1 | Renewal payment fails | Subscription and organization go to `past_due`. Grace period of 7 days starts. Provider retries are used where available; the cloud sends reminders on day 0, 3 and 6. Everything keeps working during the grace period except inviting new members ([workflow 02](02-team-invites-and-roles.md), BR-20) and plan or seat increases, which need the failed invoice paid first | Banner for Owner and Admin: "Payment failed. Update your payment method by <date> to avoid read-only mode." Owner gets emails |
| E2 | Grace period ends unpaid | Day 7: organization becomes `read_only`. Subscription stays `past_due` in our records until it is paid or cancelled. No data is deleted | Banner for everyone: "This organization is read-only because of an unpaid invoice." |
| E3 | Payment succeeds after read-only | On the payment webhook the organization returns to `active` at once. The period is not extended for the read-only days | Owner gets "Payment received" email |
| E4 | Card declined or checkout abandoned at first upgrade | Pending subscription expires after 24 hours. Organization stays in `trial` (or `read_only` if the trial has ended) | Portal: "Payment did not go through. You have not been charged." |
| E5 | Webhook arrives twice or out of order | The second copy hits the unique key (provider, event_id) and is ignored. Out-of-order events are resolved by reading the current state from the provider API before changing state | Nothing visible |
| E6 | Webhook signature invalid | Request rejected with 400, nothing stored except a security log entry. Repeated failures alert DevOps | Nothing visible |
| E7 | Webhook not received (provider or network problem) | A reconciliation job runs every hour and compares pending and `past_due` subscriptions with the provider API | Portal keeps showing "Confirming your payment" for up to 1 hour, then shows "Contact support" with a reference |
| E8 | Non-Owner opens billing actions | API returns 403. The attempt is logged | "Only the Owner can change the plan." |
| E9 | Provider outage at checkout | Checkout creation fails. No pending subscription is kept | "Payments are unavailable right now. Try again in a few minutes." |
| E10 | Dispute or chargeback | Webhook marks the invoice `disputed`. Super Admin is alerted. The organization is not changed automatically | Nothing until Super Admin acts |
| E11 | Invalid GSTIN | Checkout is blocked until the GSTIN is fixed or removed | "This GSTIN is not valid for the selected state." |
| E12 | Storage limit reached during sync | New evidence uploads are rejected with a limit error. Local data on the desktop is kept and retried after space is freed or added | Desktop: "Cloud storage is full (50 GB). Evidence is saved on this machine and will upload when space is available." |

## 6. Business rules

| Id | Rule |
|---|---|
| BR-01 | The cloud is the source of truth for plan, status and limits. The provider is the source of truth for whether money was received. The UI never decides either |
| BR-02 | Trial length is 14 days from organization creation. No card is required. Each verified user can start one free trial as Owner; further organizations start as `read_only` until a plan is bought, unless a Super Admin grants another trial ([workflow 01](01-signup-organization-trial.md), BR-08) |
| BR-03 | Provider choice: billing country India means Razorpay in INR; any other country means Stripe in USD. The provider cannot be switched by the customer after the first payment; a switch is a Super Admin action that ends one subscription and starts another |
| BR-04 | GST: invoices for Indian customers show our GSTIN, the customer GSTIN if given, place of supply, HSN/SAC code for the service, and tax split as CGST + SGST (same state) or IGST (other state). Rate and codes to be confirmed by Finance before launch. Invoice numbers are sequential per financial year with no gaps |
| BR-05 | Billing intervals are monthly and yearly. Yearly price is set as 10 times the monthly price (two months free), to be confirmed with final pricing |
| BR-06 | Upgrades and seat additions take effect at once and are prorated by day: charge = (new daily price - old daily price) x remaining days, rounded to the nearest paisa or cent. The billing module calculates the amount so both providers give the same result |
| BR-07 | Downgrades, seat removals and cancellations take effect at `period_end`. No partial refunds |
| BR-08 | At the moment a downgrade or seat removal takes effect, active seats, active projects and used storage must fit the new plan. If not, the change is deferred by one period and the Owner is told. Data is never deleted to enforce a limit |
| BR-09 | Failed payment: status `past_due` at once, grace period 7 days, reminders on day 0, 3 and 6, then `read_only` on day 7. All values are configurable per environment |
| BR-10 | `read_only` means: sign-in, viewing, report download, data export and billing pages work. The Owner and Admins can still remove members and revoke invitations, so the organization can fit a smaller plan. Blocked: new agent sessions, new projects, invites, test case and bug edits, sync uploads. Desktop changes made offline stay in the local outbox and upload after reactivation (same definition as [workflow 01](01-signup-organization-trial.md), BR-14, and [workflow 04](04-cloud-sync-and-migration.md), BR-25) |
| BR-11 | No data is deleted because of non-payment. An organization that stays `read_only` or `cancelled` keeps its data for 90 days, with warning emails at 60 and 83 days, then deletion follows the retention policy in [05-security-and-compliance.md](../05-security-and-compliance.md) (same rule as [workflow 01](01-signup-organization-trial.md), BR-15) |
| BR-12 | Every webhook is verified by signature (Razorpay HMAC-SHA256 with the webhook secret; Stripe signature header with a 5-minute timestamp tolerance) before it is stored |
| BR-13 | Every webhook is stored in `billing_events` with a unique key on (provider, event_id). Processing is idempotent: the handler records `processed_at` in the same transaction as the state change. A failed handler is retried by the queue up to 10 times with backoff, then alerts |
| BR-14 | Refunds are manual, issued only by a Super Admin through the provider, with a reason. Default policy: full refund if requested within 7 days of the first paid invoice; otherwise no refund except for proven billing errors. Used AI units and used usage packs are not refunded |
| BR-15 | Usage packs: 5,000 or 20,000 AI units (proposal). Valid for 6 months from purchase. Used only after the monthly allowance is used up, oldest pack first. Not available on the trial |
| BR-16 | Storage packs: 50 GB each, billed with the subscription, prorated like seats |
| BR-17 | Seat count: members with role owner, admin, qa_lead or qa_tester and status `active` use a seat. Pending invitations for those roles also reserve a seat. Viewers / Clients count against the viewer cap, not seats |
| BR-18 | Limit enforcement points (all in the cloud API, never only in the UI): (a) invitation create and accept: seats and viewer cap; (b) project create and project restore from archive: projects; (c) sync file upload URL request: storage; (d) agent session start in the AI gateway: AI allowance, concurrency and status; (e) every write route: organization status not `read_only` or `suspended` |
| BR-19 | Enterprise subscriptions use `provider = manual`. Invoices are recorded by a Super Admin with amount, tax, reference and due date. If unpaid 30 days after the due date, Super Admin decides on `past_due`; no automatic read-only for Enterprise |
| BR-20 | Plan catalogue changes apply to new subscriptions. Existing subscriptions keep their price and limits until renewal after at least 30 days' notice |
| BR-21 | Amounts are stored as integers in the smallest currency unit (paisa, cent) with the currency code |
| BR-22 | All billing times are stored in UTC. Emails show dates in the organization's time zone |

## 7. States

Subscription and organization status as the billing module drives them. `trial`, `active`, `past_due`, `read_only`, `suspended` and `deleted` are the organization statuses from the data model. `pending_payment` and `cancelled` are subscription-only states proposed here.

```mermaid
stateDiagram-v2
  [*] --> trial: Organization created
  trial --> active: First payment confirmed (webhook)
  trial --> read_only: Trial ended, not paid
  read_only --> trial: Super Admin extends trial (from trial expiry only)
  active --> active: Renewal paid / upgrade / seats changed
  active --> past_due: Renewal payment failed
  past_due --> active: Payment received within 7 days
  past_due --> read_only: Grace period of 7 days ended
  read_only --> active: Payment received or new plan bought
  active --> read_only: Cancelled, period ended
  active --> suspended: Super Admin suspends (abuse, legal)
  past_due --> suspended: Super Admin suspends
  read_only --> suspended: Super Admin suspends
  suspended --> active: Super Admin reactivates (paid)
  suspended --> read_only: Super Admin reactivates (unpaid)
  read_only --> deleted: Retention period ended, or Owner deletes
  active --> deleted: Owner deletes organization
  deleted --> [*]
```

## 8. API endpoints (proposed)

| Method | Path | Who can call | Purpose |
|---|---|---|---|
| GET | /cloud/v1/billing/plans | Anyone, including the public website | Public plan catalogue with limits and prices in the visitor's currency |
| GET | /cloud/v1/billing/subscription | Owner, Admin | Current plan, status, period, seats, pending changes |
| GET | /cloud/v1/billing/limits | Any member | Current limits and usage (seats, projects, storage, AI) used by UI banners |
| PUT | /cloud/v1/billing/profile | Owner | Billing name, address, country, GSTIN, billing email |
| POST | /cloud/v1/billing/checkout | Owner | Start checkout for a new paid plan or reactivation |
| POST | /cloud/v1/billing/subscription/preview | Owner | Preview the amount for an upgrade, downgrade or seat change (proration) |
| POST | /cloud/v1/billing/subscription/change | Owner | Upgrade, downgrade, change interval |
| POST | /cloud/v1/billing/subscription/seats | Owner | Add or remove seats |
| POST | /cloud/v1/billing/subscription/cancel | Owner | Set cancel at period end |
| POST | /cloud/v1/billing/subscription/resume | Owner | Undo a pending cancel or downgrade |
| POST | /cloud/v1/billing/payment-method | Owner | Start a provider flow to update the card or mandate |
| GET | /cloud/v1/billing/invoices | Owner, Admin | List invoices |
| GET | /cloud/v1/billing/invoices/{id}/pdf | Owner, Admin | Pre-signed link to the invoice PDF (15 minutes) |
| POST | /cloud/v1/billing/usage-packs | Owner, Admin | Buy an AI usage pack |
| POST | /cloud/v1/billing/storage-packs | Owner | Add or remove storage packs |
| POST | /cloud/v1/billing/webhooks/razorpay | Razorpay only (signature checked) | Receive Razorpay events |
| POST | /cloud/v1/billing/webhooks/stripe | Stripe only (signature checked) | Receive Stripe events |
| POST | /admin/v1/orgs/{id}/trial-extension | Super Admin | Extend trial with reason |
| POST | /admin/v1/orgs/{id}/plan | Super Admin | Change plan by hand with reason |
| POST | /admin/v1/orgs/{id}/subscriptions/manual | Super Admin | Create or update an Enterprise manual subscription |
| POST | /admin/v1/invoices/manual | Super Admin | Record an offline Enterprise invoice and its payment |
| POST | /admin/v1/invoices/{id}/refund | Super Admin | Issue a full or partial refund through the provider, with reason |
| POST | /admin/v1/billing/reconcile | Super Admin, scheduled job | Re-read provider state for one organization or all |

## 9. Data touched

| Table | How |
|---|---|
| `plans` | Read for catalogue, limits and prices |
| `subscriptions` | Created at checkout; updated on webhooks, plan changes, seats, cancel, renewal |
| `organizations` | `status` and `trial_ends_at` updated |
| `invoices` | Inserted from provider events or by Super Admin for manual invoices; status updated on refund or dispute |
| `billing_events` | Every webhook inserted once; `processed_at` set when handled |
| `usage_monthly` | Allowance reset at each period start; `packs_added` increased on pack purchase |
| `usage_packs` | Inserted on pack purchase |
| `memberships`, `invitations`, `projects` | Read for seat and project limit checks |
| `audit_log` | Every plan change, seat change, cancel, reactivation, refund, trial extension and manual invoice |
| `notifications` | In-app billing notices |

Gaps against [03-data-model-and-permissions.md](../03-data-model-and-permissions.md), proposed for the next data model version: `subscriptions` needs `billing_interval`, `currency`, `pending_plan_id`, `pending_change_at`, `past_due_since`; `invoices` needs `invoice_number`, `customer_gstin`, `place_of_supply`, tax breakdown and `due_date`; a `billing_profiles` table (legal name, address, country, GSTIN, billing email) and a `refunds` table (or credit notes) are needed; `plans` needs prices per currency and a catalogue version.

## 10. Emails and notifications

| Trigger | To | Channel |
|---|---|---|
| Trial ending in 7, 3 and 1 days | Owner, Admins | Email + in-app |
| Trial ended, organization read-only | Owner, Admins | Email + in-app; banner for all members |
| Trial extended | Owner | Email |
| Payment succeeded (with invoice PDF) | Owner, billing email | Email |
| Upcoming renewal (7 days before yearly renewal, 3 days before monthly) | Owner, billing email | Email |
| Pre-debit notice for UPI AutoPay and card mandates in India | Customer | Sent by Razorpay as required for recurring mandates (confirm in setup) |
| Payment failed (day 0) and reminders (day 3, day 6) | Owner, billing email; Admins in-app | Email + in-app |
| Organization read-only for non-payment | Owner, Admins | Email + in-app; banner for all members |
| Plan changed, seats changed, pending downgrade, downgrade deferred because over limits | Owner | Email |
| Cancellation confirmed, plan ending in 7 days | Owner | Email |
| Usage pack purchased | Buyer, Owner | Email |
| Storage at 80% and 100% | Owner, Admins | Email + in-app |
| Refund issued | Owner, billing email | Email |
| Webhook processing failed 10 times, signature failures, dispute | DevOps, Super Admin | Alert |

## 11. Security and abuse checks

- Webhook endpoints accept only signed requests (BR-12). Signing secrets are in AWS Secrets Manager and rotated yearly. Raw request bodies are verified before JSON parsing.
- Webhook payloads are stored for audit but card data is never received or stored. The checkout runs on the provider's page or widget, so MobPilot stays out of PCI DSS card-data scope (SAQ A level, to be confirmed).
- The redirect from the provider never changes state. Only verified webhooks or a direct provider API read do.
- Amounts, tax and plan are calculated on the server from `plans`. Any amount or plan id sent by the browser is ignored except as a choice key.
- Billing routes check `role = owner` (or Admin for read and packs) on the server and check that the subscription belongs to the caller's `org_id`. Row-level security applies to `subscriptions`, `invoices`, `usage_packs`.
- Invoice PDFs are served only by pre-signed URLs after the same permission check.
- Trial abuse: one trial per verified user (BR-02); repeated trials from the same email domain, card fingerprint or device are flagged for Super Admin review. Disposable email domains are blocked at sign-up ([workflow 01](01-signup-organization-trial.md)).
- Rate limits: checkout creation at most 10 per organization per hour; webhook endpoint protected by the WAF but not rate-limited below provider retry volume.
- Refunds and manual invoices need a Super Admin with MFA, a reason, and are audited. Refunds above an amount set by Finance (proposal: INR 50,000 or USD 600) need a second Super Admin to approve.
- Denied billing requests are logged and repeated attempts alert (data model section 6, rule 6).

## 12. Acceptance criteria

| Id | Given | When | Then |
|---|---|---|---|
| WF06-AC-01 | An organization in `trial` with 2 members | The Owner buys Team monthly with 5 seats in the Razorpay test mode using UPI | The subscription becomes `active` only after the webhook, the organization becomes `active`, a GST invoice with a sequential number is emailed, and the audit log has `billing.subscription.activated` |
| WF06-AC-02 | An organization with a US billing address | The Owner checks out | Stripe is used, the price is in USD, and no GST lines appear on the invoice |
| WF06-AC-03 | A checkout redirect returns success but no webhook has arrived | The portal polls the subscription | The status stays pending; after the hourly reconciliation reads the provider, the status becomes correct |
| WF06-AC-04 | The same webhook event is delivered 3 times | The cloud processes them | Exactly one row exists in `billing_events` for (provider, event_id), state changes once, one invoice is created |
| WF06-AC-05 | A webhook with a wrong signature | It is posted to the webhook endpoint | The response is 400, no `billing_events` row is created, a security log entry is written |
| WF06-AC-06 | An active Team subscription 10 days into a 30-day month | The Owner upgrades to Business | The preview and the charge both equal the daily price difference x 20 days, and Business limits apply after payment |
| WF06-AC-07 | A Business organization with 30 active members | The Owner requests a downgrade to Team | The request is accepted as pending, the page lists "Remove 20 members", and at period end, if still over, the downgrade is deferred and the Owner is emailed; no member or data is removed |
| WF06-AC-08 | 8 active paid members | The Owner tries to set seats to 6 | The API returns 409 with the message to remove members first |
| WF06-AC-09 | An active subscription | The renewal payment fails | The organization is `past_due`, emails go out on day 0, 3 and 6, everything works during grace, and on day 7 the organization is `read_only` |
| WF06-AC-10 | An organization in `read_only` for non-payment | The Owner pays | The organization returns to `active` within 1 minute of the webhook and all data, counts and evidence hashes are unchanged |
| WF06-AC-11 | An organization in `read_only` | A QA Tester tries to start an agent session, create a project or upload evidence | Each is rejected by the cloud with a status error; viewing and export still work |
| WF06-AC-12 | A Team organization with 10 of 10 seats used | An Admin invites a new QA Tester | The invite is rejected by the API with "Seat limit reached (10 of 10)", even if the UI check is bypassed |
| WF06-AC-13 | A Team organization with 10 projects | A QA Lead creates an 11th project through the API directly | The API returns 402 or 409 with the project limit message |
| WF06-AC-14 | An organization at its storage limit | The desktop sync requests an upload URL | The cloud refuses, the desktop keeps the file locally and shows the storage message |
| WF06-AC-15 | An Admin (not Owner) | The Admin calls change plan, seats, cancel or payment method | Each returns 403 and is logged; the Admin can still view invoices and buy a usage pack |
| WF06-AC-16 | Organizations A and B each have invoices | The Owner of A requests B's invoice id or PDF | The API returns 404 (not 403, to avoid confirming existence), and RLS returns no row even if the application filter is removed in a test build |
| WF06-AC-17 | A paid invoice 3 days old | A Super Admin issues a full refund with a reason | The provider refund succeeds, the invoice shows refunded, the Owner is emailed, and the audit log records the Super Admin, reason and amount |
| WF06-AC-18 | An Enterprise customer | A Super Admin creates a manual subscription and records an offline invoice | The organization is `active` with the custom limits, no provider checkout is created, and the invoice appears in the Owner's list |
| WF06-AC-19 | A Team organization that used its monthly AI allowance | An Admin buys a 5,000-unit pack | `usage_packs` has a new row, `usage_monthly.packs_added` increases by 5,000, and new agent sessions are allowed again |
| WF06-AC-20 | A trial that has ended | The Owner opens the desktop app | The app opens in read-only mode and links to the upgrade page (SOW 5.3) |
| WF06-AC-21 | Invoices in the cloud for a month | Finance compares them with the Razorpay and Stripe dashboards | Every captured payment has exactly one matching invoice and amounts match to the paisa or cent (SOW 5.6) |

## 13. Open questions

1. Final prices, yearly discount and per-seat versus flat pricing for Team and Business (after S4).
2. Do Viewers / Clients count toward the trial's "up to 3 users"? This document assumes they do not and gives a separate cap.
3. Minimum seats for Business (5 proposed) and whether Team should have a minimum.
4. Exact GST treatment: SAC code, rate, and whether exports of service to international customers are billed under a Letter of Undertaking. Finance to confirm.
5. Should international customers be able to pay in INR through Razorpay, or Indian customers in USD through Stripe?
6. UPI AutoPay mandate limits and the extra approval step for higher renewal amounts: confirm current rules with Razorpay before launch.
7. Refund policy wording (7 days proposed) and whether it applies to yearly plans.
8. Who can buy storage packs: Owner only (proposed) or also Admin like AI packs?
9. Should the trial include Jira and ClickUp (proposed yes) given the email lists integrations under Team?
10. Data retention after cancellation: 90 days with warnings at 60 and 83 days is proposed (as in workflow 01); legal review needed (DPDP Act, GDPR).
11. Organization status versus subscription status: the data model has `status` on both tables. This document treats the organization status as the one used for access and the subscription status as billing detail. Needs confirmation.
