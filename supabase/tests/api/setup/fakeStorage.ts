import { createServer, type Server } from "node:http";
import { randomBytes } from "node:crypto";

/**
 * A fake Supabase Storage API on this PC, for the function's STORAGE_API_URL (the local stack runs
 * without Storage to save disk). It answers the calls the API makes and records them; tests read
 * what happened with GET /__test/state and start over with POST /__test/reset.
 *
 * - POST /object/sign/<bucket>/<path>          → { signedURL: "/object/sign/<bucket>/<path>?token=…" }
 * - GET  /object/sign/<bucket>/<path>?token=…  → the stored bytes, when the token is one it signed
 */

interface Call {
  method: string;
  path: string;
  auth: string | undefined;
  apikey: string | undefined;
  body: unknown;
}

export const startFakeStorage = (port: number): Promise<Server> => {
  const calls: Call[] = [];
  const objects = new Map<string, Buffer>();
  const tokens = new Map<string, string>();
  const json = (res: import("node:http").ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks);

    if (url.pathname.startsWith("/__test/")) {
      if (req.method === "GET" && url.pathname === "/__test/state") return json(res, 200, { calls, objects: [...objects.keys()] });
      if (req.method === "POST" && url.pathname === "/__test/reset") {
        calls.length = 0;
        objects.clear();
        tokens.clear();
        return json(res, 200, { ok: true });
      }
      if (req.method === "PUT" && url.pathname.startsWith("/__test/put/")) {
        objects.set(decodeURIComponent(url.pathname.slice("/__test/put/".length)), raw);
        return json(res, 200, { ok: true });
      }
      if (req.method === "POST" && url.pathname === "/__test/fail") {
        // The next sign call answers 500, once.
        failNext = true;
        return json(res, 200, { ok: true });
      }
      return json(res, 404, { error: "not found" });
    }

    let body: unknown = null;
    try {
      body = raw.length ? JSON.parse(raw.toString("utf8")) : null;
    } catch {
      body = raw.toString("utf8");
    }
    calls.push({ method: req.method ?? "", path: url.pathname, auth: req.headers.authorization, apikey: req.headers.apikey as string | undefined, body });

    const sign = /^\/object\/sign\/([^/]+)\/(.+)$/.exec(url.pathname);
    if (sign && req.method === "POST") {
      if (failNext) {
        failNext = false;
        return json(res, 500, { error: "internal" });
      }
      const path = `${sign[1]}/${decodeURIComponent(sign[2])}`;
      const token = randomBytes(16).toString("hex");
      tokens.set(token, path);
      return json(res, 200, { signedURL: `/object/sign/${sign[1]}/${sign[2]}?token=${token}` });
    }
    if (sign && req.method === "GET") {
      const path = `${sign[1]}/${decodeURIComponent(sign[2])}`;
      const token = url.searchParams.get("token") ?? "";
      if (tokens.get(token) !== path) return json(res, 400, { error: "InvalidSignature" });
      const object = objects.get(path);
      if (!object) return json(res, 404, { error: "not_found" });
      res.writeHead(200, { "content-type": "application/octet-stream" });
      return res.end(object);
    }
    return json(res, 404, { error: "not found" });
  });
  let failNext = false;
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
};
