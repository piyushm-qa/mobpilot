# Auth flows

This is the deep-dive on authentication *behavior* — what has to happen on screen and
over the network during sign-up, sign-in, forgot-password, and any one-time-code
exchange. It pairs with `auth-integration-role.md` the same way the backend folder's
`payments.md` pairs with its `payment-integration-role.md`: this doc is the reference
material, the role doc is the persona expected to have read it.

For the *shape* of the components involved — the shared shell, the route guard, the
Provider/Context/hook triad — see `design-patterns.md`; this file does not re-explain
any of that, only what those pieces must actually *do* once a real person is typing
into them. The shape can be perfectly correct and the flow still broken — the same
handful of screens gets rebuilt on every new project, and their bugs travel with them,
because the behavior has never been written down once.

---

## OTP and verification-code input

**Autofocus the first input the instant the screen mounts.** A verification code is
always delivered externally — an SMS, an email, an authenticator app — so the person is
switching back to this tab already holding a code. A screen that renders without focus
costs an extra click nobody should have to make, and on a phone the first tap often
lands on the wrong element instead of the field.

**The control that submits the code must be a real submit control, not a button wired
only to `onClick`.** Inputs inside an actual form with a `type="submit"` button get
Enter-to-submit from the browser for free, from any field. A `<div>`/`<span>` with a
click handler, or a `<button type="button">` outside any form, gets nothing — and most
people, having just typed six digits in a row, reach for Enter before the mouse.

```
// generalized shape, not a specific file
<form onSubmit={handleVerify}>
  {digits.map((d, i) => <input ref={i === 0 ? firstInputRef : undefined} ... />)}
  <button type="submit">Verify</button>
</form>
```

> **Trap:** binding the verify action only to a button's `onClick` handler, with the
> inputs sitting outside a `<form>` or under a `<button type="button">`. The instant the
> last digit is typed and Enter is pressed, nothing observable happens, and the person
> has no way to know whether the code was wrong or the screen is simply not listening.

> **Live bug — do not copy this:** a verification screen built from six independent
> inputs and a `<button type="button" onClick={verify}>` outside any `<form>`. Pressing
> Enter after the sixth digit did nothing, so testers assumed the *code* was rejected
> and requested a fresh one — burning the resend cooldown — when the real defect was
> that the submit path was unreachable from the keyboard.

---

## "No account found" must carry the identifier forward

**When sign-in fails because no account matches, hand the identifier the person typed
straight to the sign-up form — never discard it.** They have already told the interface
who they are; asking them to type it a second time on the very next screen is a tax with
no purpose.

> **Trap:** treating "no account found" as a dead end that just redirects or links to
> `/sign-up` with no state carried across. The person re-types text they typed thirty
> seconds earlier — friction with no purpose, and exactly the kind that turns a
> would-be signup into an abandoned one.

> **The failure this prevents:** a person who does everything right — types their
> identifier, is told correctly that no account exists, and is asked to type the
> identical text again immediately afterward. The interface already had the value;
> discarding it reads as the product not paying attention to its own state.

---

## A failed exchange code is not a session failure

**A one-time exchange or handoff code that is expired or already used must never be
reported to the person as "your session has expired."** These are two unrelated
failures that happen to produce a similar-looking dead end, and conflating them actively
misleads whoever reads the message.

The exchange code is a short-lived, single-use value created for one specific handoff
(a sign-up step, a password reset, an OTP-verified action). A person can have a
perfectly healthy session and still hit an expired or already-consumed code, simply by
re-using an old link or double submitting.

> **Trap:** reusing one generic "session expired, please sign in again" message for
> every failure on an auth-adjacent screen, including a rejected one-time code. The
> person concludes their *login* was lost and goes looking for credentials again, when
> the real, much smaller problem was that one code had already been used.

> **Live bug — do not copy this:** an exchange endpoint returning a generic `401` on
> both an unauthenticated request *and* an expired/consumed code, with the frontend
> mapping every `401` on that screen to "your session has expired" because that is what
> a `401` means everywhere else. A person who double-clicked "confirm" was told their
> unrelated, still-valid session was gone, when the second click's code had simply
> already been consumed by the first.

