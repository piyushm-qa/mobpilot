import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Voice input (speech to text): the app records the microphone from the click on the mic until the second
 * click, then sends the whole recording here as one WAV and gets the exact text back. Whisper does the work:
 * faster-whisper on this computer (the default; apps/desktop/scripts/faster-whisper.mjs), whisper.cpp where
 * faster-whisper is not installed (apps/desktop/scripts/whisper.mjs), or Groq's hosted whisper-large-v3-turbo
 * when a Groq key is saved in Settings.
 */

/** Longest recording accepted: 10 minutes of 16 kHz, 16-bit mono PCM (about 19 MB, under Groq's 25 MB file limit). */
export const MAX_RECORDING_SECONDS = 600;
const BYTES_PER_SECOND = 16_000 * 2;
export const MAX_RECORDING_BYTES = 44 + MAX_RECORDING_SECONDS * BYTES_PER_SECOND;

/** Accepts only what the app records: a RIFF/WAVE file with 16 kHz, 16-bit, mono PCM. */
export function checkWav(data: Buffer): string | null {
  if (data.length < 44 + BYTES_PER_SECOND / 5) return 'The recording is too short.';
  if (data.length > MAX_RECORDING_BYTES) return `The recording is too long: up to ${MAX_RECORDING_SECONDS / 60} minutes.`;
  if (data.toString('ascii', 0, 4) !== 'RIFF' || data.toString('ascii', 8, 12) !== 'WAVE' || data.toString('ascii', 12, 16) !== 'fmt ') return 'Not a WAV recording.';
  const format = data.readUInt16LE(20), channels = data.readUInt16LE(22), rate = data.readUInt32LE(24), bits = data.readUInt16LE(34);
  if (format !== 1 || channels !== 1 || rate !== 16_000 || bits !== 16) return 'Unexpected audio format: 16 kHz, 16-bit mono PCM is required.';
  return null;
}

