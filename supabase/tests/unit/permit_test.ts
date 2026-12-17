/**
 * The desktop permit (services/permit.ts): a bad key is refused without echoing it, a good key
 * signs permits the app can check with the public key it is given. The module keeps the loaded key,
 * so each test reloads it (resetPermitKey).
 */
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { env } from "../../functions/api/lib/env.ts";
import { issuePermit, permitPublicKey, resetPermitKey } from "../../functions/api/services/permit.ts";
import { AUTH } from "../../functions/api/lib/constants.ts";

const INPUT = { userUuid: crypto.randomUUID(), sessionUuid: crypto.randomUUID(), email: "asha@example.test", name: "Asha Rao", mustChangePassword: true };

const pkcs8 = async (algorithm: EcKeyGenParams | { name: "Ed25519" }) => {
  const pair = (await crypto.subtle.generateKey(algorithm, true, ["sign", "verify"])) as CryptoKeyPair;
  return Buffer.from(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64");
};

Deno.test("no key: no permit and no public key", async () => {
  env.PERMIT_PRIVATE_KEY = "";
  resetPermitKey();
  assertEquals(await issuePermit(INPUT), null);
  assertEquals(await permitPublicKey(), null);
});

Deno.test("a junk key or a key of another kind is refused, and the message never contains the key", async () => {
  for (const key of ["not-base64-at-all!!", Buffer.from("x".repeat(48)).toString("base64"), await pkcs8({ name: "ECDSA", namedCurve: "P-256" })]) {
    env.PERMIT_PRIVATE_KEY = key;
    resetPermitKey();
    const error = await assertRejects(() => issuePermit(INPUT), Error);
    assertEquals(error.message, "Invalid configuration (PERMIT_PRIVATE_KEY: not a base64 PKCS#8 Ed25519 key).");
    assertFalse(error.message.includes(key.slice(0, 16)));
  }
});

Deno.test("a good key signs a permit the app can check, with the key id and the offline time", async () => {
  env.PERMIT_PRIVATE_KEY = await pkcs8({ name: "Ed25519" });
  resetPermitKey();
  const spkiB64 = await permitPublicKey();
  assert(spkiB64);
  const spki = Buffer.from(spkiB64, "base64");
  assertEquals(spki.subarray(0, 12).toString("hex"), "302a300506032b6570032100");

  const before = Date.now();
  const permit = await issuePermit(INPUT);
  assert(permit);
  const [body, signature] = permit.split(".");
  const publicKey = await crypto.subtle.importKey("spki", spki, { name: "Ed25519" }, false, ["verify"]);
  assert(await crypto.subtle.verify({ name: "Ed25519" }, publicKey, Buffer.from(signature, "base64url"), new TextEncoder().encode(body)));

  const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  assertEquals(payload.v, 1);
  assertEquals(payload.typ, "mobpilot-permit");
  assertEquals(payload.kid, createHash("sha256").update(spki).digest("hex").slice(0, 16));
  assertEquals([payload.sub, payload.sid, payload.email, payload.name, payload.must_change_password], [INPUT.userUuid, INPUT.sessionUuid, INPUT.email, INPUT.name, true]);
  const days = Math.min(AUTH.offlineGraceDays, AUTH.permitTtlDays);
  assert(payload.offline_until - payload.iat === days * 86_400_000);
  assert(payload.iat >= before && payload.iat <= Date.now());

  // A changed payload no longer matches the signature.
  const forged = Buffer.from(JSON.stringify({ ...payload, sub: crypto.randomUUID() })).toString("base64url");
  assertFalse(await crypto.subtle.verify({ name: "Ed25519" }, publicKey, Buffer.from(signature, "base64url"), new TextEncoder().encode(forged)));
});