The fix is at both ends: the backend returns a status or error code that distinguishes
"code invalid/expired/consumed" from "not authenticated," and the frontend messages on
that distinction instead of collapsing every failure into one sentence.

---

## Shadowed variables in auth handlers

**A local variable that reuses the name of a value already read from a shared auth
hook or context is a live bug waiting for the next edit, not a style nit.** The shadow
compiles cleanly and the handler appears to work in the one case it was tested against,
because the outer, hook-sourced value and the inner, locally-built one happen to agree
there. They stop agreeing the moment the two diverge, and the handler silently reads
the wrong one with no error anywhere.

```
// generalized shape of the bug
const { user } = useAuthContext();        // the real, current signed-in user
async function handleSubmit(formValues) {
  const user = mapFormToUser(formValues); // shadows the outer `user`
  await api.updateProfile(user.id, ...);  // reads the local value, not the context one
}
```

> **Live bug — do not copy this:** an update handler that destructured a locally-built
> object under the same name as the value already pulled from the shared auth context.
> Every call site below the shadow line silently read the local value instead of the
> context one, so an edit made elsewhere in the file — one that legitimately relied on
> the context value — stopped taking effect, with no exception thrown anywhere.

**The fix is a lint rule that forbids shadowing outright, not a one-off rename.**
Renaming the specific collision fixes only that instance and leaves the same class of
bug free to recur under a different pair of names in a different handler. A
`no-shadow`-style rule catches it before it merges, every time.

---

## Endpoint-name drift between frontend and backend

**Confirm the exact route name the backend exposes for every core auth action before
wiring the frontend call to it — do not assume the two sides agreed on wording.** Login
vs. sign-in, forgot-password vs. reset-password: these pairs mean the same thing to a
person and are trivially easy for two people working on opposite ends of an integration
to spell differently, each confident they picked the obvious name.

> **Trap:** wiring a frontend auth action to the name that reads naturally in the UI
> copy (`/forgot-password`) without checking the backend registered the route under the
> same words (`/reset-password`, or vice versa). The request 404s, and because it 404s
> on an auth screen, it is easy to misdiagnose as a credentials problem instead of what
> it actually is: two names for one action that were never reconciled.

> **The failure this prevents:** frontend and backend built against each other's
> assumed contract instead of each other's actual one, discovered only when a real
> person hits the mismatched route in production — because a type check and a component
> render both succeed against a route name that simply does not exist on the other
> side. Only exercising the full flow against the real backend catches it.

---

## Second factor, new-device and approval screens

The backend side of these flows (the gate, pending sign-ins, trusted devices, email links) is the
backend folder's `two-factor-and-devices.md`. This section is what the screens must do.

**Every sign-in method ends in one result handler.**
- **Three answers.** Password, emailed code and provider sign-in each get back a session,
  "approval required" or "verification required".
- **One function maps them.** It stores the session and goes to the saved return path, or opens the
  waiting page, or opens the code page.
- **Why one.** A method with its own handling is the method that forgets to store the refresh token.

**The half-signed-in state holds no token.**
- Keep the request handle and what the next page shows in router state, mirrored to
  `sessionStorage` so a reload survives.
- Each page reads it and checks that the state is its own kind: a code page must not open an
  approval request typed into the address bar. It returns to sign-in when the state is missing.

> **Trap:** one app stores the kind of request alongside the handle and never reads it back, so any
> page will render any request.

### The code page

The focus and submit rules are in "OTP and verification-code input" above.

- **Show the expiry the server sent, as a countdown.** When it passes, say so, disable Verify and
  offer a new code.
  > **Live bug — do not copy this:** one code screen ticked a countdown it never rendered. After the
  > code expired the page looked unchanged, and Verify returned a generic error.
