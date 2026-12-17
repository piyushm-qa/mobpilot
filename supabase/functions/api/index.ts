import { createApp } from "./app.ts";
import { markOpenJobsStopped } from "./lib/mail.ts";

const app = createApp();

// The runtime stops a worker at its CPU (2 s per worker), memory or time limit, and any email it
// was still sending stops with it. Record that, so the job log and the admin panel tell the truth.
addEventListener("beforeunload", (event) => {
  // deno-lint-ignore no-explicit-any
  const reason = String((event as any)?.detail?.reason ?? "shutdown");
  console.warn(`[api] worker stopping: ${reason}`);
  void markOpenJobsStopped(reason);
});

Deno.serve(app.fetch);
