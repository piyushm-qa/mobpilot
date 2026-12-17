// Packaging refuses a build without sign-in or updates: every packaged MobPilot signs in to the MobPilot server
// and takes its updates from it (docs/CLOUD_SERVER.md). Set:
// - MOBPILOT_SERVER_URL (e.g. https://mobpilot-website.vercel.app);
// - MOBPILOT_PERMIT_KEYS: the server's permit public key, base64 SPKI: PERMIT_PUBLIC_KEY in the file
//   `npm run keys:permit` wrote (%USERPROFILE%\.mobpilot\permit-key.env); two keys, comma-separated, while
//   replacing one;
// - MOBPILOT_RELEASE_KEYS: the release public keys from `npm run release:key` (the key you sign with and the spare).
import { createPublicKey } from 'node:crypto';

const problems = [];
const url = process.env.MOBPILOT_SERVER_URL ?? '';
try {
  const u = new URL(url);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') problems.push('MOBPILOT_SERVER_URL must start with http:// or https://');
} catch {
  problems.push('MOBPILOT_SERVER_URL is not set to the server address (e.g. https://mobpilot-website.vercel.app)');
}
/** The Ed25519 public keys in a variable, and a problem when it has none or a bad one. */
function keysIn(name, howTo) {
  const keys = (process.env[name] ?? '').split(/[\s,]+/).filter(Boolean);
  const good = keys.filter((k) => {
    try {
      return createPublicKey({ key: Buffer.from(k, 'base64'), format: 'der', type: 'spki' }).asymmetricKeyType === 'ed25519';
    } catch {
      return false;
    }
  });
  if (!good.length) problems.push(`${name} holds no Ed25519 public key (${howTo})`);
  else if (good.length !== keys.length) problems.push(`${name}: ${keys.length - good.length} of ${keys.length} values are not Ed25519 public keys`);
  return good;
}
const good = keysIn('MOBPILOT_PERMIT_KEYS', 'copy PERMIT_PUBLIC_KEY from the file `npm run keys:permit` wrote');
const release = keysIn('MOBPILOT_RELEASE_KEYS', 'run `npm run release:key` in apps/desktop and copy the public key');

if (problems.length) {
  console.error(`MobPilot can't be packaged without sign-in and updates:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log(`Sign-in: ${url} with ${good.length} permit key${good.length === 1 ? '' : 's'}; updates signed with ${release.length} release key${release.length === 1 ? '' : 's'}`);
