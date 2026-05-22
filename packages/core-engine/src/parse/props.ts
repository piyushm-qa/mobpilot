const PROP_RE = /^\[(.+?)]:\s*\[(.*)]$/;

export function parseGetprop(stdout: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of stdout.split('\n')) {
    const m = PROP_RE.exec(line.trim());
    if (m) map.set(m[1]!, m[2]!);
  }
  return map;
}

export function parseWmSize(stdout: string): { width: number; height: number } {
  // Last match wins so an "Override size" line takes precedence over "Physical size".
  const all = [...stdout.matchAll(/(\d+)x(\d+)/g)];
  const last = all.at(-1);
  if (!last) return { width: 0, height: 0 };
  return { width: Number(last[1]), height: Number(last[2]) };
}

export function parseWmDensity(stdout: string): number {
  // Last match wins so an "Override density" line takes precedence over "Physical density".
  const all = [...stdout.matchAll(/(\d+)/g)];
  const last = all.at(-1);
  return last ? Number(last[1]) : 0;
}
