// Shared by release-key.mjs and release-sign.mjs: the key folder, the hidden passphrase prompt, and the repo check.
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
/** Default folder for the release keys; copy it to the USB stick and delete it from the PC after signing. */
export const DEFAULT_KEY_DIR = join(homedir(), '.mobpilot-release');

export function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  if (i !== -1) return process.argv[i + 1];
  return process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
}

export function fail(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

/** True when the path is inside the repository: a key there could be committed by mistake. */
export function insideRepo(path) {
  let real;
  try { real = realpathSync(path); } catch { real = resolve(path); }
  const r = relative(REPO.toLowerCase(), real.toLowerCase());
  return r === '' || (!r.startsWith('..') && !isAbsolute(r));
}

export const keyId = (spkiDer) => createHash('sha256').update(spkiDer).digest('hex').slice(0, 16);

/**
 * Reads a passphrase without showing it. MOBPILOT_RELEASE_PASSPHRASE is used when set (automated builds);
 * otherwise this needs a real terminal (PowerShell, Command Prompt, or a Linux terminal).
 */
export async function passphrase(prompt) {
  const fromEnv = process.env.MOBPILOT_RELEASE_PASSPHRASE;
  if (fromEnv) return fromEnv;
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== 'function') {
    fail('Run this in a terminal window (PowerShell or Command Prompt) so the passphrase can be typed without showing it,\nor set MOBPILOT_RELEASE_PASSPHRASE for an automated build.');
  }
  process.stdout.write(prompt);
  const stdin = process.stdin;
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding('utf8');
  return new Promise((resolvePass) => {
    let value = '';
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          process.stdout.write('\n');
          resolvePass(value);
          return;
        }
        if (ch === '\u0003') { process.stdout.write('\n'); process.exit(130); }
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else if (ch >= ' ') value += ch;
      }
    };
    stdin.on('data', onData);
  });
}
