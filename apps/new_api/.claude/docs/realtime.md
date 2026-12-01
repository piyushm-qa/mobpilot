# Realtime

Sockets, presence, and live updates. What is in use, how it is wired, and what the
alternatives would cost if you introduced one.

---

## What is actually here

| | Status |
| --- | --- |
| **socket.io 4.x** | **Five of six repos.** The only realtime transport in use |
| Raw `ws` / WebSocket server | not used |
| Pusher / Ably / Centrifugo | not used |
| Laravel Reverb | not used — it is a PHP/Laravel server; nothing here is Laravel |
| MQTT | not used |
| Firebase Realtime Database | **not used** — `firebase-admin` here is FCM push only |
| `@socket.io/redis-adapter` | **not used anywhere** — see the scaling limit below |

Push notifications are a *different* channel from sockets and are covered in
`backend-conventions.md`. The two are complementary: sockets reach a connected client,
push reaches a disconnected one.

---

## Wiring

Socket.IO attaches to the HTTP server after it is created, not to the Express app:

```ts
const io = new Server(http, {
  cors: { origin: "*", methods: ["GET", "POST"], credentials: true },
  pingTimeout: 60000,
  pingInterval: 25000,
});
initializeSocketIO(io);
```

> **Trap:** `origin: "*"` together with `credentials: true` is the same
> reflected-origin misconfiguration flagged in `security.md`, and it is easy to miss
> because the socket CORS block is separate from the Express one. Fix both.

### Getting `io` where you need it

Two approaches exist. **Prefer the holder module:**

```ts
let io: Server | null = null;
export const setIo = (server: Server) => { io = server; };
export const getIo = (): Server | null => io;

export const personalRoom = (scope: string, id: string): string =>
  `${scope === "partner" ? "partner" : "user"}:${id}`;
export const conversationRoom = (id: string): string => `conversation:${id}`;
```

It exists specifically to avoid an import cycle — nothing has to import the bootstrap —
and `getIo()` returns `null` before initialisation, so REST-only and test contexts
degrade instead of crashing. **Always null-check before emitting.**

The other approach assigns `global.io` and declares it globally. It works; it is harder
to test and easy to import-cycle. Do not extend it in new code.

Room names belong in **one module**, as functions. Building a room string inline in a
service is how two places end up disagreeing about the format.

---

## Authenticating the handshake

`io.use(...)` runs before any connection is accepted. Read the token from
`handshake.auth.token`, falling back to the `Authorization` header, stripping `Bearer `:

```ts
io.use(async (socket, next) => {
  let token = socket.handshake.auth?.token?.toString()?.replace("Bearer ", "");
  if (!token) token = socket.handshake.headers?.authorization?.toString()?.replace("Bearer ", "");
  if (!token) return next(new Error("Authentication token required"));
  await authenticateSocketUser(socket, token, next);
});
```

