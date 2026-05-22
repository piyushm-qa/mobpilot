export function parseCpuTotal(stdout: string): number {
  const m = /([\d.]+)%\s+TOTAL/.exec(stdout);
  return m ? Number(m[1]) : 0;
}

export function parseBattery(stdout: string): { level: number; temperature: number } {
  const level = /\blevel:\s*(\d+)/.exec(stdout);
  const temp = /\btemperature:\s*(\d+)/.exec(stdout);
  return {
    level: level ? Number(level[1]) : 0,
    // dumpsys reports temperature in tenths of a degree Celsius.
    temperature: temp ? Number(temp[1]) / 10 : 0,
  };
}

export function parseMeminfoTotal(stdout: string): number | null {
  const m = /TOTAL PSS:\s+(\d+)/.exec(stdout);
  if (!m) return null;
  return Math.round(Number(m[1]) / 1024);
}
