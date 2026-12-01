// Voice input (speech to text), like Claude Code's: click the mic, say everything, click again. The whole
// recording then goes to Whisper in one piece (Groq's whisper-large-v3-turbo when a key is saved in Settings,
// otherwise Whisper on this PC) and the exact text comes back for the message box.
import { post } from './api';

const RATE = 16_000;
/** Same limit as the API: 10 minutes. */
export const MAX_RECORDING_SECONDS = 600;

/** 16-bit PCM WAV from mono float samples. */
export function encodeWav(samples: Float32Array, rate = RATE): Uint8Array {
  const out = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); out.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
  out.setUint32(24, rate, true); out.setUint32(28, rate * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true);
  str(36, 'data'); out.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]!));
    out.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }
  return new Uint8Array(out.buffer);
}

const rms = (c: Float32Array, from = 0, to = c.length): number => {
  let s = 0; for (let i = from; i < to; i++) s += c[i]! * c[i]!;
  return Math.sqrt(s / Math.max(1, to - from));
};

/**
 * Cuts the silence before the first word and after the last one (keeping a short margin), so Whisper gets
 * only speech: faster, and no invented words in long quiet stretches. Empty when nothing was said.
 */
export function trimSilence(samples: Float32Array, rate = RATE): Float32Array {
  const frame = Math.round(rate * 0.02);
  const frames = Math.floor(samples.length / frame);
  if (!frames) return new Float32Array(0);
  const levels = Array.from({ length: frames }, (_, i) => rms(samples, i * frame, (i + 1) * frame));
  const sorted = [...levels].sort((a, b) => a - b);
  const noise = sorted[Math.floor(sorted.length * 0.1)] ?? 0;
  const threshold = Math.max(0.012, noise * 3);
  const loud = levels.map((l) => l > threshold);
  // Speech = at least 0.25 s of loud frames in all; a lone click does not count.
  if (loud.filter(Boolean).length * 0.02 < 0.25) return new Float32Array(0);
  const first = loud.indexOf(true), last = loud.lastIndexOf(true);
  const pad = Math.round(0.3 / 0.02);
  const start = Math.max(0, first - pad) * frame, end = Math.min(frames, last + 1 + pad) * frame;
  return samples.slice(start, end);
}

const toBase64 = (bytes: Uint8Array): string => {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

/** The exact words of a recording ('' when nothing was said). */
export async function transcribe(samples: Float32Array): Promise<string> {
  const speech = trimSilence(samples);
  if (!speech.length) return '';
  const { text } = await post<{ text: string }>('/speech/transcribe', { base64: toBase64(encodeWav(speech)) });
  return text.trim();
}

export interface Recording {
  /** Stops recording and returns the exact text of everything said. */
  stop: () => Promise<string>;
  /** Stops recording and throws the audio away. */
  cancel: () => void;
}

/**
 * Starts recording the microphone. `onLevel` gets the loudness (0–1) about eight times a second for the
 * mic animation; `onLimit` is called when the 10-minute limit stops the recording by itself.
 */
export async function startRecording(h: { onLevel?: (level: number) => void; onLimit?: () => void } = {}): Promise<Recording> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This window has no microphone access.');
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const ctx = new AudioContext({ sampleRate: RATE });
  const source = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(2048, 1, 1);
  const chunks: Float32Array[] = [];
  let length = 0;
  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    proc.onaudioprocess = null;
    try { source.disconnect(); proc.disconnect(); } catch { /* already gone */ }
    stream.getTracks().forEach((t) => t.stop());
    void ctx.close().catch(() => {});
  };
  proc.onaudioprocess = (e) => {
    const c = new Float32Array(e.inputBuffer.getChannelData(0));
    chunks.push(c); length += c.length;
    h.onLevel?.(Math.min(1, rms(c) * 8));
    if (length >= MAX_RECORDING_SECONDS * ctx.sampleRate) { close(); h.onLimit?.(); }
  };
  source.connect(proc);
  proc.connect(ctx.destination);
  return {
    async stop() {
      close();
      const all = new Float32Array(length);
      let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
      chunks.length = 0;
      return transcribe(all);
    },
    cancel() { close(); chunks.length = 0; },
  };
}

/** Microphone errors in plain words. */
export function voiceError(e: unknown): string {
  const name = (e as { name?: string })?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'The microphone is blocked. In Windows Settings → Privacy → Microphone, allow desktop apps to use it.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No microphone found. Connect one and try again.';
  if (name === 'NotReadableError') return 'The microphone is in use by another app.';
  return (e as Error)?.message ?? String(e);
}
