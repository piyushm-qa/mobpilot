import { describe, it, expect } from 'vitest';
import { parseCpuTotal, parseBattery, parseMeminfoTotal } from './metrics';

describe('parseCpuTotal', () => {
  it('reads the TOTAL percentage from dumpsys cpuinfo', () => {
    const out = 'CPU usage from 12000ms to 0ms ago:\n'
      + '  3% 1234/system_server: 2% user + 1% kernel\n'
      + '12% TOTAL: 8% user + 3.5% kernel + 0% iowait';
    expect(parseCpuTotal(out)).toBe(12);
  });

  it('defaults to 0 when no TOTAL line is present', () => {
    expect(parseCpuTotal('garbage')).toBe(0);
  });
});

describe('parseBattery', () => {
  it('reads level and converts tenths-of-degree temperature', () => {
    const out = 'Current Battery Service state:\n  level: 85\n'
      + '  scale: 100\n  temperature: 320\n';
    expect(parseBattery(out)).toEqual({ level: 85, temperature: 32 });
  });

  it('defaults missing fields to 0', () => {
    expect(parseBattery('')).toEqual({ level: 0, temperature: 0 });
  });
});

describe('parseMeminfoTotal', () => {
  it('reads TOTAL PSS in KB and returns rounded MB', () => {
    const out = '   App Summary\n              TOTAL PSS:   152340            '
      + 'TOTAL RSS:   234112       TOTAL SWAP (KB):        0\n';
    expect(parseMeminfoTotal(out)).toBe(149);   // round(152340/1024)
  });

  it('returns null when no TOTAL PSS line is present', () => {
    expect(parseMeminfoTotal('garbage')).toBeNull();
  });
});
