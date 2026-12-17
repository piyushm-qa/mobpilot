// Signs an installer for the MobPilot server: writes <installer>.sig.json next to it, which the admin panel's
// "Publish update" page takes together with the installer.
//   npm run release:sign -- dist/MobPilot-4.1.0-Setup-x64.exe --key E:\mobpilot-release\release-key-<id>.pem
//   npm run release:sign -- dist/MobPilot-4.1.0-amd64.deb --key ...
// It refuses a version signed before for the same computer kind, and one lower than the last it signed: an app
// installs only newer versions, so a reused number could never reach anyone. Signed versions are listed in
// signed-releases.json next to the key.
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { REPO, arg, fail, insideRepo, keyId, passphrase } from './release-common.mjs';

const VERSION = /^\d{1,9}(\.\d{1,9}){0,3}$/;
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;

/** The arguments that are not --flags or their values. */
const positional = [];
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) { if (!a.includes('=')) i++; continue; }
  positional.push(a);
}
const installer = positional[0];
if (!installer) fail('Name the installer: npm run release:sign -- <installer.exe or .deb> --key <release key .pem>');
const file = resolve(installer);
if (!existsSync(file)) fail(`${file} does not exist.`);
const keyPath = arg('key');
if (!keyPath) fail('Name the release key: --key <path to release-key-<id>.pem> (from npm run release:key).');
if (insideRepo(keyPath)) fail('The release key is inside the repository. Move it out (to the USB stick) first.');

const name = basename(file);
if (!FILE_NAME.test(name)) fail(`Rename the installer: "${name}" may only use letters, digits, dots, dashes and underscores.`);
const kind = name.toLowerCase().endsWith('.exe') ? 'nsis' : name.toLowerCase().endsWith('.deb') ? 'deb' : null;
if (!kind) fail('Only the Windows setup (.exe) and the Ubuntu package (.deb) can be signed. The portable .exe cannot update itself.');
if (/portable/i.test(name)) fail('The portable .exe cannot update itself; sign the Setup .exe instead.');
const platform = kind === 'nsis' ? 'win32' : 'linux';
const arch = arg('arch') ?? (/arm64/i.test(name) ? 'arm64' : 'x64');
const version = arg('version') ?? JSON.parse(readFileSync(join(REPO, 'apps/desktop/package.json'), 'utf8')).version;
if (!VERSION.test(version)) fail(`"${version}" is not a release version (numbers and dots, like 4.1.0).`);
if (!name.includes(version)) fail(`The file name doesn't contain the version ${version}. Is this the right installer? Pass --version to say which version it is.`);

if (kind === 'deb') {
  // The version inside the package must be the signed one, or apt would see another version.
  const inside = debControl(file).match(/^Version:\s*(\S+)/m)?.[1];
  if (inside !== version) fail(`The .deb says it is version ${inside ?? '(none)'}, not ${version}.`);
}

// The versions this key folder signed before.
const ledgerPath = join(dirname(resolve(keyPath)), 'signed-releases.json');
const ledger = existsSync(ledgerPath) ? JSON.parse(readFileSync(ledgerPath, 'utf8')) : [];
const cmp = (a, b) => {
  const x = a.split('.').map(Number); const y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d) return Math.sign(d); }
  return 0;
};
const same = ledger.filter((r) => r.platform === platform && r.arch === arch);
const used = same.find((r) => cmp(r.version, version) === 0);
if (used) fail(`Version ${version} was signed for ${platform} ${arch} on ${used.signed_at}. Give this build a new version number (apps/desktop/package.json).`);
const highest = same.reduce((h, r) => (h && cmp(h, r.version) > 0 ? h : r.version), null);
if (highest && cmp(version, highest) < 0) fail(`Version ${version} is lower than ${highest}, signed before. Installed apps take only newer versions.`);

const size = statSync(file).size;
const sha512 = await new Promise((res, rej) => {
  const h = createHash('sha512');
  createReadStream(file).on('data', (d) => h.update(d)).on('end', () => res(h.digest('hex'))).on('error', rej);
});

let privateKey;
const pass = await passphrase('Release key passphrase: ');
try {
  privateKey = createPrivateKey({ key: readFileSync(keyPath), format: 'pem', passphrase: pass });
} catch {
  fail('The passphrase is wrong, or this is not a release key.');
}
if (privateKey.asymmetricKeyType !== 'ed25519') fail('This is not an Ed25519 release key (make one with npm run release:key).');
const spki = createPublicKey(privateKey).export({ type: 'spki', format: 'der' });

const manifest = JSON.stringify({ v: 1, product: 'mobpilot', platform, arch, kind, version, file: name, size, sha512, released_at: new Date().toISOString() });
const signature = sign(null, Buffer.from(manifest, 'utf8'), privateKey).toString('base64');
if (!verify(null, Buffer.from(manifest, 'utf8'), createPublicKey(privateKey), Buffer.from(signature, 'base64'))) fail('The signature did not check out. Nothing was written.');

const out = `${file}.sig.json`;
writeFileSync(out, `${JSON.stringify({ manifest, signature }, null, 2)}\n`);
ledger.push({ platform, arch, version, file: name, sha512, key_id: keyId(spki), signed_at: new Date().toISOString() });
writeFileSync(ledgerPath, `${JSON.stringify(ledger, null, 2)}\n`);

console.log(`
Signed ${name}
  Version ${version} for ${platform} ${arch} (${kind}), ${(size / 1024 / 1024).toFixed(1)} MB
  Key ${keyId(spki)}
  Signature file: ${out}

Publish it: open the admin panel (https://mobpilot-website.vercel.app/admin) → Updates → Publish update,
and choose both files. The API function's RELEASE_PUBLIC_KEYS secret must list this key's public key.
`);

/** The control file of a .deb (ar archive → control.tar.gz or .xz → ./control). */
function debControl(path) {
  const buf = readFileSync(path);
  if (buf.toString('latin1', 0, 8) !== '!<arch>\n') fail('This .deb is not a Debian package.');
  let off = 8;
  while (off + 60 <= buf.length) {
    const member = buf.toString('latin1', off, off + 16).trim().replace(/\/$/, '');
    const len = parseInt(buf.toString('latin1', off + 48, off + 58).trim(), 10);
    if (member.startsWith('control.tar')) {
      if (!member.endsWith('.gz')) fail('Only .deb files with a gzip control part are read here (pack-deb.mjs writes those).');
      const tar = gunzipSync(buf.subarray(off + 60, off + 60 + len));
      for (let p = 0; p + 512 <= tar.length;) {
        const entry = tar.toString('latin1', p, p + 100).replace(/\0.*$/s, '');
        const n = parseInt(tar.toString('latin1', p + 124, p + 136).replace(/\0.*$/s, '').trim() || '0', 8);
        if (!entry) break;
        if (entry === './control' || entry === 'control') return tar.toString('utf8', p + 512, p + 512 + n);
        p += 512 + Math.ceil(n / 512) * 512;
      }
      fail('The .deb has no control file.');
    }
    off += 60 + len + (len % 2);
  }
  fail('The .deb has no control part.');
}
