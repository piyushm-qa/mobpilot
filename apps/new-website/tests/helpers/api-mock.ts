import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";

/**
 * The MobPilot API, mocked at the network edge (testing.md:32-43). Tests add handlers per case and
 * read `calls` to see exactly what this site sent.
 */
export const API = "http://api.test";

export type Call = { method: string; path: string; headers: Headers; body: unknown };
export const calls: Call[] = [];

export const apiServer = setupServer();

// Recorded synchronously, so a request from one test can never land in the next test's list;
// the body is filled in as soon as it has been read.
apiServer.events.on("request:start", ({ request }) => {
  const call: Call = { method: request.method, path: new URL(request.url).pathname, headers: request.headers, body: undefined };
  calls.push(call);
  request
    .clone()
    .text()
    .then((raw) => {
      try {
        call.body = raw ? JSON.parse(raw) : undefined;
      } catch {
        call.body = raw;
      }
    });
});

export const ok = (data: unknown, status = 200) => HttpResponse.json({ meta: { message: "", success: true, status }, data }, { status });

export const fail = (status: number, code: string, message = "Failed", data: unknown = null, headers?: Record<string, string>) =>
  HttpResponse.json({ meta: { message, success: false, status, code }, data }, { status, headers });

export { http, HttpResponse };
