# AI connectors (MCP)

An MCP connector lets a person use an AI app (Claude, ChatGPT, Perplexity) to read and change their
data through this API. This file is the API's side of that: how the backend recognises a connector,
what it may do, and how every action it takes stays attributable to a person. Choosing MCP servers for
development work is a different topic (`mcp-servers.md`). Sessions are in `sessions-and-tokens.md` and
rate-limit stores in `security.md`. The rules come from one backend whose connector went live for three
AI apps.

---

## The shape

- **The MCP server is its own service, not a route in the API.** It signs the person in with OAuth and
  calls the API as that person, with that person's session and permissions. There is no service
  account with wider rights. A connector can do at most what the person can do in the web app, and
  usually less.
- **Restrict which AI-app clients the MCP service accepts,** with an allow-list of client origins and
  redirect addresses, set per environment.
- **The API recognises the connector by a client key at sign-in, then by the session.** The key is a
  header that only the MCP service holds. Compare its hash in constant time against the current key
  and the previous one, so the key can rotate without downtime. A wrong key gets 401. A valid key
  marks the session row: client app, and which AI app. Every later request reads the mark from the
  session row, not from a header the caller could drop.

```ts
// middlewares/connectorClient.ts (illustrative)
import { createHash, timingSafeEqual } from "node:crypto";

const digest = (value: string) => createHash("sha256").update(value).digest();
const accepted = [env.CONNECTOR_KEY, env.CONNECTOR_KEY_PREVIOUS].filter(Boolean).map(digest);

export const recogniseConnector: RequestHandler = (req, res, next) => {
  const presented = req.get("X-Connector-Key");
  if (!presented) return next();                                 // an ordinary client
  const d = digest(presented);
  if (!accepted.some((k) => timingSafeEqual(k, d))) {
    return res.status(401).json({ code: "CONNECTOR_KEY_INVALID" });
  }
  res.locals.connector = { app: parseConnectorApp(req.get("X-Connector-App")) }; // unknown apps are refused later
  next();
};
```

---

## Read-only unless three locks open

**Enforce read-only in the API, not in the MCP service or the AI app.** For a connector session, allow
`GET`, `HEAD` and `OPTIONS`, plus logout, refresh and the write opt-in below. Answer 403 to anything
else.

**Writes need all three locks:**
1. **A switch per environment** that enables connector writes at all.
2. **The person's explicit opt-in for this connection,** within a short window after connecting (15
   minutes in one backend). A connection that sat idle cannot start writing later.
3. **An allow-list of actions.** Each entry is a method, a route and a body schema of its own; one
   backend allows 17. Anything not listed is refused, even if the person could do it in the web app.

**Some routes never answer a connector, even for reads:** sending email, mailbox connections and
credential management. Return 403 by route for connector sessions.

**Switch each AI app on per environment.** An app that is off, or not recognised, is refused at sign-in.

---

## Limits and attribution

- **Rate-limit connector writes per person,** not per IP: 20 changes per 10 minutes in one backend,
  with a higher ceiling for cheap actions such as marking notifications read. Take an advisory lock
  while counting, so parallel tool calls cannot race past the limit.
- **Record every connector write in its own table:** person, AI app, tool name, request id, route,
  target id, outcome. "What did the AI change?" is then one query, separate from the general audit log.
- **Tag request logs** with the channel, app, tool and request id (`via=mcp app=<app> tool=<tool>
  req=<id>`). The MCP service forwards the tool name and request id in headers. Never log tool
  arguments; they carry personal data.

---

## Sessions

- **A connector session is an ordinary session,** so every lifecycle event in `sessions-and-tokens.md`
  ends it.
- **Show connector sessions in the person's session list,** labelled with the AI app, so the person can
  sign one out without hunting for it.
- **The MCP service refreshes like any client: one refresh at a time per session.** Rotation with reuse
  detection otherwise revokes the session the moment two tool calls refresh together.

---

## Tests

- A wrong or missing connector key: 401, and no session marked.
- A connector session's `POST` without opt-in: 403. With opt-in, outside the allow-list: 403. Inside
  it, with a bad body: 400.
- An excluded route, even a `GET`: 403.
- The 21st change in 10 minutes: 429, and two parallel calls cannot both take the last slot.
- Every successful write leaves one row in the connector actions table.

## Checklist

- [ ] The MCP service is separate and acts as the signed-in person; there is no service account.
- [ ] The client key is compared by hash in constant time, with a previous key for rotation.
- [ ] The connector mark lives on the session row.
- [ ] Read-only is enforced by the API; writes need the environment switch, the person's opt-in and the allow-list.
- [ ] Email, mailbox and credential routes refuse connector sessions.
- [ ] Each AI app is switched on per environment; unknown apps are refused.
- [ ] Connector writes are limited per person under a lock, and recorded in their own table.
- [ ] Logs carry app, tool and request id, never tool arguments.
- [ ] Connector sessions appear in the person's session list and end with every lifecycle event.
