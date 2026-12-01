// Installs Whisper (offline speech-to-text for the mic in the message boxes) into apps/desktop/runtime/whisper:
// whisper.cpp's Windows CLI (MIT) and the English base model. Pinned versions, checked by SHA-256.
//   node scripts/whisper.mjs install      # skips when already installed
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'runtime', 'whisper');
const BUILD = {
  url: 'https://github.com/ggml-org/whisper.cpp/releases/download/b5454/whisper-bin-x64.zip',
  sha256: '6ba69e3482d7826214f90a6a9c84ca07782aec1e1d0c6a7c30c994fd5d816ccb',
};
const MODEL = {
  url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin',
  sha256: 'a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002',
  file: 'ggml-base.en.bin',
};
const marker = join(dir, '.installed');
const stamp = `${BUILD.sha256}:${MODEL.sha256}`;
// Only what whisper-cli needs: the CLI, whisper and the ggml CPU backends (picked at run time for the CPU).
const keep = (name) => name === 'whisper-cli.exe' || name === 'whisper.dll' || /^ggml(-base|-cpu-[\w]+)?\.dll$/.test(name);

async function fetchChecked(url, sha256, dest) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const got = createHash('sha256').update(buf).digest('hex');
  if (got !== sha256) throw new Error(`${url}: checksum ${got} does not match the pinned ${sha256}`);
  writeFileSync(dest, buf);
}

async function install() {
  if (process.platform !== 'win32') { console.log('[whisper] Windows only; skipped'); return; }
  if (existsSync(marker) && readFileSync(marker, 'utf8').trim() === stamp) { console.log('[whisper] up to date'); return; }
  mkdirSync(dir, { recursive: true });
  const work = join(tmpdir(), `mobpilot-whisper-${process.pid}`);
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  try {
    console.log('[whisper] downloading whisper.cpp (9 MB)…');
    const zip = join(work, 'whisper.zip');
    await fetchChecked(BUILD.url, BUILD.sha256, zip);
    // Windows' own tar (bsdtar) reads zip files; a GNU tar on PATH (Git Bash) would not.
    execFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', work], { stdio: 'inherit' });
    const release = join(work, 'Release');
    for (const f of readdirSync(release).filter(keep)) copyFileSync(join(release, f), join(dir, f));
    if (!existsSync(join(dir, MODEL.file)) || createHash('sha256').update(readFileSync(join(dir, MODEL.file))).digest('hex') !== MODEL.sha256) {
      console.log('[whisper] downloading the English speech model (148 MB)…');
      await fetchChecked(MODEL.url, MODEL.sha256, join(dir, MODEL.file));
    }
    writeFileSync(join(dir, 'README.txt'), 'Offline speech-to-text for MobPilot\'s mic: whisper.cpp (https://github.com/ggml-org/whisper.cpp, MIT licence) build b5454 and the ggml-base.en model. Installed by apps/desktop/scripts/whisper.mjs.\n');
    writeFileSync(marker, stamp);
    console.log(`[whisper] installed in ${dir}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[2] === 'install') await install();
else { console.error('usage: whisper.mjs install'); process.exit(1); }
