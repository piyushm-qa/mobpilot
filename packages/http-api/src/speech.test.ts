import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import { registerSpeechRoutes } from './routes/speech';
import { GROQ_TRANSCRIBE_URL, MAX_RECORDING_BYTES, checkWav, cleanTranscript, fasterWhisperTranscriber, findFasterWhisper, findWhisper, groqTranscriber, speechTranscriber, whisperTranscriber } from './services/speech';
import { statusFor } from './util';

function wav(seconds: number, opts: { rate?: number; channels?: number } = {}): Buffer {
  const rate = opts.rate ?? 16_000, channels = opts.channels ?? 1, len = Math.round(seconds * rate) * 2 * channels;
  const b = Buffer.alloc(44 + len);
  b.write('RIFF', 0, 'ascii'); b.writeUInt32LE(36 + len, 4); b.write('WAVE', 8, 'ascii'); b.write('fmt ', 12, 'ascii');
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(channels, 22); b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2 * channels, 28); b.writeUInt16LE(2 * channels, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36, 'ascii'); b.writeUInt32LE(len, 40);
  return b;
}

describe('voice input (Whisper on this PC)', () => {
  it('accepts 16 kHz mono WAV recordings up to 10 minutes', () => {
    expect(checkWav(wav(2))).toBeNull();
    expect(checkWav(wav(300))).toBeNull();
    expect(checkWav(wav(0.05))).toMatch(/too short/);
    expect(checkWav(Buffer.alloc(MAX_RECORDING_BYTES + 2))).toMatch(/too long/);
    expect(checkWav(wav(2, { rate: 44_100 }))).toMatch(/16 kHz/);
    expect(checkWav(wav(2, { channels: 2 }))).toMatch(/16 kHz/);
    const notWav = wav(2); notWav.write('OggS', 0, 'ascii');
    expect(checkWav(notWav)).toMatch(/Not a WAV/);
  });

  it('drops what Whisper writes for silence and noise', () => {
    expect(cleanTranscript(' [BLANK_AUDIO]\n')).toBe('');
    expect(cleanTranscript(' (music) ♪♪ Add negative cases [inaudible] for OTP.\n')).toBe('Add negative cases for OTP.');
  });

  it('transcribes through the route and rejects bad audio', async () => {
    const app = Fastify();
    app.setErrorHandler((e, _r, reply) => { void reply.status(statusFor(e)).send({ error: (e as Error).message }); });
    const transcribe = vi.fn(async () => 'add negative cases');
    registerSpeechRoutes(app, transcribe);
    const ok = await app.inject({ method: 'POST', url: '/api/v1/speech/transcribe', payload: { base64: wav(1).toString('base64') } });
    expect(ok.json()).toEqual({ text: 'add negative cases' });
    const bad = await app.inject({ method: 'POST', url: '/api/v1/speech/transcribe', payload: { base64: Buffer.from('hello').toString('base64') } });
    expect(bad.statusCode).toBe(400);
    expect(transcribe).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it('uses Groq when a key is saved, with the key only in the Authorization header', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify({ text: ' Add negative cases. [BLANK_AUDIO]' }), { status: 200 }); }) as unknown as typeof fetch;
    const groq = groqTranscriber(async () => 'gsk_test', fake);
    expect(await groq(wav(1))).toBe('Add negative cases.');
    expect(calls[0]!.url).toBe(GROQ_TRANSCRIBE_URL);
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer gsk_test');
    const form = calls[0]!.init.body as FormData;
    expect([form.get('model'), form.get('language')]).toEqual(['whisper-large-v3-turbo', 'en']);
    expect((form.get('file') as File).type).toBe('audio/wav');
  });

  it('falls back to Whisper on this PC without a key, and explains Groq errors', async () => {
    const local = vi.fn(async () => 'from this PC');
    const none = groqTranscriber(async () => undefined, (async () => { throw new Error('must not be called'); }) as unknown as typeof fetch);
    expect(await speechTranscriber(local, none)(wav(1))).toBe('from this PC');
    const reply = (status: number) => groqTranscriber(async () => 'k', (async () => new Response('{}', { status })) as unknown as typeof fetch);
    await expect(reply(401)(wav(1))).rejects.toThrow(/rejected the API key/);
    await expect(reply(429)(wav(1))).rejects.toThrow(/rate limit/);
    await expect(reply(500)(wav(1))).rejects.toThrow(/HTTP 500/);
  });

  it('says how to install Whisper when it is missing', async () => {
    const t = whisperTranscriber(join(tmpdir(), 'no-such-runtime'));
    await expect(t(wav(1))).rejects.toMatchObject({ name: 'UnavailableError', message: expect.stringMatching(/voice:install/) });
  });

  const runtime = resolve(__dirname, '../../../apps/desktop/runtime');
  /** A recording spoken by Windows' own voice, so these tests need no microphone. */
  const spoken = (sentence: string): Buffer => {
    const dir = mkdtempSync(join(tmpdir(), 'mp-voice-'));
    const file = join(dir, 'recording.wav');
    try {
      execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        "Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; " +
        "$f = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono); " +
        "$s.SetOutputToWaveFile($env:MP_CLIP, $f); $s.Speak($env:MP_TEXT); $s.Dispose()"],
      { env: { ...process.env, MP_CLIP: file, MP_TEXT: sentence }, windowsHide: true });
      return readFileSync(file);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };

  it.runIf(process.platform === 'win32' && !!findWhisper(runtime))('writes what was said, with the installed whisper.cpp', async () => {
    const text = await whisperTranscriber(runtime)(spoken('Hello. Add negative test cases for the login screen.'));
    expect(text.toLowerCase()).toContain('negative test cases for the login screen');
  }, 120_000);

  it.runIf(process.platform === 'win32' && !!findFasterWhisper(runtime))('writes the exact text with faster-whisper, model kept loaded between recordings', async () => {
    const t = fasterWhisperTranscriber(findFasterWhisper(runtime)!);
    const first = await t(spoken('Hello. Please add negative test cases for the OTP screen, then rerun the login module.'));
    expect(first).toBe('Hello. Please add negative test cases for the OTP screen, then rerun the login module.');
    const started = Date.now();
    const second = await t(spoken('Attach the screenshots to the bug.'));
    expect(second).toBe('Attach the screenshots to the bug.');
    // The second recording does not pay for loading the model again.
    expect(Date.now() - started).toBeLessThan(15_000);
  }, 180_000);
});