/** Whisper's text for silence and noise ("[BLANK_AUDIO]", "(music)", "♪"), which never belongs in a message. */
export function cleanTranscript(raw: string): string {
  return raw
    .replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|♪+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface WhisperPaths { exe: string; model: string }

/** Where the installed Whisper is, or undefined when it is not installed. */
export function findWhisper(runtimeDir: string): WhisperPaths | undefined {
  const dir = join(runtimeDir, 'whisper');
  const p = { exe: join(dir, process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli'), model: join(dir, 'ggml-base.en.bin') };
  return existsSync(p.exe) && existsSync(p.model) ? p : undefined;
}

export type Transcriber = (wav: Buffer) => Promise<string>;

const unavailable = (message: string) => Object.assign(new Error(message), { name: 'UnavailableError' });

/** One recording at a time, in order, so two runs never share the CPU. */
export function whisperTranscriber(runtimeDir: string): Transcriber {
  let queue: Promise<unknown> = Promise.resolve();
  const threads = String(Math.max(1, Math.min(4, cpus().length)));
  const run = async (wav: Buffer): Promise<string> => {
    const w = findWhisper(runtimeDir);
    if (!w) throw unavailable('Voice input is not installed. Run "npm -w mobpilot-desktop run voice:install" (or reinstall MobPilot).');
    const file = join(tmpdir(), `mobpilot-voice-${randomUUID()}.wav`);
    await writeFile(file, wav);
    try {
      const out = await new Promise<string>((resolve, reject) => {
        execFile(w.exe, ['-m', w.model, '-f', file, '-l', 'en', '-nt', '-np', '-t', threads], { windowsHide: true, timeout: 15 * 60_000, maxBuffer: 4 * 1024 * 1024 },
          (err, stdout) => (err ? reject(new Error(`Voice input failed: ${err.message.split('\n')[0]}`.slice(0, 300))) : resolve(String(stdout))));
      });
      return cleanTranscript(out);
    } finally {
      await rm(file, { force: true }).catch(() => {});
    }
  };
  return (wav) => {
    const next = queue.then(() => run(wav));
    queue = next.catch(() => {});
    return next;
  };
}

/** Groq's hosted Whisper (fast; the recording is sent to Groq). Resolves undefined when no API key is saved. */
export type OptionalTranscriber = (wav: Buffer) => Promise<string | undefined>;

export const GROQ_TRANSCRIBE_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
export const GROQ_MODEL = 'whisper-large-v3-turbo';

export function groqTranscriber(getKey: () => Promise<string | undefined>, fetchImpl: typeof fetch): OptionalTranscriber {
  return async (wav) => {
    const key = await getKey();
    if (!key) return undefined;
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'recording.wav');
    form.append('model', GROQ_MODEL);
    form.append('language', 'en');
    form.append('response_format', 'json');
    form.append('temperature', '0');
    let res: Response;
    try {
      res = await fetchImpl(GROQ_TRANSCRIBE_URL, { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: form, signal: AbortSignal.timeout(120_000) });
    } catch (e) {
      throw new Error(`Could not reach Groq for voice input: ${(e as Error).message}`.slice(0, 200));
    }
    if (res.status === 401 || res.status === 403) throw unavailable('Groq rejected the API key. Check it in Settings → Voice input.');
    if (res.status === 429) throw new Error('Groq\'s rate limit was reached. Wait a minute and try again.');
    if (!res.ok) throw new Error(`Groq voice input failed (HTTP ${res.status}).`);
    const body = (await res.json().catch(() => ({}))) as { text?: unknown };
    return cleanTranscript(typeof body.text === 'string' ? body.text : '');
  };
}

/** Groq when a key is saved; otherwise Whisper on this PC. */
export function speechTranscriber(local: Transcriber, groq: OptionalTranscriber): Transcriber {
  return async (wav) => (await groq(wav)) ?? local(wav);
}

// ─── faster-whisper (the default on this PC) ─────────────────────────────────

export interface FasterWhisperPaths { python: string; worker: string; model: string }

/** Where the installed faster-whisper is (apps/desktop/scripts/faster-whisper.mjs), or undefined. */
export function findFasterWhisper(runtimeDir: string): FasterWhisperPaths | undefined {
  const dir = join(runtimeDir, 'faster-whisper');
  const p = {
    python: join(dir, 'venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'),
    worker: join(dir, 'worker.py'),
    model: join(dir, 'models', 'base.en'),
  };
  return existsSync(p.python) && existsSync(p.worker) && existsSync(join(p.model, 'model.bin')) ? p : undefined;
}

/**
 * faster-whisper in a long-lived worker: the model loads once (about a second), then each recording takes
 * roughly a quarter of its length on this kind of laptop. Recordings queue up; a crashed worker is restarted
 * on the next one, and an idle worker exits after 10 minutes to give the memory back.
 */
export function fasterWhisperTranscriber(paths: FasterWhisperPaths, spawnImpl: typeof spawn = spawn): Transcriber {
  let child: ChildProcess | null = null;
  let ready: Promise<void> | null = null;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let nextId = 1;
  const waiting = new Map<number, { resolve: (t: string) => void; reject: (e: Error) => void }>();
  let queue: Promise<unknown> = Promise.resolve();

  const fail = (e: Error) => { for (const w of waiting.values()) w.reject(e); waiting.clear(); };
  const start = (): Promise<void> => {
    if (ready && child && child.exitCode === null) return ready;
    const c = spawnImpl(paths.python, [paths.worker, paths.model], {
      windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' },
    });
    child = c;
    let stderr = '';
    c.stderr!.setEncoding('utf8');
    c.stderr!.on('data', (d: string) => { stderr = (stderr + d).slice(-2000); });
    ready = new Promise<void>((resolve, reject) => {
      let buf = '';
      c.stdout!.setEncoding('utf8');
      c.stdout!.on('data', (d: string) => {
        buf += d;
        let i: number;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          let msg: { ready?: boolean; id?: number; text?: string; error?: string };
          try { msg = JSON.parse(line) as typeof msg; } catch { continue; }
          if (msg.ready) { resolve(); continue; }
          const w = msg.id !== undefined ? waiting.get(msg.id) : undefined;
          if (!w) continue;
          waiting.delete(msg.id!);
          if (msg.error) w.reject(new Error(`Voice input failed: ${msg.error}`)); else w.resolve(msg.text ?? '');
        }
      });
      const died = (why: string) => {
        const e = new Error(`Voice input stopped: ${why}${stderr.trim() ? ` (${stderr.trim().split('\n').pop()})` : ''}`.slice(0, 300));
        reject(e); fail(e);
        if (child === c) { child = null; ready = null; }
      };
      c.on('error', (e) => died(e.message));
      c.on('exit', (code) => died(`the speech worker exited (${code})`));
    });
    return ready;
  };
  const run = async (wav: Buffer): Promise<string> => {
    if (idle) clearTimeout(idle);
    const file = join(tmpdir(), `mobpilot-voice-${randomUUID()}.wav`);
    await writeFile(file, wav);
    try {
      await start();
      const id = nextId++;
      const text = await new Promise<string>((resolve, reject) => {
        const t = setTimeout(() => { waiting.delete(id); reject(new Error('Voice input took too long.')); }, 15 * 60_000);
        waiting.set(id, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } });
        child!.stdin!.write(`${JSON.stringify({ id, path: file })}\n`);
      });
      return cleanTranscript(text);
    } finally {
      await rm(file, { force: true }).catch(() => {});
      idle = setTimeout(() => { child?.kill(); child = null; ready = null; }, 10 * 60_000);
      idle.unref?.();
    }
  };
  return (wav) => {
    const next = queue.then(() => run(wav));
    queue = next.catch(() => {});
    return next;
  };
}

/** Speech to text on this PC: faster-whisper when installed, otherwise whisper.cpp. */
export function localTranscriber(runtimeDir: string): Transcriber {
  let fast: Transcriber | undefined;
  const cpp = whisperTranscriber(runtimeDir);
  return (wav) => {
    const p = findFasterWhisper(runtimeDir);
    if (!p) return cpp(wav);
    fast ??= fasterWhisperTranscriber(p);
    return fast(wav);
  };
}
