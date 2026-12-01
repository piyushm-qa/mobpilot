// Installs faster-whisper (speech to text for the mic in the message boxes) into apps/desktop/runtime/faster-whisper:
// a Python environment with faster-whisper 1.2.1 (SYSTRAN, MIT), the English base model (Systran/faster-whisper-base.en,
// pinned revision) and the worker script the API runs. Needs Python 3.9+ on the PC.
//   node scripts/faster-whisper.mjs install      # skips when already installed
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dir = join(here, '..', 'runtime', 'faster-whisper');
const PACKAGE = 'faster-whisper==1.2.1';
const MODEL = { repo: 'Systran/faster-whisper-base.en', revision: '3d3d5dee26484f91867d81cb899cfcf72b96be6c' };
const marker = join(dir, '.installed');
const stamp = `${PACKAGE}:${MODEL.revision}:${readFileSync(join(here, 'faster-whisper-worker.py'), 'utf8').length}`;
const venvPython = join(dir, 'venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');

/** A Python 3.9+ on this PC: the py launcher, then python / python3 on PATH. */
function findPython() {
  const tries = process.platform === 'win32' ? [['py', ['-3']], ['python', []]] : [['python3', []], ['python', []]];
  for (const [cmd, args] of tries) {
    try {
      const v = execFileSync(cmd, [...args, '-c', 'import sys; print("%d.%d" % sys.version_info[:2])'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      const [major, minor] = v.split('.').map(Number);
      if (major === 3 && minor >= 9) return [cmd, args];
    } catch { /* try the next */ }
  }
  return null;
}

function install() {
  if (existsSync(marker) && readFileSync(marker, 'utf8').trim() === stamp && existsSync(venvPython)) { console.log('[faster-whisper] up to date'); return; }
  const py = findPython();
  if (!py) { console.warn('[faster-whisper] Python 3.9+ not found: the mic will use whisper.cpp instead. Install Python and run "npm -w mobpilot-desktop run voice:install".'); return; }
  mkdirSync(dir, { recursive: true });
  if (!existsSync(venvPython)) {
    console.log('[faster-whisper] creating the Python environment…');
    execFileSync(py[0], [...py[1], '-m', 'venv', join(dir, 'venv')], { stdio: 'inherit' });
  }
  console.log(`[faster-whisper] installing ${PACKAGE}…`);
  execFileSync(venvPython, ['-m', 'pip', 'install', '--disable-pip-version-check', '-q', PACKAGE], { stdio: 'inherit' });
  console.log('[faster-whisper] downloading the English base model (148 MB)…');
  execFileSync(venvPython, ['-c', [
    'import sys', 'from huggingface_hub import snapshot_download',
    'snapshot_download(sys.argv[1], revision=sys.argv[2], local_dir=sys.argv[3])',
  ].join('\n'), MODEL.repo, MODEL.revision, join(dir, 'models', 'base.en')], { stdio: 'inherit' });
  copyFileSync(join(here, 'faster-whisper-worker.py'), join(dir, 'worker.py'));
  writeFileSync(join(dir, 'README.txt'), `Speech to text for MobPilot's mic: faster-whisper (https://github.com/SYSTRAN/faster-whisper, MIT), ${PACKAGE}, model ${MODEL.repo}@${MODEL.revision}. Installed by apps/desktop/scripts/faster-whisper.mjs.\n`);
  writeFileSync(marker, stamp);
  console.log(`[faster-whisper] installed in ${dir}`);
}

if (process.argv[2] === 'install') install();
else { console.error('usage: faster-whisper.mjs install'); process.exit(1); }
