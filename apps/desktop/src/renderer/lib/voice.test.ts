// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { encodeWav, trimSilence } from './voice';

const RATE = 16_000;
const sound = (level: number, seconds: number) => new Float32Array(Math.round(RATE * seconds)).fill(level);
const concat = (...parts: Float32Array[]) => { const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };

describe('voice input: one recording, trimmed', () => {
  it('keeps everything from the first word to the last, with a short margin, including pauses in between', () => {
    const rec = concat(sound(0.002, 3), sound(0.2, 2), sound(0.002, 4), sound(0.2, 1), sound(0.002, 5));
    const kept = trimSilence(rec);
    // 2 s speech + 4 s pause + 1 s speech, plus 0.3 s on each side.
    expect(kept.length / RATE).toBeCloseTo(7.6, 1);
  });

  it('returns nothing when nothing was said, or only a click', () => {
    expect(trimSilence(sound(0.002, 5)).length).toBe(0);
    expect(trimSilence(concat(sound(0.002, 2), sound(0.3, 0.1), sound(0.002, 2))).length).toBe(0);
    expect(trimSilence(new Float32Array(0)).length).toBe(0);
  });

  it('treats a steady background hum as silence', () => {
    const rec = concat(sound(0.01, 3), sound(0.2, 1.5), sound(0.01, 3));
    expect(trimSilence(rec).length / RATE).toBeCloseTo(2.1, 1);
  });

  it('writes 16 kHz mono 16-bit WAV', () => {
    const w = encodeWav(new Float32Array([0, 1, -1]));
    const v = new DataView(w.buffer);
    expect(String.fromCharCode(...w.subarray(0, 4))).toBe('RIFF');
    expect([v.getUint16(22, true), v.getUint32(24, true), v.getUint16(34, true)]).toEqual([1, 16_000, 16]);
    expect([v.getInt16(44, true), v.getInt16(46, true), v.getInt16(48, true)]).toEqual([0, 32767, -32768]);
  });
});
