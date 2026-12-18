import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Server } from "node:http";
import postgres from "postgres";
import { startFakeBlob } from "./fakeBlob";
import { startFakeStorage } from "./fakeStorage";

const LOCAL_DB = "postgres://postgres:postgres@127.0.0.1:54322/postgres";

const here = join(__dirname, "..");
const BLOB_PORT = 54399;
const STORAGE_PORT = 54398;
export const FUNCTION_URL = process.env.MOBPILOT_TEST_API ?? "http://127.0.0.1:54321/functions/v1/api";
const MAILPIT = "http://127.0.0.1:54324";

let server: Server | undefined;
let storage: Server | undefined;

/** Starts the fake Blob store, empties Mailpit and checks the function answers with the test settings. */
export default async function setup() {
  let keys: { blobToken: string };
  try {
    keys = JSON.parse(readFileSync(join(here, ".keys.json"), "utf8"));
  } catch {
    throw new Error("Run node supabase/tests/api/setup/make-env.mjs first, then serve the function with supabase/tests/api/.env.test.");
  }
  process.env.MOBPILOT_TEST_BLOB_TOKEN = keys.blobToken;
  const storeId = keys.blobToken.split("_")[3];
  server = await startFakeBlob(BLOB_PORT, () => storeId);
  storage = await startFakeStorage(STORAGE_PORT);

  await fetch(`${MAILPIT}/api/v1/messages`, { method: "DELETE" }).catch(() => {
    throw new Error("Mailpit is not reachable: start the local stack (npx supabase start).");
  });

  // Every run starts from no people, so earlier runs' admins don't each get every notice. Local
  // stack only (port 54322); the roles, permissions and audit trail stay.
  const db = postgres(LOCAL_DB, { max: 1, onnotice: () => undefined });
  try {
    await db`delete from public.app_releases`;
    await db`delete from public.rate_limits`;
    await db`delete from public.queue_logs`;
    // Their members, projects, records and files go with them.
    await db`delete from public.organizations`;
    await db`delete from public.users`;
    await db`delete from auth.users`;
  } finally {
    await db.end();
  }

  let health: { data?: { environment?: string } } | null = null;
  for (let i = 0; i < 20 && !health; i++) {
    try {
      const res = await fetch(`${FUNCTION_URL}/health`);
      if (res.ok) health = await res.json();
    } catch {
      // not up yet
    }
    if (!health) await new Promise((r) => setTimeout(r, 1500));
  }
  if (!health) throw new Error(`The api function does not answer at ${FUNCTION_URL}. Serve it with supabase/tests/api/.env.test.`);
  if (health.data?.environment !== "test") throw new Error("The function runs with production settings; serve it with supabase/tests/api/.env.test.");

  return async () => {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    await new Promise<void>((resolve) => (storage ? storage.close(() => resolve()) : resolve()));
  };
}
