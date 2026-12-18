// Writes the local test settings for the `api` function: supabase/tests/api/.env.test and
// .keys.json (both git-ignored). Fresh keys each time; nothing here is used outside this PC.
//
//   node supabase/tests/api/setup/make-env.mjs
//
// The function reads .env.test (npx supabase functions serve api --env-file ...); the tests read
// .keys.json to sign release manifests and check permits. Mail goes to the local stack's Mailpit,
// so no email leaves this computer.
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
export const BLOB_PORT = 54399;
export const STORAGE_PORT = 54398;
export const WEB = "http://localhost:5500";

const ed25519 = () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return {
    private: privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"),
    public: publicKey.export({ format: "der", type: "spki" }).toString("base64"),
  };
};

/**
 * Mailpit's address on the stack's Docker network. An address, not the container's name: the
 * mailer resolves names itself, which the runtime's resolver can't do for Docker's names.
 */
const mailpitAddress = () =>
  execFileSync("docker", ["inspect", "-f", "{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}", "supabase_inbucket_mobpilot"], {
    encoding: "utf8",
  }).trim();

export const makeEnv = () => {
  const permit = ed25519();
  const release = ed25519();
  const otherRelease = ed25519();
  const secret = (bytes) => randomBytes(bytes).toString("base64url");
  const keys = {
    permit,
    release,
    // A key the server does not trust, for the "wrong signer" tests.
    untrustedRelease: otherRelease,
    proxySecret: secret(32),
    cronSecret: secret(24),
    blobToken: `vercel_blob_rw_teststore${secret(4).replace(/[^a-z0-9]/gi, "a").toLowerCase()}_${secret(24)}`,
  };
  const lines = {
    MOBPILOT_ENV: "test",
    JWT_SECRET: secret(48),
    COOKIE_SECURE: "false",
    PUBLIC_WEB_URL: WEB,
    ALLOWED_ORIGINS: WEB,
    ADMIN_PANEL_URL: `${WEB}/admin`,
    DOWNLOAD_URL: `${WEB}/download`,
    // The local stack's Mailpit, on the Docker network the function runs in.
    MAIL_HOST: mailpitAddress(),
    MAIL_PORT: "1025",
    MAIL_SECURE: "false",
    MAIL_FROM: "no-reply@mobpilot.test",
    MAIL_RETRY_MS: "0,300,600",
    BCRYPT_COST: "4",
    PROXY_SECRET: keys.proxySecret,
    CRON_SECRET: keys.cronSecret,
    PERMIT_PRIVATE_KEY: permit.private,
    RELEASE_PUBLIC_KEYS: release.public,
    BLOB_READ_WRITE_TOKEN: keys.blobToken,
    // The fake Blob store the tests run on this PC (fakeBlob.ts).
    VERCEL_BLOB_API_URL: `http://host.docker.internal:${BLOB_PORT}`,
    // The fake Storage API (fakeStorage.ts): the local stack runs without Storage.
    STORAGE_API_URL: `http://host.docker.internal:${STORAGE_PORT}`,
    // Signed links are opened from this PC, where the fake Storage listens on 127.0.0.1.
    STORAGE_PUBLIC_URL: `http://127.0.0.1:${STORAGE_PORT}`,
    PORTAL_URL: `${WEB}/portal`,
  };
  writeFileSync(join(here, ".env.test"), Object.entries(lines).map(([k, v]) => `${k}=${v}`).join("\n") + "\n");
  writeFileSync(join(here, ".keys.json"), JSON.stringify(keys, null, 2));
  return keys;
};

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  makeEnv();
  console.log("wrote supabase/tests/api/.env.test and .keys.json");
}
