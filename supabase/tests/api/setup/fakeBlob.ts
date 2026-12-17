import { createServer, type Server } from "node:http";

/**
 * A fake Vercel Blob store on this PC, for the function's VERCEL_BLOB_API_URL. It answers the
 * calls the API makes (head, list, delete) and serves the files at /files/<pathname>. Tests put
 * files with PUT /__test/put/<pathname> and read what happened with GET /__test/state.
 */

interface StoredBlob {
  pathname: string;
  body: Buffer;
  uploadedAt: number;
}

export const startFakeBlob = (port: number, storeId: () => string): Promise<Server> => {
  const blobs = new Map<string, StoredBlob>();
  const deleted: string[] = [];
  const calls: Array<{ method: string; path: string; auth: string | undefined; version: string | undefined; store: string | undefined }> = [];
  const urlOf = (pathname: string) => `https://${storeId()}.public.blob.vercel-storage.com/${pathname}`;
  const info = (b: StoredBlob) => ({ url: urlOf(b.pathname), pathname: b.pathname, size: b.body.length, uploadedAt: new Date(b.uploadedAt).toISOString() });
  const json = (res: import("node:http").ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks);

    if (url.pathname.startsWith("/__test/")) {
      if (req.method === "PUT" && url.pathname.startsWith("/__test/put/")) {
        const pathname = decodeURIComponent(url.pathname.slice("/__test/put/".length));
        const age = Number(url.searchParams.get("age_ms") ?? 0);
        blobs.set(pathname, { pathname, body, uploadedAt: Date.now() - age });
        return json(res, 200, info(blobs.get(pathname)!));
      }
      if (req.method === "GET" && url.pathname === "/__test/state") {
        return json(res, 200, { files: [...blobs.values()].map(info), deleted, calls });
      }
      if (req.method === "POST" && url.pathname === "/__test/reset") {
        blobs.clear();
        deleted.length = 0;
        calls.length = 0;
        return json(res, 200, { ok: true });
      }
      return json(res, 404, {});
    }

    if (req.method === "GET" && url.pathname.startsWith("/files/")) {
      const found = blobs.get(decodeURIComponent(url.pathname.slice("/files/".length)));
      if (!found) return json(res, 404, {});
      res.writeHead(200, { "content-type": "application/octet-stream", "content-length": String(found.body.length) });
      return res.end(found.body);
    }

    calls.push({
      method: req.method ?? "",
      path: `${url.pathname}${url.search}`,
      auth: req.headers.authorization,
      version: req.headers["x-api-version"] as string | undefined,
      store: req.headers["x-vercel-blob-store-id"] as string | undefined,
    });
    if (req.headers.authorization !== `Bearer ${process.env.MOBPILOT_TEST_BLOB_TOKEN}`) {
      return json(res, 403, { error: { code: "forbidden", message: "wrong token" } });
    }
    if (req.method === "POST" && url.pathname === "/delete") {
      const { urls } = JSON.parse(body.toString() || "{}") as { urls: string[] };
      for (const u of urls) {
        deleted.push(u);
        blobs.delete(new URL(u).pathname.slice(1));
      }
      return json(res, 200, {});
    }
    if (req.method === "GET" && url.pathname === "/") {
      const target = url.searchParams.get("url");
      if (target !== null) {
        const pathname = target.startsWith("https://") ? new URL(target).pathname.slice(1) : target;
        const found = blobs.get(pathname);
        return found ? json(res, 200, info(found)) : json(res, 404, { error: { code: "not_found", message: "The requested blob does not exist" } });
      }
      const prefix = url.searchParams.get("prefix") ?? "";
      const all = [...blobs.values()].filter((b) => b.pathname.startsWith(prefix)).sort((a, b) => a.pathname.localeCompare(b.pathname));
      // Pages of 2, so the API's paging is exercised.
      const start = Number(url.searchParams.get("cursor") ?? 0);
      const page = all.slice(start, start + 2);
      const hasMore = start + 2 < all.length;
      return json(res, 200, { blobs: page.map(info), hasMore, cursor: hasMore ? String(start + 2) : undefined });
    }
    return json(res, 404, { error: { code: "not_found" } });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
};