**Never fall back to `handshake.query.token`**: a token in a URL lands in access logs
(`sessions-and-tokens.md`, "Never a token in a URL"). Web clients send `auth`; native clients
may use the `Authorization` header. *(The repos' own handshake falls back to
`handshake.query.token`; the header fallback above is this document's correction.)*

Verify the JWT, load the account, and hang it on the socket (`socket.decoded` or
`socket.data.principal`, depending on the repo).

**Apply the same account checks the HTTP path applies.** A socket is an authenticated
session; it must respect suspension, deactivation and revocation exactly as a request
does.

> **Live bug — do not copy it.** One repo's socket auth rejects on `user.is_active`, a
> column that **does not exist**; the schema uses `status`, and the HTTP middleware says
> so explicitly. The expression is always `undefined === false`, so the guard never
> fires and a suspended account can still open a socket. New socket auth must check
> `status !== ACTIVE`.

> **Trap:** verifying the token's signature is not the account check. A handshake that
> keeps only `{ id, scope }` from the JWT never sees a suspension or deletion. The REST
> middleware rejects the account while its socket still connects and sends messages.

**Every revocation disconnects the affected sockets after commit.** Which sockets each account
event closes, and the per-session variant, are in `sessions-and-tokens.md`. Every socket must
join its room through `personalRoom()` on connect, as in Presence, and until the adapter in the
scaling section exists, `disconnectSockets` reaches only this process's sockets.

---

## Rooms and authorisation

On connect, join the account's own room server-side:

```ts
socket.join(`user-${userId}`);
```

Client-named rooms are where authorisation gets forgotten:

> **Trap:** the generic `join-room` handler in one repo performs **no authorisation** —
> any authenticated socket may join any room it names. Only the personal room is
> server-assigned.

**If a room carries data not everyone may see, check membership before joining**, in the
same service that would authorise the equivalent HTTP read. A socket room is an
authorisation boundary; treat it like a route.

Event replies carry `response_type: "success" | "error"`, echoing the HTTP envelope's
vocabulary so clients handle both consistently.

---

## Inbound events — parity with REST

An event handler is a route the Express middleware chain never sees, so it runs its own
checks. Payload schema and size caps: `multi-client.md`. **Rate-limit per socket and per
principal**; one principal can hold several sockets, so a per-socket limit alone is not a cap.
**Chat needs report and block**, and chat attachments go through the same fail-closed
moderation as every other upload (`storage-and-uploads.md`).

> **Live bug — do not copy it.** In one repo, at the time of writing, neither the chat socket
> events nor the chat REST routes are rate-limited, chat has no report or block, and chat
> attachments are not moderated.

---

## Presence

Presence is tracked in memory, per principal, and announced only on **real transitions**:

```ts
const cameOnline = addSocket(key, socket.id);
socket.join(personalRoom(scope, id));
if (cameOnline) void broadcastPresence(scope, id);

socket.on("disconnect", () => {
  const wentOffline = removeSocket(key, socket.id);
  if (wentOffline) void broadcastPresence(scope, id);
});
```

`addSocket` returns true only for a principal's **first** socket, `removeSocket` only for
their **last** — so opening a second tab does not re-announce presence.

**Presence is what decides socket-emit versus offline push.** Connected → emit;
otherwise → FCM. That is the integration point between this document and the push
section of `backend-conventions.md`.

---

## The scaling limit — read before deploying more than one instance

**No repo uses a Socket.IO Redis adapter, and presence is in-memory per process.**

With two or more instances:

- a client connected to instance A **will not receive** an emit made on instance B
- presence on B reports a principal as offline while A holds their socket — so they get
  a push notification while looking at the screen
- room membership is per-instance, so broadcasts reach a subset of the room

Today this is survivable only because these services deploy as a single instance — which
is also what the cron registration silently depends on. **Both constraints are the same
constraint**, and scaling out breaks them together.

Scaling out properly requires: `@socket.io/redis-adapter` (or a comparable adapter) so
emits fan out across instances, plus a shared presence store in Redis rather than a
process-local `Map`. That is an R&D item — see Phase 4 of `development-process.md` — not
something to add mid-feature.

Two repos have **no Redis at all**, so for them this would also mean introducing Redis.

---

## Serverless is not compatible with this

One service deploys to Lambda. Its socket bootstrap does **not** run there, and the file
says so: there are no persistent connections on that path.

**Check which deploy target you are changing before relying on realtime.** A feature that
works locally and on the container deployment can be silently inert on the serverless one.

---

## Emitting from a service

```ts
const io = getIo();
if (!io) return;                       // REST-only or test context
io.to(personalRoom("user", userId)).emit("notification:new", payload);
```

Rules:

- **Emit after commit, never inside the transaction.** The same rule the notification
  event catalogue follows — a rolled-back transaction must not have already told a client
  it succeeded.
- **Emitting must not throw into the caller.** Wrap it the way the event helpers do; a
  socket failure must not fail the HTTP request that triggered it.
- **A socket emit is not delivery.** It is fire-and-forget. If the client must not miss
  it, persist it (the notification inbox) and let the socket be an accelerator.

---

## Choosing an approach

| Need | Use |
| --- | --- |
| Live update to a connected client | socket.io — it is already here |
| Reach a disconnected client | FCM push |
| Must not be missed | persist to the inbox table, then emit and/or push |
| Cheap "has anything changed?" | polling — genuinely fine for low-frequency data |

**Do not introduce a second realtime transport without an R&D case.** A managed service
(Pusher, Ably) removes the scaling problem above and adds a third party, a bill and a second
auth model. An adapter on the existing socket.io stack solves the same problem inside the
infrastructure you already run, and is usually the smaller change.

Laravel Reverb is not an option here — it is a Laravel/PHP server, and nothing in this
family is Laravel.

---

## Checklist

- [ ] Handshake authenticated, and the account-status checks match the HTTP path
- [ ] Token read from the `auth` payload or header, never the query string
- [ ] Every revocation in the `sessions-and-tokens.md` matrix disconnects the affected sockets after commit
- [ ] Rooms named through the shared helper, not built inline
- [ ] Any room carrying private data authorises membership before joining
- [ ] Every inbound event is rate-limited per socket and per principal; payload parity per `multi-client.md`
- [ ] Chat has report and block; chat attachments go through fail-closed moderation (`storage-and-uploads.md`)
- [ ] `getIo()` null-checked before emitting
- [ ] Emits happen after commit, and cannot throw into the caller
- [ ] Anything that must not be missed is persisted, not only emitted
- [ ] Socket CORS reviewed alongside the Express CORS block
- [ ] If more than one instance is possible: adapter and shared presence, or it is broken