- **Help the phone fill the code in.** Set `autocomplete="one-time-code"` and `inputmode="numeric"`
  on the input elements. Check that the component library passes them through to the real inputs.
- **Show the resend countdown.** The server owns the resend limit. A block kept in `localStorage`
  is display only: clearing storage, or another browser, resets it.
- **Give attempt-limit and 429 answers their own messages,** chosen by the code in the response, not
  by the text.

> **Trap:** antd's `Input.OTP` (checked in 6.7.0) calls `onChange` only when **every** box is filled
> and something changed. A page that keeps the code from `onChange` still holds the old six digits
> after a Backspace, so Verify stays enabled and submits a code the person can no longer see. Track
> the boxes with `onInput`, which fires on every change, and enable Verify only when all are filled:
>
> ```jsx
> const [cells, setCells] = useState([]);
> const complete = cells.length === 6 && cells.every(Boolean);
> // <Input.OTP length={6} onInput={setCells} />
> // <Button htmlType="submit" disabled={!complete || verifying}>Verify</Button>
> // submit cells.join("")
> ```

### The waiting page (approval pending)

- **Poll the status endpoint** every 3 seconds for the first 2 minutes, then every 10 seconds. Check
  at once when the tab regains focus or becomes visible, and stop on a final status. Sockets are not
  required; one app runs on polling alone.
- **One tab completes the sign-in.** It claims the request before calling `complete`. Other tabs
  follow the outcome through a `storage` event or a `BroadcastChannel` instead of completing again.
- **A 404 is final** ("this request no longer exists"), not something to retry.
- **Show "valid until"** using the server's label, so the screen matches the email. **Offer
  Cancel**, which calls the backend's cancel. **Explain an expiry or a rejection** from its reason
  code.

### The email confirmation page

- **Loading the page only reads.** Confirm and deny are buttons. Mail scanners and link previews
  open every link in a message.
- **Read the context with a POST, the secret in the body.**
- **Take the token out of the address bar** as soon as it is read:
  `history.replaceState(null, "", location.pathname)`. The server sends `Referrer-Policy: no-referrer`
  for these pages.
- **Give 429 and "already handled" their own screens.**
- **Invitation, password-reset and similar pages follow the same rules.**
  > **Live bug — do not copy this:** one app accepts an invitation the moment the page loads, and
  > none of its link pages clear the token from the address bar.

### Approver screens

- **Confirm every decision in a dialog:** approve once, approve and trust, or reject.
- **Show a busy state per row,** and guard bulk runs against starting twice.
- **Refresh the queue only while the tab is visible,** and at once on the push event for a new
  request. One app refreshes the badge every 30 seconds and the queue every 15.
- **Decide "already handled" from the status code,** not from a regular expression over the server's
  message.

### The person's own devices and sessions

- **List devices and sessions**, with empty states and a load-failure state.
- **Sign out one session.**
- **"Sign out everywhere else"** shows the count the server returns.
- **"Not my device"** is hidden on the current device.

---

## Checklist

- [ ] OTP/verification screen autofocuses its first input on mount
- [ ] The verify action is a real submit control inside a form — Enter key submits
- [ ] "No account found" carries the typed identifier forward into sign-up
- [ ] A failed exchange/handoff code is never worded as "your session has expired"
- [ ] No local variable shadows a shared auth hook/context value; `no-shadow` is enabled
- [ ] Every core auth endpoint name is confirmed against the real backend route
- [ ] The full sign-up → verify → sign-in → forgot-password flow has been exercised
      against the real backend at least once, not just type-checked
- [ ] Every sign-in method goes through one result handler; the half-signed-in state holds no token
- [ ] The code page shows the server's expiry and resend countdowns; `one-time-code` autofill works
- [ ] An OTP component's value comes from an every-change callback, not a fill-complete one
- [ ] The waiting page polls 3 s then 10 s, wakes on focus, completes in one tab, treats 404 as final
- [ ] Link pages act only on a click, read with POST, and clear the token from the address bar
- [ ] Approver and device screens confirm decisions and use status codes, not message text
