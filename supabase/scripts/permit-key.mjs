/**
 * `npm run keys:permit`: makes the key the API signs desktop permits with.
 *
 *   npm run keys:permit                      writes %USERPROFILE%\.mobpilot\permit-key.env
 *   npm run keys:permit -- --out=<file>      writes another file
 *   npm run keys:permit -- --force           replaces a key the file already has
 *
 * The file gets two lines: PERMIT_PRIVATE_KEY (base64 PKCS#8 Ed25519, secret) and PERMIT_PUBLIC_KEY
 * (base64 SPKI, not secret). Only the public key is printed. Then:
 *   - npx supabase secrets set --env-file <file> --yes   (the function reads PERMIT_PRIVATE_KEY);
 *   - build the desktop app with MOBPILOT_PERMIT_KEYS=<public key>.
 *
 * A new key signs every permit from then on, and apps that trust only the old public key turn
 * people away. To replace a key, first ship a desktop build that trusts both public keys
 * (comma-separated), then change the secret.
 */
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';

const args = process.argv.slice(2);
const known = /^--(out=.+|force|help)$/;
const bad = args.find((a) => !known.test(a));
if (bad || args.includes('--help')) {
  console.log('Usage: npm run keys:permit -- [--out=<file>] [--force]');
  process.exit(bad ? 1 : 0);
}
const out = resolve(args.find((a) => a.startsWith('--out='))?.slice(6) ?? resolve(homedir(), '.mobpilot', 'permit-key.env'));

const current = existsSync(out) ? readFileSync(out, 'utf8') : '';
if (/^PERMIT_PRIVATE_KEY=\S/m.test(current) && !args.includes('--force')) {
  console.error(`${out} already has a PERMIT_PRIVATE_KEY. Run with --force to replace it (every desktop app must then trust the new public key).`);
  process.exit(1);
}

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const priv = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');
const pub = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');

// Other lines in the file are kept; the two key lines are replaced or added.
const kept = current.split(/\r?\n/).filter((l) => l && !/^PERMIT_(PRIVATE|PUBLIC)_KEY=/.test(l));
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, [...kept, `PERMIT_PRIVATE_KEY=${priv}`, `PERMIT_PUBLIC_KEY=${pub}`, ''].join('\n'), { mode: 0o600 });

console.log(`
Permit key written to ${out} (the private key is only in that file).
  Public key: ${pub}

Next:
  1. npx supabase secrets set --env-file "${out}" --yes
  2. Build the desktop app with MOBPILOT_PERMIT_KEYS=${pub}
     (while replacing a key: the new and the old public key, comma-separated).
`);
