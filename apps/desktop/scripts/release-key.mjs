// Makes a release key: MobPilot installs an update only when it is signed with one of the keys built into it.
//   npm run release:key                      (in apps/desktop; writes to ~/.mobpilot-release)
//   npm run release:key -- --out E:\mobpilot-release   (straight onto the USB stick)
// The private key is encrypted with a passphrase and never goes into the repository. Make two keys and keep
// them on two sticks: build both public keys in (MOBPILOT_RELEASE_KEYS), sign with one, keep the other as the
// spare, so a lost stick or forgotten passphrase doesn't make everyone reinstall by hand.
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DEFAULT_KEY_DIR, arg, fail, insideRepo, keyId, passphrase } from './release-common.mjs';

const out = resolve(arg('out') ?? DEFAULT_KEY_DIR);
if (insideRepo(out)) fail(`Choose a folder outside the repository for the key (not ${out}), so it can never be committed.`);

const pass = await passphrase('Passphrase for the new release key (at least 12 characters): ');
if (pass.length < 12) fail('Use a passphrase of at least 12 characters. A few words you can remember work well.');
if (!process.env.MOBPILOT_RELEASE_PASSPHRASE && (await passphrase('Type it again: ')) !== pass) fail('The two passphrases are not the same. Nothing was written.');

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const spki = publicKey.export({ type: 'spki', format: 'der' });
const kid = keyId(spki);
mkdirSync(out, { recursive: true, mode: 0o700 });
const pem = join(out, `release-key-${kid}.pem`);
const pub = join(out, `release-key-${kid}.pub`);
if (existsSync(pem)) fail(`${pem} exists already. Nothing was written.`);
writeFileSync(pem, privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: pass }), { mode: 0o600, flag: 'wx' });
writeFileSync(pub, `${spki.toString('base64')}\n`, { flag: 'wx' });

console.log(`
Release key ${kid}
  Private key (encrypted): ${pem}
  Public key:              ${spki.toString('base64')}

Next:
  1. Copy ${out} to a USB stick, and keep the passphrase somewhere safe apart from it.
  2. Add the public key to MOBPILOT_RELEASE_KEYS when building MobPilot (both keys, separated by a comma),
     and to RELEASE_PUBLIC_KEYS in the office server's settings (C:\\MobPilotServer\\server.env),
     then restart it: powershell -ExecutionPolicy Bypass -File C:\\MobPilotServer\\update.ps1 -RestartOnly
  3. Sign each installer with: npm run release:sign -- <installer> --key ${pem}
`);
